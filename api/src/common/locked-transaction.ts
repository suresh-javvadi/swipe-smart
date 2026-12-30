import { ConflictException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

// How long a write transaction will wait to acquire a row lock before
// giving up (see CLAUDE.md's concurrency note). Kept well under the
// overall transaction timeout below so a losing request fails with a
// clear, retryable 409 instead of the whole transaction timing out first
// with a less specific error. Shared by every module that needs row
// locking (Purchases, Refunds, Card Payments) so they all fail the same,
// bounded way under contention.
const LOCK_TIMEOUT_SQL = Prisma.sql`SET LOCAL lock_timeout = '5s'`;
const TRANSACTION_OPTIONS = { timeout: 10_000, maxWait: 5_000 };

/**
 * Runs read-only `fn` against one snapshot of the database, so figures
 * built from several queries never mix the states before and after
 * someone else's write. Takes no locks; anything that writes must use
 * runLocked and re-read under its locks.
 */
export async function readSnapshot<T>(prisma: PrismaService, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(fn, { ...TRANSACTION_OPTIONS, isolationLevel: 'RepeatableRead' });
}

function isLockTimeoutError(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2010') return false;
  return JSON.stringify(err.meta ?? {}).includes('55P03');
}

/**
 * Runs `fn` inside one interactive transaction, all of whose reads and
 * writes must go through the `tx` it is given -- never the plain Prisma
 * client -- so every financial read `fn` makes is consistent with the
 * write it guards. Before `fn` runs, the caller is expected to have
 * acquired whatever row locks make that consistency meaningful under real
 * concurrent requests (see TransactionsService's lockCards/lockOffer/
 * lockPurchase/lockTransaction); see CLAUDE.md for why row locking was
 * chosen over Serializable-with-retry.
 *
 * A lock that can't be acquired within LOCK_TIMEOUT_SQL surfaces here as
 * Postgres error 55P03, which Prisma wraps as P2010 -- translated to a 409
 * so the client knows to retry, rather than hanging indefinitely or
 * crashing with a raw database error.
 */
export async function runLocked<T>(prisma: PrismaService, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw(LOCK_TIMEOUT_SQL);
      return fn(tx);
    }, TRANSACTION_OPTIONS);
  } catch (err) {
    if (isLockTimeoutError(err)) {
      throw new ConflictException('This record is busy with another request right now. Please try again.');
    }
    throw err;
  }
}
