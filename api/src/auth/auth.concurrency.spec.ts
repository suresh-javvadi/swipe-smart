import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService, SESSION_IDLE_MS } from './auth.service';
import { RateLimiter } from './rate-limiter';
import { hashToken } from './tokens';

// It only loads api/.env, which tests must not use (and Jest cannot load the
// package, which is ESM-only).
jest.mock('@nestjs/config', () => ({ ConfigModule: { forRoot: () => ({ module: class ConfigModule {} }) } }));

// The whole app over real HTTP against the throwaway PostgreSQL database
// (jest.concurrency.setup.cjs): login, the one-time owner claim, and what one
// user can do with another user's ids.
const ORIGIN = 'http://app.test';
const PASSWORD = 'correct horse battery';
const SECRET = 'test-claim-secret-0123456789-abcdefghij';
const EMAIL = 'auth-spec-';
const newEmail = () => `${EMAIL}${randomUUID()}@test.local`;

let app: INestApplication;
let base: string;
let db: PrismaService;
let auth: AuthService;

async function startApp(): Promise<{ app: INestApplication; base: string }> {
  const instance = await NestFactory.create(AppModule, { logger: ['warn', 'error', 'log'] });
  configureApp(instance);
  await instance.listen(0, '127.0.0.1');
  return { app: instance, base: `http://127.0.0.1:${(instance.getHttpServer().address() as AddressInfo).port}` };
}

/** One browser: keeps its cookie and CSRF token like the web app does. */
class Browser {
  cookie: string | null = null;
  csrf: string | null = null;
  setCookie: string | null = null;

