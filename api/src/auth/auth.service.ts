import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { runLocked } from '../common/locked-transaction';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { hashPassword, verifyPassword } from './password';
import { hashToken, newSessionToken, safeEqual } from './tokens';

const HOUR = 60 * 60 * 1000;
export const SESSION_MAX_AGE_MS = 30 * 24 * HOUR;
export const SESSION_IDLE_MS = 7 * 24 * HOUR;
/** How stale lastUsedAt may get, so that reading a page doesn't write to the database on every request. */
const TOUCH_AFTER_MS = HOUR;
const MIN_CLAIM_SECRET_LENGTH = 32;

/** ALLOW_REGISTRATION=false stops new accounts; existing ones still log in. */
export const isRegistrationOpen = () => process.env.ALLOW_REGISTRATION !== 'false';

export interface AuthenticatedSession {
  sessionId: string;
  userId: string;
  email: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  /** Checked when an email is unknown, so that takes as long as a wrong password does. */
  private readonly decoyHash = hashPassword(newSessionToken());

  constructor(private readonly prisma: PrismaService) {}

  /** The live session this token belongs to, or null. */
  async authenticate(token: string): Promise<AuthenticatedSession | null> {
    const now = Date.now();
    const session = await this.prisma.session.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: { select: { email: true } } } });
    if (!session || session.expiresAt.getTime() <= now || session.lastUsedAt.getTime() + SESSION_IDLE_MS <= now) return null;

    if (session.lastUsedAt.getTime() + TOUCH_AFTER_MS <= now) {
      // updateMany: does nothing if the session was revoked in the meantime.
      await this.prisma.session.updateMany({ where: { id: session.id }, data: { lastUsedAt: new Date(now) } });
    }
    return { sessionId: session.id, userId: session.userId, email: session.user.email };
  }

  async isOwnerSetupPending(): Promise<boolean> {
    return (await this.prisma.ownerSetup.count({ where: { claimedAt: null } })) > 0;
  }

  /** Creates a new, empty account and its first session. */
  async register(email: string, password: string, replacedToken: string | null) {
    if (!isRegistrationOpen()) throw new ForbiddenException({ message: 'New accounts are closed', code: 'REGISTRATION_CLOSED' });
    const passwordHash = await hashPassword(password);
    return this.refusingTakenEmail(() =>
      runLocked(this.prisma, async (tx) => {
        const [setup] = await tx.$queryRaw<{ claimedAt: Date | null }[]>`SELECT "claimedAt" FROM "OwnerSetup" FOR SHARE`;
        if (setup && !setup.claimedAt) {
          throw new ForbiddenException({ message: 'Registration opens once the owner of this app has set up their account', code: 'OWNER_SETUP_PENDING' });
        }
        const user = await tx.user.create({ data: { email, passwordHash } });
        return { email, token: await this.startSession(tx, user.id, replacedToken) };
      }),
    );
  }

  /** Checks the password and starts a new session, ending the one this browser had before. */
  async login(email: string, password: string, replacedToken: string | null) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    const matches = await verifyPassword(password, user?.passwordHash ?? (await this.decoyHash));
    if (!user?.passwordHash || !matches) throw new UnauthorizedException('Wrong email or password');

    return runLocked(this.prisma, async (tx) => {
      // The password may have been reset while the old one was being checked.
      // The lock makes a reset either finish first and be seen here, or wait
      // and then delete the session made below.
      const [current] = await tx.$queryRaw<{ passwordHash: string | null }[]>`SELECT "passwordHash" FROM "User" WHERE id = ${user.id} FOR UPDATE`;
      if (current?.passwordHash !== user.passwordHash) throw new UnauthorizedException('Wrong email or password');
      return { email, token: await this.startSession(tx, user.id, replacedToken) };
    });
  }

  async logout(sessionId: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { id: sessionId } });
  }

  async logoutAll(userId: string): Promise<void> {
    await runLocked(this.prisma, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      await tx.session.deleteMany({ where: { userId } });
    });
  }

  /** Run from the server's command line only (scripts/reset-password.ts); no route reaches it. */
  async resetPassword(email: string, password: string): Promise<void> {
    const passwordHash = await hashPassword(password);
    await runLocked(this.prisma, async (tx) => {
      const [user] = await tx.$queryRaw<{ id: string; passwordHash: string | null }[]>`SELECT id, "passwordHash" FROM "User" WHERE email = ${email} FOR UPDATE`;
      // An account without a password is the unclaimed placeholder: only claimOwner may give it one.
      if (!user?.passwordHash) throw new NotFoundException('No account with that email');
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.session.deleteMany({ where: { userId: user.id } });
    });
  }

  /**
   * Gives the pre-login placeholder user (and so everything it owns) its real
   * email and password, once. The user keeps its id, so no other row changes.
   * Needs OWNER_CLAIM_SECRET from the server's environment.
   */
  async claimOwner(secret: string, email: string, password: string): Promise<void> {
    const expected = process.env.OWNER_CLAIM_SECRET ?? '';
    if (expected.length < MIN_CLAIM_SECRET_LENGTH) {
      this.logger.warn(`Owner claim refused: OWNER_CLAIM_SECRET is missing or shorter than ${MIN_CLAIM_SECRET_LENGTH} characters`);
      throw new ForbiddenException('Owner setup is not available');
    }
    if (!safeEqual(secret, expected)) throw new ForbiddenException('Owner setup is not available');

    const passwordHash = await hashPassword(password);
    await this.refusingTakenEmail(() =>
      runLocked(this.prisma, async (tx) => {
        const [setup] = await tx.$queryRaw<{ userId: string; claimedAt: Date | null }[]>`SELECT "userId", "claimedAt" FROM "OwnerSetup" FOR UPDATE`;
        if (!setup || setup.claimedAt) throw new ConflictException('Owner setup is already complete');
        const { count } = await tx.user.updateMany({ where: { id: setup.userId, passwordHash: null }, data: { email, passwordHash } });
        if (count !== 1) throw new ConflictException('Owner setup is already complete');
        await tx.ownerSetup.update({ where: { userId: setup.userId }, data: { claimedAt: new Date() } });
      }),
    );
    this.logger.log('The owner account was claimed; the claim is now permanently closed');
  }

  private async startSession(tx: Prisma.TransactionClient, userId: string, replacedToken: string | null): Promise<string> {
    const now = Date.now();
    await tx.session.deleteMany({
      where: {
        OR: [
          ...(replacedToken ? [{ tokenHash: hashToken(replacedToken) }] : []),
          { userId, OR: [{ expiresAt: { lte: new Date(now) } }, { lastUsedAt: { lte: new Date(now - SESSION_IDLE_MS) } }] },
        ],
      },
    });
    const token = newSessionToken();
    await tx.session.create({ data: { tokenHash: hashToken(token), userId, lastUsedAt: new Date(now), createdAt: new Date(now), expiresAt: new Date(now + SESSION_MAX_AGE_MS) } });
    return token;
  }

  private async refusingTakenEmail<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('An account with this email already exists');
      }
      throw err;
    }
  }
}