  async send(method: string, path: string, body?: unknown, headers: Record<string, string | undefined> = {}, target = base) {
    const all = {
      origin: ORIGIN,
      ...(body !== undefined && { 'content-type': 'application/json' }),
      ...(this.cookie && { cookie: this.cookie }),
      ...(this.csrf && { 'x-csrf-token': this.csrf }),
      ...headers,
    };
    const res = await fetch(`${target}/api${path}`, {
      method,
      headers: Object.fromEntries(Object.entries(all).filter((entry): entry is [string, string] => entry[1] !== undefined)),
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    this.setCookie = res.headers.get('set-cookie');
    return { status: res.status, text, body: text ? JSON.parse(text) : null, headers: res.headers };
  }

  async enter(kind: 'login' | 'register', email: string, password = PASSWORD) {
    const res = await this.send('POST', `/auth/${kind}`, { email, password });
    if (res.status < 300) {
      this.cookie = this.setCookie!.split(';')[0];
      this.csrf = res.body.csrfToken;
    }
    return res;
  }

  get token() {
    return this.cookie!.split('=')[1];
  }
}

const registered = async (email = newEmail()) => {
  const browser = new Browser();
  expect((await browser.enter('register', email)).status).toBe(201);
  return Object.assign(browser, { email });
};
const loggedIn = async (email: string, password = PASSWORD) => {
  const browser = new Browser();
  expect((await browser.enter('login', email, password)).status).toBe(200);
  return browser;
};
const statusOf = async (browser: Browser) => (await browser.send('GET', '/cards')).status;

/** Every route the running app really has, e.g. "GET /cards/:id/usage". */
function routes(): string[] {
  const { stack } = app.getHttpAdapter().getInstance().router as { stack: { route?: { path: string; methods: Record<string, boolean> } }[] };
  return stack.flatMap(({ route }) =>
    route ? Object.keys(route.methods).map((method) => `${method.toUpperCase()} ${route.path.replace(/^\/api/, '')}`) : [],
  );
}

async function removeOwnerSetup() {
  await db.$transaction([
    db.$executeRaw`ALTER TABLE "OwnerSetup" DISABLE TRIGGER owner_setup_protected`,
    db.$executeRaw`DELETE FROM "OwnerSetup"`,
    db.$executeRaw`ALTER TABLE "OwnerSetup" ENABLE TRIGGER owner_setup_protected`,
  ]);
}

async function removeTestData() {
  const mine = { user: { email: { startsWith: EMAIL } } };
  await db.purchase.deleteMany({ where: { transactions: { some: { card: mine } } } });
  await db.cardPayment.deleteMany({ where: { card: mine } });
  await db.openingBalanceAdjustment.deleteMany({ where: { card: mine } });
  await db.card.deleteMany({ where: mine });
  await db.catalogueChange.deleteMany({ where: mine });
  await db.cardProduct.deleteMany({ where: { OR: [{ owner: { email: { startsWith: EMAIL } } }, { name: { startsWith: EMAIL } }] } });
  await removeOwnerSetup();
  await db.user.deleteMany({ where: { email: { startsWith: EMAIL } } });
  await db.merchant.deleteMany({ where: { name: { startsWith: EMAIL } } });
  await db.category.deleteMany({ where: { name: { startsWith: EMAIL } } });
}

let printed = '';
const spies: jest.SpyInstance[] = [];

beforeAll(async () => {
  for (const stream of [process.stdout, process.stderr]) {
    spies.push(
      jest.spyOn(stream, 'write').mockImplementation((chunk: unknown) => {
        printed += String(chunk);
        return true;
      }),
    );
  }
  process.env.OWNER_CLAIM_SECRET = SECRET;
  ({ app, base } = await startApp());
  db = app.get(PrismaService);
  auth = app.get(AuthService);
  await removeTestData();
});

beforeEach(() => {
  process.env.OWNER_CLAIM_SECRET = SECRET;
  (app.get(RateLimiter) as unknown as { attempts: Map<string, unknown> }).attempts.clear();
});

afterAll(async () => {
  await removeTestData();
  await app.close();
  spies.forEach((spy) => spy.mockRestore());
  delete process.env.OWNER_CLAIM_SECRET;
});

describe('One-time owner claim', () => {
  let placeholder: string;
  let placeholderEmail: string;
  const visitor = new Browser();
  const claim = (overrides: object = {}, target?: string) =>
    visitor.send('POST', '/auth/claim-owner', { secret: SECRET, email: newEmail(), password: PASSWORD, ...overrides }, {}, target);

  beforeAll(async () => {
    placeholderEmail = newEmail();
    placeholder = (await db.user.create({ data: { email: placeholderEmail } })).id;
    await db.card.create({
      data: { userId: placeholder, name: 'Existing', bank: 'HDFC', creditLimitPaise: 100_000, openingDate: new Date('2026-01-01'), billingDay: 1, dueDay: 20 },
    });
    await db.ownerSetup.create({ data: { userId: placeholder } });
  });

  const expectUnclaimed = async () => {
    expect(await db.user.findUnique({ where: { id: placeholder } })).toMatchObject({ email: placeholderEmail, passwordHash: null });
    expect(await db.ownerSetup.findFirst()).toMatchObject({ claimedAt: null });
  };

  it('keeps registration closed, and the placeholder unusable, until the claim', async () => {
    const res = await new Browser().enter('register', newEmail());
    expect([res.status, res.body.code]).toEqual([403, 'OWNER_SETUP_PENDING']);
    expect((await new Browser().enter('login', placeholderEmail)).status).toBe(401);
    await expect(auth.resetPassword(placeholderEmail, PASSWORD)).rejects.toThrow('No account');
    expect((await visitor.send('GET', '/auth/session')).body).toEqual({ user: null, csrfToken: null, ownerSetupPending: true, registrationOpen: true });
    await expectUnclaimed();
  });

  it('refuses a wrong, missing or partial secret, and any secret while the server has none', async () => {
    expect((await claim({ secret: `${SECRET}x` })).status).toBe(403);
    expect((await claim({ secret: SECRET.slice(0, -1) })).status).toBe(403);
    expect((await claim({ secret: '' })).status).toBe(403);
    expect((await claim({ secret: undefined })).status).toBe(400);
    for (const configured of [undefined, '', 'short']) {
      if (configured === undefined) delete process.env.OWNER_CLAIM_SECRET;
      else process.env.OWNER_CLAIM_SECRET = configured;
      (app.get(RateLimiter) as unknown as { attempts: Map<string, unknown> }).attempts.clear();
      expect((await claim({ secret: configured ?? '' })).status).toBe(403);
    }
    await expectUnclaimed();
  });

  it('limits how often the secret can be guessed', async () => {
    const statuses = [];
    for (let i = 0; i < 7; i++) statuses.push((await claim({ secret: 'guess' })).status);
    expect(statuses).toEqual([403, 403, 403, 403, 403, 429, 429]);
    expect((await claim()).status).toBe(429);
    await expectUnclaimed();
  });

  it('changes nothing when the claim fails half way', async () => {
    const taken = newEmail();
    await db.user.create({ data: { email: taken, passwordHash: 'x' } });
    expect((await claim({ email: taken })).status).toBe(409);
    await expectUnclaimed();
  });

  it('never repeats the secret in a response or in the logs', async () => {
    printed = '';
    const responses = [
      await claim({ secret: `${SECRET}x` }),
      await claim({ email: 'not-an-email' }),
      await claim({ extra: SECRET }),
      await visitor.send('POST', '/auth/claim-owner', `{"secret": ${SECRET}`, { 'content-type': 'application/json' }),
      await visitor.send('POST', '/auth/claim-owner', `{"secret":"${SECRET}`, { 'content-type': 'application/json' }),
    ];
    expect(responses.map((r) => r.status)).toEqual([403, 400, 400, 400, 400]);
    const seen = printed + responses.map((r) => r.text).join();
    for (let i = 0; i + 8 <= SECRET.length; i++) expect(seen).not.toContain(SECRET.slice(i, i + 8));
    await expectUnclaimed();
  });

  it('lets exactly one of several simultaneous claims win, then closes for good', async () => {
    const emails = Array.from({ length: 5 }, newEmail);
    const results = await Promise.all(emails.map((email) => claim({ email })));
    expect(results.map((r) => r.status).sort()).toEqual([204, 409, 409, 409, 409]);

    const winner = emails[results.findIndex((r) => r.status === 204)];
    expect(await db.user.findUnique({ where: { id: placeholder } })).toMatchObject({ email: winner });
    expect(await db.user.count({ where: { email: { in: emails } } })).toBe(1);

    const owner = await loggedIn(winner);
    expect((await owner.send('GET', '/cards')).body).toMatchObject([{ name: 'Existing' }]);

    (app.get(RateLimiter) as unknown as { attempts: Map<string, unknown> }).attempts.clear();
    expect((await claim()).status).toBe(409);
    await expect(db.ownerSetup.updateMany({ data: { claimedAt: null } })).rejects.toThrow();
    await expect(db.ownerSetup.deleteMany()).rejects.toThrow();
    await expect(db.ownerSetup.create({ data: { id: 2, userId: placeholder } })).rejects.toThrow();

    const restarted = await startApp();
    try {
      expect((await claim({}, restarted.base)).status).toBe(409);
    } finally {
      await restarted.app.close();
    }
    expect(await db.user.findUnique({ where: { id: placeholder } })).toMatchObject({ email: winner });
  });

  it('then opens registration, giving everyone their own empty account', async () => {
    const [first, second] = [await registered(), await registered()];
    for (const browser of [first, second]) {
      expect((await browser.send('GET', '/cards')).body).toEqual([]);
      expect((await browser.send('GET', '/purchases')).body).toEqual([]);
    }
    const users = await db.user.findMany({ where: { email: { in: [first.email, second.email] } } });
    expect(new Set([placeholder, ...users.map((u) => u.id)]).size).toBe(3);
  });
});

describe('Sessions', () => {
  it('sets a protected cookie and stores only a hash of the token', async () => {
    const user = await registered();
    expect(user.setCookie).toMatch(/^__Host-swipesmart_session=[\w-]{43}; Max-Age=2592000; Path=\/; Expires=[^;]+; HttpOnly; Secure; SameSite=Lax$/);
    const [session] = await db.session.findMany({ where: { user: { email: user.email } } });
    expect(session.tokenHash).toBe(hashToken(user.token));
    expect(JSON.stringify(session)).not.toContain(user.token);
    const { passwordHash } = await db.user.findUniqueOrThrow({ where: { email: user.email } });
    expect(passwordHash).toMatch(/^scrypt\$/);
    const res = await user.send('GET', '/cards');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('refuses expired, idle, altered and made-up sessions', async () => {
    const user = await registered();
    const where = { tokenHash: hashToken(user.token) };
    const good = await db.session.findUniqueOrThrow({ where });
    expect(await statusOf(user)).toBe(200);

    await db.session.update({ where, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await statusOf(user)).toBe(401);
    expect((await user.send('GET', '/auth/session')).body.user).toBeNull();
    await db.session.update({ where, data: { expiresAt: good.expiresAt, lastUsedAt: new Date(Date.now() - SESSION_IDLE_MS - 1000) } });
    expect(await statusOf(user)).toBe(401);

    // Used two hours ago: still valid, and using it moves the idle limit.
    await db.session.update({ where, data: { lastUsedAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } });
    expect(await statusOf(user)).toBe(200);
    expect((await db.session.findUniqueOrThrow({ where })).lastUsedAt.getTime()).toBeGreaterThan(Date.now() - 60_000);

    for (const token of [`${user.token.slice(0, -2)}AA`, hashToken(user.token), 'x']) {
      expect((await user.send('GET', '/cards', undefined, { cookie: `__Host-swipesmart_session=${token}` })).status).toBe(401);
    }
  });

  it('gives a new token at every login and ends the one it replaces', async () => {
    const browser = await registered();
    const old = { cookie: browser.cookie!, csrf: browser.csrf! };
    expect((await browser.enter('login', browser.email)).status).toBe(200);
    expect(browser.cookie).not.toBe(old.cookie);
    expect(browser.csrf).not.toBe(old.csrf);
    expect(await statusOf(browser)).toBe(200);
    expect((await new Browser().send('GET', '/cards', undefined, { cookie: old.cookie })).status).toBe(401);
  });

  it('logout ends this session only; logout-all ends all of this user and nobody else', async () => {
    const phone = await registered();
    const [laptop, tablet] = [await loggedIn(phone.email), await loggedIn(phone.email)];
    const other = await registered();

    expect((await phone.send('POST', '/auth/logout')).status).toBe(204);
    expect(phone.setCookie).toMatch(/^__Host-swipesmart_session=; .*Expires=Thu, 01 Jan 1970/);
    expect([await statusOf(phone), await statusOf(laptop), await statusOf(tablet)]).toEqual([401, 200, 200]);

    expect((await laptop.send('POST', '/auth/logout-all')).status).toBe(204);
    expect([await statusOf(laptop), await statusOf(tablet), await statusOf(other)]).toEqual([401, 401, 200]);
  });

  it('a password reset ends every session and replaces the password', async () => {
    const phone = await registered();
    const laptop = await loggedIn(phone.email);
    await auth.resetPassword(phone.email, 'a brand new password');
    expect([await statusOf(phone), await statusOf(laptop)]).toEqual([401, 401]);
    expect((await new Browser().enter('login', phone.email)).status).toBe(401);
    expect(await statusOf(await loggedIn(phone.email, 'a brand new password'))).toBe(200);
  });

  it('refuses writes without the right origin or this session’s CSRF token', async () => {
    const [user, other] = [await registered(), await registered()];
    const category = () => ({ name: `${EMAIL}${randomUUID()}` });
    const attempt = async (headers: Record<string, string | undefined>) => (await user.send('POST', '/categories', category(), headers)).status;

    expect(await attempt({})).toBe(201);
    expect(await attempt({ 'x-csrf-token': undefined })).toBe(403);
    expect(await attempt({ 'x-csrf-token': 'wrong' })).toBe(403);
    expect(await attempt({ 'x-csrf-token': other.csrf! })).toBe(403);
    expect(await attempt({ origin: 'http://evil.test' })).toBe(403);
    expect(await attempt({ origin: 'null' })).toBe(403);
    expect(await attempt({ origin: undefined })).toBe(403);

    const login = { email: user.email, password: PASSWORD };
    expect((await new Browser().send('POST', '/auth/login', login, { origin: 'http://evil.test' })).status).toBe(403);
    expect((await new Browser().send('POST', '/auth/login', login, { origin: undefined })).status).toBe(403);
    expect((await user.send('POST', '/auth/logout', undefined, { 'x-csrf-token': undefined })).status).toBe(403);
    expect(await statusOf(user)).toBe(200);
  });

  it('accepts a home-network address only when switched on, and still needs the CSRF token', async () => {
    const user = await registered();
    const attempt = async (headers: Record<string, string | undefined>) =>
      (await user.send('POST', '/categories', { name: `${EMAIL}${randomUUID()}` }, { origin: 'http://192.168.0.96:5173', ...headers })).status;

    expect(await attempt({})).toBe(403);
    process.env.ALLOW_LOCAL_NETWORK = 'true';
    try {
      expect(await attempt({})).toBe(201);
      expect(await attempt({ 'x-csrf-token': undefined })).toBe(403);
      expect(await attempt({ origin: 'http://evil.test:5173' })).toBe(403);
    } finally {
      delete process.env.ALLOW_LOCAL_NETWORK;
    }
  });

  it('refuses new accounts when registration is closed, but still lets people log in', async () => {
    const { email } = await registered();
    process.env.ALLOW_REGISTRATION = 'false';
    try {
      const refused = newEmail();
      const res = await new Browser().enter('register', refused);
      expect([res.status, res.body.code]).toEqual([403, 'REGISTRATION_CLOSED']);
      expect(await db.user.count({ where: { email: refused } })).toBe(0);
      expect((await new Browser().send('GET', '/auth/session')).body.registrationOpen).toBe(false);
      expect(await statusOf(await loggedIn(email))).toBe(200);
    } finally {
      delete process.env.ALLOW_REGISTRATION;
    }
  });

  it.each([
    ['true', 401, 'counts each visitor behind the proxy separately'],
    ['1', 401, 'a number works too'],
    [undefined, 429, 'ignores a made-up visitor address when there is no proxy'],
  ])('with TRUST_PROXY=%s, another address gets %i: %s', async (trust, expected, _why) => {
    if (trust) process.env.TRUST_PROXY = trust;
    const second = await startApp().finally(() => delete process.env.TRUST_PROXY);
    try {
      // The address the proxy adds is the last one; anything before it came from the visitor.
      const attempt = async (address: string) =>
        (await new Browser().send('POST', '/auth/login', { email, password: 'wrong password' }, { 'x-forwarded-for': address }, second.base)).status;
      const email = newEmail();
      for (let i = 0; i < 10; i++) expect(await attempt(`9.9.9.${i}, 203.0.113.1`)).toBe(401);
      expect(await attempt('9.9.9.99, 203.0.113.1')).toBe(429);
      expect(await attempt('203.0.113.2')).toBe(expected);
    } finally {
      await second.app.close();
    }
  });

  it('serves the web app without hiding the API or keeping its answers', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'web-dist-'));
    await mkdir(join(dir, 'assets'));
    await writeFile(join(dir, 'index.html'), '<title>SwipeSmart</title>');
    await writeFile(join(dir, 'assets', 'index-abc.js'), '1');
    process.env.WEB_DIST = dir;
    const second = await startApp().finally(() => delete process.env.WEB_DIST);
    const root = second.base;
    try {
      const page = await fetch(`${root}/`);
      expect([page.status, page.headers.get('cache-control'), await page.text()]).toEqual([200, 'no-cache', '<title>SwipeSmart</title>']);
      expect((await fetch(`${root}/assets/index-abc.js`)).headers.get('cache-control')).toContain('immutable');
      const cards = await fetch(`${root}/api/cards`);
      for (const { headers } of [page, cards]) {
        expect(headers.get('content-security-policy')).toContain("default-src 'self'");
        expect([headers.get('x-frame-options'), headers.get('x-powered-by')]).toEqual(['DENY', null]);
      }
      expect([cards.status, cards.headers.get('cache-control')]).toEqual([401, 'no-store']);
      expect((await fetch(`${root}/..%2f..%2fpackage.json`)).status).toBeGreaterThanOrEqual(400);
    } finally {
      await second.app.close();
      await rm(dir, { recursive: true });
    }
  });

  it('answers a wrong password and an unknown email the same way, and stops guessing', async () => {
    const { email } = await registered();
    const [wrong, unknown] = [await new Browser().enter('login', email, 'wrong password'), await new Browser().enter('login', newEmail(), 'wrong password')];
    expect(wrong.status).toBe(401);
    expect(wrong.text).toBe(unknown.text);
    for (let i = 0; i < 9; i++) await new Browser().enter('login', email, 'wrong password');
    expect((await new Browser().enter('login', email)).status).toBe(429);
  });

  it('treats the email as the same whatever its case, and checks the password length', async () => {
    const user = await registered();
    expect((await new Browser().enter('register', user.email.toUpperCase())).status).toBe(409);
    expect((await new Browser().enter('login', ` ${user.email.toUpperCase()} `)).status).toBe(200);
    expect((await new Browser().enter('register', newEmail(), 'short')).status).toBe(400);
  });

  describe('at the same time', () => {
    it('lets only one of several registrations with one email through', async () => {
      const email = newEmail();
      const results = await Promise.all(Array.from({ length: 5 }, () => new Browser().enter('register', email)));
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    });

    it('leaves no session from the old password when a reset races with logins', async () => {
      const user = await registered();
      const browsers = Array.from({ length: 8 }, () => new Browser());
      const logins = browsers.map((browser, i) => new Promise((r) => setTimeout(r, i * 40)).then(() => browser.enter('login', user.email)));
      const [, ...results] = await Promise.all([auth.resetPassword(user.email, 'a brand new password'), ...logins]);
      expect(new Set(results.map((r) => r.status)).size).toBeGreaterThan(0);
      for (const browser of [user, ...browsers]) expect(await statusOf(browser)).toBe(401);
      expect(await db.session.count({ where: { user: { email: user.email } } })).toBe(0);
    });

    it('never brings a session back when it is used and revoked together', async () => {
      const user = await registered();
      const devices = await Promise.all(Array.from({ length: 4 }, () => loggedIn(user.email)));
      await db.session.updateMany({ where: { user: { email: user.email } }, data: { lastUsedAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } });
      const all = [user, ...devices];
      const results = await Promise.all([
        user.send('POST', '/auth/logout-all'),
        devices[0].send('POST', '/auth/logout-all'),
        devices[1].send('POST', '/auth/logout'),
        devices[1].send('POST', '/auth/logout'),
        ...all.flatMap((browser) => [statusOf(browser), statusOf(browser)]).map(async (status) => ({ status: await status })),
      ]);
      for (const { status } of results) expect([200, 204, 401]).toContain(status);
      expect(await Promise.all(all.map(statusOf))).toEqual([401, 401, 401, 401, 401]);
    });

    it('never mixes up two users’ requests', async () => {
      const users = [await registered(), await registered()];
      for (const user of users) {
        const res = await user.send('POST', '/cards', { name: user.email, bank: 'HDFC', creditLimitPaise: 100_000, openingDate: '2026-01-01', billingDay: 1, dueDay: 20 });
        expect(res.status).toBe(201);
      }
      const answers = await Promise.all(Array.from({ length: 40 }, async (_, i) => ({ i, names: (await users[i % 2].send('GET', '/cards')).body.map((c: { name: string }) => c.name) })));
      for (const { i, names } of answers) expect(names).toEqual([users[i % 2].email]);
    });
  });
});

describe('One user and another user’s records', () => {
  type User = Awaited<ReturnType<typeof registered>>;
  let alice: User;
  let bob: User;
  /** Alice's ids. */
  let a: Record<'card' | 'card2' | 'purchase' | 'leg' | 'payment' | 'product' | 'rule' | 'cap' | 'offer', string>;
  let b: { card: string; product: string };
  let builtIn: { product: string; offer: string };
  // Other specs treat an ownerless product without a UUID in its name as seeded, and delete it.
  const builtInName = `${EMAIL}${randomUUID()}`;
  let food: string;
  let shop: string;

  const must = async (request: Promise<{ status: number; text: string; body: any }>) => {
    const res = await request;
    if (res.status >= 300) throw new Error(`${res.status} ${res.text}`);
    return res.body;
  };
  const cardBody = (overrides = {}) => ({ name: 'Mine', bank: 'HDFC', creditLimitPaise: 10_000_000, openingDate: '2026-01-01', billingDay: 1, dueDay: 20, ...overrides });
  const productBody = (overrides = {}) => ({ bank: 'HDFC', name: 'Same Name', rewardType: 'POINTS', effectiveFrom: '2026-01-01', points: 4, perAmountPaise: 20_000, paisePerPoint: 25, ...overrides });
  const purchaseBody = (cardId: string, overrides = {}) => ({ merchantId: shop, categoryId: food, channel: 'ONLINE', date: '2026-06-10', totalAmountPaise: 100_000, legs: [{ cardId, amountPaise: 100_000 }], ...overrides });
  const ruleBody = (overrides = {}) => ({ kind: 'EARN', points: 9, perAmountPaise: 10_000, merchantId: shop, effectiveFrom: '2027-01-01', ...overrides });
  const offerBody = (overrides = {}) => ({ merchantId: shop, title: 'Offer', discountType: 'FLAT', discountValue: 5_000, usesPerMonth: 1, effectiveFrom: '2026-01-01', ...overrides });

  beforeAll(async () => {
    [alice, bob] = [await registered(), await registered()];
    food = (await must(alice.send('POST', '/categories', { name: `${EMAIL}${randomUUID()}` }))).id;
    shop = (await must(alice.send('POST', '/merchants', { name: `${EMAIL}${randomUUID()}`, defaultCategoryId: food }))).id;

    const product = (await must(alice.send('POST', '/catalogue/products', productBody()))).id;
    await must(alice.send('POST', `/catalogue/products/${product}/caps`, { name: 'Cap', unit: 'POINTS', limit: 500, period: 'CALENDAR_MONTH' }));
    await must(alice.send('POST', `/catalogue/products/${product}/offers`, offerBody()));
    const card = (await must(alice.send('POST', '/cards', cardBody({ productId: product })))).id;
    const card2 = (await must(alice.send('POST', '/cards', cardBody({ name: 'Second' })))).id;
    await must(alice.send('POST', `/cards/${card2}/shared-limit/link`, { withCardId: card }));
    const purchase = await must(alice.send('POST', '/purchases', purchaseBody(card)));
    const leg = (await db.transaction.findFirstOrThrow({ where: { purchaseId: purchase.id } })).id;
    await must(alice.send('POST', '/refunds', { transactionId: leg, amountPaise: 1_000, date: '2026-06-11' }));
    const payment = (await must(alice.send('POST', '/card-payments', { cardId: card, amountPaise: 5_000, date: '2026-06-12' }))).id;
    a = {
      card, card2, purchase: purchase.id, leg, payment, product,
      rule: (await db.rewardRule.findFirstOrThrow({ where: { productId: product, kind: 'EARN' } })).id,
      cap: (await db.capGroup.findFirstOrThrow({ where: { productId: product } })).id,
      offer: (await db.offer.findFirstOrThrow({ where: { productId: product } })).id,
    };

    const shared = await db.cardProduct.create({ data: { bank: 'HDFC', name: builtInName, pointsUnitName: 'Points' } });
    const offer = await db.offer.create({
      data: { productId: shared.id, merchantId: shop, title: 'Built-in offer', discountType: 'FLAT', discountValue: 5_000, minSpendPaise: 0, usesPerMonth: 1, validFrom: new Date('2026-01-01') },
    });
    builtIn = { product: shared.id, offer: offer.id };
  });

  /** Everything Alice owns, straight from the database. */
  const alicesData = async () =>
    JSON.stringify([
      await db.user.findUnique({ where: { email: alice.email } }),
      await db.card.findMany({
        where: { user: { email: alice.email } },
        orderBy: { id: 'asc' },
        include: { sharedLimit: true, payments: true, openingAdjustments: true, transactions: { include: { refunds: true, rewardAccrual: true, purchase: { include: { offerRedemption: true } } } } },
      }),
      await db.cardProduct.findMany({
        where: { owner: { email: alice.email } },
        include: { rewardRules: { orderBy: { id: 'asc' } }, offers: { orderBy: { id: 'asc' } }, capGroups: { include: { limitChanges: true } }, pointValues: true, changes: { orderBy: { createdAt: 'asc' } } },
      }),
    ]);

  it('allows two users the same product name, but not one user twice or a copy of a built-in', async () => {
    b = {
      product: (await must(bob.send('POST', '/catalogue/products', productBody()))).id,
      card: (await must(bob.send('POST', '/cards', cardBody()))).id,
    };
    expect((await bob.send('POST', '/catalogue/products', productBody({ bank: 'HDFC Bank', name: ' same  NAME ' }))).status).toBe(409);
    expect((await bob.send('POST', '/catalogue/products', productBody({ name: builtInName.toUpperCase() }))).status).toBe(409);
    expect((await bob.send('PATCH', `/catalogue/products/${b.product}`, { bank: 'HDFC', name: builtInName })).status).toBe(409);
    await expect(db.cardProduct.create({ data: { bank: 'HDFC Bank', name: ` ${builtInName.toUpperCase()}` } })).rejects.toThrow();
    const owners = await db.cardProduct.findMany({ where: { nameKey: 'same name', bankKey: 'hdfc' }, select: { owner: { select: { email: true } } } });
    expect(owners.map((p) => p.owner?.email).sort()).toEqual([alice.email, bob.email].sort());
  });

  // Bob, logged in, sends Alice's ids: [route, path, body, expected status].
  const attacks = (): [string, string, object | undefined, number][] => {
    const product = `/catalogue/products/${a.product}`;
    const own = `/catalogue/products/${b.product}`;
    const end = { lastDay: '2027-12-31' };
    return [
      ['PATCH /cards/:id', `/cards/${a.card}`, { name: 'Taken' }, 404],
      ['PATCH /cards/:id', `/cards/${b.card}`, { productId: a.product }, 400],
      ['POST /cards', '/cards', cardBody({ productId: a.product }), 400],
      ['POST /cards', '/cards', cardBody({ creditLimitPaise: undefined, sharedLimitWithCardId: a.card }), 400],
      ['POST /cards', '/cards', cardBody({ userId: 'someone' }), 400],
      ['DELETE /cards/:id', `/cards/${a.card}`, undefined, 404],
      ['POST /cards/:id/archive', `/cards/${a.card}/archive`, undefined, 404],
      ['GET /cards/:id/usage', `/cards/${a.card}/usage`, undefined, 404],
      ['POST /cards/:id/shared-limit/link', `/cards/${a.card}/shared-limit/link`, { withCardId: b.card }, 404],
      ['POST /cards/:id/shared-limit/link', `/cards/${b.card}/shared-limit/link`, { withCardId: a.card }, 400],
      ['POST /cards/:id/shared-limit/unlink', `/cards/${a.card}/shared-limit/unlink`, { creditLimitPaise: 100, confirmCreditLimitPaise: 100 }, 404],
      ['PATCH /cards/:id/shared-limit', `/cards/${a.card}/shared-limit`, { limitPaise: 1 }, 404],
      ['POST /cards/:id/opening-balance-adjustments', `/cards/${a.card}/opening-balance-adjustments`, { openingOutstandingPaise: 5, openingDate: '2026-01-01', reason: 'x' }, 404],
      ['GET /cards/:id/opening-balance-adjustments', `/cards/${a.card}/opening-balance-adjustments`, undefined, 404],

      ['GET /purchases/:id', `/purchases/${a.purchase}`, undefined, 404],
      ['PATCH /purchases/:id', `/purchases/${a.purchase}`, purchaseBody(b.card), 404],
      ['DELETE /purchases/:id', `/purchases/${a.purchase}`, undefined, 404],
      ['POST /purchases', '/purchases', purchaseBody(a.card), 400],
      ['POST /purchases', '/purchases', purchaseBody(b.card, { legs: [{ cardId: b.card, amountPaise: 50_000 }, { cardId: a.card, amountPaise: 50_000 }] }), 400],
      ['POST /purchases', '/purchases', purchaseBody(b.card, { offerId: a.offer, orderValuePaise: 105_000 }), 400],

      ['POST /refunds', '/refunds', { transactionId: a.leg, amountPaise: 1, date: '2026-06-12' }, 404],
      ['POST /card-payments', '/card-payments', { cardId: a.card, amountPaise: 1, date: '2026-06-12' }, 400],
      ['PATCH /card-payments/:id', `/card-payments/${a.payment}`, { amountPaise: 1, date: '2026-06-12' }, 404],
      ['DELETE /card-payments/:id', `/card-payments/${a.payment}`, undefined, 404],

      ['GET /catalogue/products/:id', product, undefined, 404],
      ['PATCH /catalogue/products/:id', product, { bank: 'HDFC', name: 'Taken' }, 404],
      ['POST /catalogue/products/:id/archive', `${product}/archive`, undefined, 404],
      ['POST /catalogue/products/:id/restore', `${product}/restore`, undefined, 404],
      ['POST /catalogue/products/:id/rules', `${product}/rules`, ruleBody(), 404],
      ['POST /catalogue/products/:id/rules', `${own}/rules`, ruleBody({ capGroupId: a.cap }), 400],
      ['POST /catalogue/products/:id/rules/:ruleId/replace', `${product}/rules/${a.rule}/replace`, ruleBody(), 404],
      ['POST /catalogue/products/:id/rules/:ruleId/replace', `${own}/rules/${a.rule}/replace`, ruleBody(), 404],
      ['POST /catalogue/products/:id/rules/:ruleId/end', `${product}/rules/${a.rule}/end`, end, 404],
      ['POST /catalogue/products/:id/rules/:ruleId/end', `${own}/rules/${a.rule}/end`, end, 404],
      ['DELETE /catalogue/products/:id/rules/:ruleId', `${product}/rules/${a.rule}`, undefined, 404],
      ['DELETE /catalogue/products/:id/rules/:ruleId', `${own}/rules/${a.rule}`, undefined, 404],
      ['PUT /catalogue/products/:id/exclusions', `${product}/exclusions`, { categoryIds: [food], effectiveFrom: '2027-01-01' }, 404],
      ['POST /catalogue/products/:id/caps', `${product}/caps`, { name: 'New', unit: 'POINTS', limit: 1, period: 'CALENDAR_MONTH' }, 404],
      ['POST /catalogue/products/:id/caps/:capId/limit', `${product}/caps/${a.cap}/limit`, { limit: 1, effectiveFrom: '2027-01-01' }, 404],
      ['POST /catalogue/products/:id/caps/:capId/limit', `${own}/caps/${a.cap}/limit`, { limit: 1, effectiveFrom: '2027-01-01' }, 404],
      ['DELETE /catalogue/products/:id/caps/:capId', `${product}/caps/${a.cap}`, undefined, 404],
      ['DELETE /catalogue/products/:id/caps/:capId', `${own}/caps/${a.cap}`, undefined, 404],
      ['POST /catalogue/products/:id/offers', `${product}/offers`, offerBody(), 404],
      ['POST /catalogue/products/:id/offers/:offerId/replace', `${product}/offers/${a.offer}/replace`, offerBody({ effectiveFrom: '2027-01-01' }), 404],
      ['POST /catalogue/products/:id/offers/:offerId/replace', `${own}/offers/${a.offer}/replace`, offerBody({ effectiveFrom: '2027-01-01' }), 404],
      ['POST /catalogue/products/:id/offers/:offerId/end', `${product}/offers/${a.offer}/end`, end, 404],
      ['POST /catalogue/products/:id/offers/:offerId/end', `${own}/offers/${a.offer}/end`, end, 404],
      ['DELETE /catalogue/products/:id/offers/:offerId', `${product}/offers/${a.offer}`, undefined, 404],
      ['DELETE /catalogue/products/:id/offers/:offerId', `${own}/offers/${a.offer}`, undefined, 404],
      ['POST /catalogue/products/:id/point-values', `${product}/point-values`, { paisePerPoint: 1, effectiveFrom: '2027-01-01' }, 404],
      ['POST /catalogue/products/:id/point-values', `/catalogue/products/${builtIn.product}/point-values`, { paisePerPoint: 1, effectiveFrom: '2027-01-01' }, 403],
    ];
  };

  it('refuses every use of another user’s ids and changes nothing', async () => {
    const before = await alicesData();
    const wrong: string[] = [];
    for (const [route, path, body, expected] of attacks()) {
      const res = await bob.send(route.split(' ')[0], path, body);
      if (res.status !== expected) wrong.push(`${route} -> ${res.status} instead of ${expected}: ${res.text}`);
    }
    expect(wrong).toEqual([]);
    expect(await alicesData()).toBe(before);
  });

  it('answers another user’s id exactly like one that does not exist', async () => {
    for (const [route, path] of attacks().filter(([route, , , status]) => status === 404 && /^GET|^DELETE/.test(route))) {
      const madeUp = path.replace(/[0-9a-f-]{36}/g, (id) => (Object.values(a).includes(id) ? randomUUID() : id));
      const [real, missing] = [await bob.send(route.split(' ')[0], path), await bob.send(route.split(' ')[0], madeUp)];
      expect([route, real.status, real.text]).toEqual([route, missing.status, missing.text]);
    }
  });

  it('lists only the user’s own records', async () => {
    const recommend = { merchantId: shop, categoryId: food, channel: 'ONLINE', date: '2026-06-20', amountPaise: 100_000 };
    const lists: [string, string, object?][] = [
      ['GET', '/cards?includeArchived=true'], ['GET', '/purchases'], ['GET', '/refunds'], ['GET', `/refunds?transactionId=${a.leg}`],
      ['GET', '/card-payments'], ['GET', `/card-payments?cardId=${a.card}`], ['GET', '/card-products'],
      ['GET', '/catalogue/products?includeArchived=true'], ['POST', '/purchases/recommend', recommend],
    ];
    for (const [method, path, body] of lists) {
      const res = await bob.send(method, path, body);
      expect([path, res.status < 300]).toEqual([path, true]);
      for (const id of Object.values(a)) expect(res.text).not.toContain(id);
      expect((await alice.send(method, path, body)).text).toMatch(new RegExp(Object.values(a).join('|')));
    }
  });

  it('covers every route: none is open by accident and none with an id is untested', async () => {
    const isPublic = ['GET /health', 'GET /auth/session', 'POST /auth/register', 'POST /auth/login', 'POST /auth/claim-owner'];
    const noForeignId = [
      'POST /auth/logout', 'POST /auth/logout-all', 'GET /cards', 'GET /purchases', 'POST /purchases/recommend', 'GET /refunds', 'GET /card-payments', 'GET /card-products',
      'GET /catalogue/products', 'POST /catalogue/products', 'GET /categories', 'POST /categories', 'GET /merchants', 'POST /merchants', 'GET /banks/resolve',
    ];
    const all = routes();
    expect(all.length).toBeGreaterThan(45);
    expect(new Set([...isPublic, ...noForeignId, ...attacks().map(([route]) => route)])).toEqual(new Set(all));

    const open: string[] = [];
    for (const route of all) {
      const [method, path] = route.split(' ');
      const res = await new Browser().send(method, path.replace(/:\w+/g, () => randomUUID()), method === 'GET' ? undefined : {});
      if (res.status !== 401) open.push(route);
    }
    expect(open.sort()).toEqual([...isPublic].sort());
  });

  it('counts a built-in offer’s uses separately for each user', async () => {
    const link = (user: User) => must(user.send('POST', '/cards', cardBody({ name: 'Built-in', productId: builtIn.product }))).then((c) => c.id as string);
    const [alicesCard, bobsCard] = [await link(alice), await link(bob)];
    const today = new Date().toISOString().slice(0, 10);
    const buy = (user: User, cardId: string) => user.send('POST', '/purchases', purchaseBody(cardId, { date: today, offerId: builtIn.offer, orderValuePaise: 105_000 }));
    const discount = async (user: User, cardId: string) =>
      (await must(user.send('POST', '/purchases/recommend', { merchantId: shop, categoryId: food, channel: 'ONLINE', date: today, amountPaise: 100_000 }))).recommendations.find(
        (r: { cardId: string }) => r.cardId === cardId,
      ).discountPaise;
    const uses = async (user: User, cardId: string) => (await must(user.send('GET', `/cards/${cardId}/usage`))).offers[0].usesThisMonth;

    expect((await buy(alice, alicesCard)).status).toBe(201);
    expect([await uses(alice, alicesCard), await discount(alice, alicesCard)]).toEqual([1, 0]);
    expect([await uses(bob, bobsCard), await discount(bob, bobsCard)]).toEqual([0, 5_000]);

    expect((await buy(alice, alicesCard)).status).toBe(400);
    expect((await buy(bob, bobsCard)).status).toBe(201);
    expect((await buy(bob, bobsCard)).status).toBe(400);
  });

  it('cannot be made to wait by, or make wait, a request naming someone else’s records', async () => {
    let release!: () => void;
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const held = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Card" WHERE id = ${a.card} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "Purchase" WHERE id = ${a.purchase} FOR UPDATE`;
        locked();
        await new Promise<void>((r) => (release = r));
      },
      { timeout: 20_000 },
    );
    await isLocked;
    try {
      const started = Date.now();
      expect((await bob.send('POST', '/purchases', purchaseBody(a.card))).status).toBe(400);
      expect((await bob.send('PATCH', `/purchases/${a.purchase}`, purchaseBody(b.card))).status).toBe(404);
      expect((await bob.send('DELETE', `/purchases/${a.purchase}`)).status).toBe(404);
      expect(Date.now() - started).toBeLessThan(3_000);
    } finally {
      release();
      await held;
    }
  });
});
