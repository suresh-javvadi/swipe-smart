import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { CardPaymentsService } from '../card-payments/card-payments.service';
import { PrismaClient } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { PurchasesService } from '../purchases/purchases.service';
import { RefundsService } from '../refunds/refunds.service';
import { TransactionsService } from '../transactions/transactions.service';
import type { CurrentUserService } from '../users/current-user.service';
import { CardsService } from './cards.service';

// Shared credit limits against real PostgreSQL: the constraints, triggers and
// row locks they rely on do not exist in a mocked Prisma. Throwaway database
// only -- see purchases.concurrency.spec.ts.
const TEST_DATABASE_URL =
  process.env.CONCURRENCY_TEST_DATABASE_URL ?? 'postgresql://postgres:localdev@127.0.0.1:5433/swipesmart_concurrency_test';

const clients = Array.from({ length: 4 }, () => new PrismaClient({ adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL }) }));
const db = clients[0];

function servicesFor(client: PrismaClient, userId: string) {
  const prisma = client as unknown as PrismaService;
  const currentUser = { getCurrentUserId: async () => userId } as unknown as CurrentUserService;
  const transactions = new TransactionsService(prisma);
  return {
    cards: new CardsService(prisma, currentUser, transactions),
    purchases: new PurchasesService(prisma, currentUser, transactions),
    refunds: new RefundsService(prisma, currentUser, transactions),
    payments: new CardPaymentsService(prisma, currentUser, transactions),
  };
}

type Services = ReturnType<typeof servicesFor>;

describe('Shared credit limit (real PostgreSQL, throwaway database)', () => {
  let userId: string;
  let categoryId: string;
  let services: Services[];
  let cards: CardsService;

  const newUser = async () => (await db.user.create({ data: { email: `shared-${randomUUID()}@test.local` } })).id;
  const cardDto = (name: string, overrides = {}) => ({
    name,
    bank: 'HDFC',
    creditLimitPaise: 50_000,
    openingDate: '2026-01-01',
    billingDay: 5,
    dueDay: 20,
    ...overrides,
  });
  const newCard = async (name: string, overrides = {}) => (await cards.create(cardDto(name, overrides))).id;
  const purchaseDto = (legs: [cardId: string, amountPaise: number][]) => ({
    categoryId,
    channel: 'ONLINE' as const,
    date: '2026-06-15',
    totalAmountPaise: legs.reduce((sum, [, amount]) => sum + amount, 0),
    legs: legs.map(([cardId, amountPaise]) => ({ cardId, amountPaise })),
  });
  const buy = (legs: [string, number][], using: Services = services[0]) => using.purchases.create(purchaseDto(legs));
  const link = (id: string, withCardId: string) => cards.linkSharedLimit(id, { withCardId });
  /** An unlink request for this limit; `extra` adds the remaining limit or a confirmed increase. */
  const own = (limitPaise: number, extra: object = {}) => ({ creditLimitPaise: limitPaise, confirmCreditLimitPaise: limitPaise, ...extra });
  const pay = (cardId: string, amountPaise: number) => services[0].payments.create({ cardId, amountPaise, date: '2026-06-20' });
  const view = async (id: string) => (await cards.findAll(true)).find((c) => c.id === id)!;
  const group = async (limitPaise: number, ...names: string[]) => {
    const ids = [await newCard(names[0], { creditLimitPaise: limitPaise })];
    for (const name of names.slice(1)) {
      ids.push(await newCard(name, { creditLimitPaise: undefined, sharedLimitWithCardId: ids[ids.length - 1] }));
    }
    return ids;
  };

  beforeAll(async () => {
    const [{ name }] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (!name.endsWith('_test')) throw new Error(`Refusing to run against "${name}"`);
  });

  beforeEach(async () => {
    userId = await newUser();
    categoryId = (await db.category.create({ data: { name: `Shared ${randomUUID()}` } })).id;
    services = clients.map((client) => servicesFor(client, userId));
    cards = services[0].cards;
  });

  afterEach(async () => {
    await db.purchase.deleteMany({ where: { categoryId } });
    await db.cardPayment.deleteMany({ where: { card: { user: { email: { startsWith: 'shared-' } } } } });
    await db.openingBalanceAdjustment.deleteMany({ where: { card: { user: { email: { startsWith: 'shared-' } } } } });
    await db.user.deleteMany({ where: { email: { startsWith: 'shared-' } } }); // cascades cards and shared limits
    await db.category.delete({ where: { id: categoryId } });
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.$disconnect()));
  });

  describe('groups', () => {
    it('three cards linked one through another form one group on one limit', async () => {
      const ids = await group(100_000, 'A', 'B', 'C');
      for (const [i, id] of ids.entries()) await buy([[id, (i + 1) * 10_000]]);

      for (const [i, id] of ids.entries()) {
        const card = await view(id);
        expect(card).toMatchObject({ creditLimitPaise: 100_000, outstandingPaise: (i + 1) * 10_000, availableCreditPaise: 40_000 });
        expect(card.sharedLimit).toMatchObject({ totalOutstandingPaise: 60_000 });
        expect(card.sharedLimit!.otherCards).toHaveLength(2);
      }
      expect(await db.sharedLimit.count({ where: { userId } })).toBe(1);
    });

    it('checks a split across three members against the limit as a sum', async () => {
      const [a, b, c] = await group(50_000, 'A', 'B', 'C');
      await expect(buy([[a, 20_000], [b, 20_000], [c, 10_001]])).rejects.toBeInstanceOf(BadRequestException);
      await expect(buy([[a, 20_000], [b, 20_000], [c, 10_000]])).resolves.toBeDefined();
    });

    it('editing a purchase onto another member does not count its old legs twice', async () => {
      const [a, b] = await group(50_000, 'A', 'B');
      const purchase = await buy([[a, 50_000]]);
      await services[0].purchases.update(purchase.id, purchaseDto([[b, 50_000]]));
      expect((await view(a)).outstandingPaise).toBe(0);
      expect((await view(b)).availableCreditPaise).toBe(0);
    });

    it('moving a card between groups moves only that card and its outstanding', async () => {
      const [a, b] = await group(100_000, 'A', 'B');
      const [c, d] = await group(70_000, 'C', 'D');
      await buy([[b, 15_000]]);

      await link(b, c);

      expect(await view(a)).toMatchObject({ creditLimitPaise: 100_000, availableCreditPaise: 100_000 });
      for (const id of [b, c, d]) expect(await view(id)).toMatchObject({ creditLimitPaise: 70_000, availableCreditPaise: 55_000 });
      await link(a, c); // the emptied group disappears
      expect(await db.sharedLimit.count({ where: { userId } })).toBe(1);
    });
  });

  describe('unlinking', () => {
    it('uses the entered limit and keeps every outstanding balance exactly once', async () => {
      const [a, b, c] = await group(50_000, 'A', 'B', 'C');
      await buy([[a, 30_000], [b, 15_000]]);

      await cards.unlinkSharedLimit(b, own(20_000, { confirmIncreasePaise: 20_000 }));

      expect(await view(b)).toMatchObject({
        creditLimitPaise: 20_000,
        outstandingPaise: 15_000,
        availableCreditPaise: 5_000,
        sharedLimit: null,
      });
      for (const id of [a, c]) expect(await view(id)).toMatchObject({ creditLimitPaise: 50_000, availableCreditPaise: 20_000 });
      const total = (await cards.findAll(true)).reduce((sum, card) => sum + card.outstandingPaise, 0);
      expect(total).toBe(45_000);
    });

    it.each([0, -1])('an invalid limit (%i) that gets past the DTO is refused by the database, changing nothing', async (creditLimitPaise) => {
      const [, b] = await group(50_000, 'A', 'B');
      await expect(cards.unlinkSharedLimit(b, own(creditLimitPaise))).rejects.toThrow();
      expect((await view(b)).sharedLimit).not.toBeNull();
    });

    it('rejects a card that has no shared limit', async () => {
      await expect(cards.unlinkSharedLimit(await newCard('A'), own(1))).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('bank and ownership', () => {
    it('rejects linking different banks, on link and on create, leaving nothing behind', async () => {
      const hdfc = await newCard('A');
      const sbi = await newCard('B', { bank: 'SBI' });
      await expect(link(sbi, hdfc)).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        cards.create(cardDto('C', { bank: 'Axis', creditLimitPaise: undefined, sharedLimitWithCardId: hdfc })),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(await db.sharedLimit.count({ where: { userId } })).toBe(0);
      expect(await db.card.count({ where: { userId } })).toBe(2);
    });

    it('treats spellings of one bank as the same bank', async () => {
      const a = await newCard('A', { bank: 'HDFC' });
      for (const bank of [' hdfc ', 'HDFC Bank', 'Hdfc  BANK Ltd.']) {
        expect((await link(await newCard(bank, { bank }), a)).sharedLimit).not.toBeNull();
      }
    });

    it('rejects changing a linked card to another bank, but allows respelling the same one', async () => {
      const [a] = await group(50_000, 'A', 'B');
      await expect(cards.update(a, { bank: 'SBI' })).rejects.toBeInstanceOf(ConflictException);
      await expect(cards.update(a, { bank: 'HDFC Bank' })).resolves.toMatchObject({ bank: 'HDFC Bank', creditLimitPaise: 50_000 });
    });

    it("cannot link to, or act on, another user's card", async () => {
      const mine = await newCard('A');
      const others = servicesFor(db, await newUser()).cards;
      const theirs = (await others.create(cardDto('B'))).id;
      await expect(link(mine, theirs)).rejects.toBeInstanceOf(BadRequestException);
      await expect(link(theirs, mine)).rejects.toBeInstanceOf(NotFoundException);
      await expect(cards.changeSharedLimit(theirs, { limitPaise: 1 })).rejects.toBeInstanceOf(NotFoundException);
      await expect(cards.unlinkSharedLimit(theirs, own(1))).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('changing limits', () => {
    it('ordinary edits never touch the shared limit, and a limit sent with one is refused', async () => {
      const [a, b] = await group(50_000, 'A', 'B');
      await cards.changeSharedLimit(a, { limitPaise: 80_000 });

      await cards.update(b, { name: 'Renamed', dueDay: 9 });
      await expect(cards.update(b, { name: 'Again', creditLimitPaise: 50_000 })).rejects.toBeInstanceOf(ConflictException);

      expect(await view(a)).toMatchObject({ creditLimitPaise: 80_000 });
      expect(await view(b)).toMatchObject({ creditLimitPaise: 80_000, name: 'Renamed', dueDay: 9 });
    });

    it('any member can change the shared limit, only through the explicit operation', async () => {
      const [a, b, c] = await group(50_000, 'A', 'B', 'C');
      await cards.changeSharedLimit(c, { limitPaise: 90_000 });
      for (const id of [a, b, c]) expect((await view(id)).creditLimitPaise).toBe(90_000);
      await expect(cards.changeSharedLimit(await newCard('D'), { limitPaise: 1 })).rejects.toBeInstanceOf(ConflictException);
    });

    it('creating a linked card keeps the group limit and refuses a limit of its own', async () => {
      const [a] = await group(50_000, 'A', 'B');
      await expect(cards.create(cardDto('C', { creditLimitPaise: 7_777, sharedLimitWithCardId: a }))).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await newCard('C', { creditLimitPaise: undefined, sharedLimitWithCardId: a });
      expect((await view(a)).creditLimitPaise).toBe(50_000);
    });
  });

  describe('archived cards and deletion', () => {
    it('an archived card that owes money keeps counting and cannot leave the group', async () => {
      const [a, b] = await group(50_000, 'A', 'B');
      const other = await newCard('C');
      await buy([[b, 10_000]]);
      await cards.archive(b);

      await expect(cards.unlinkSharedLimit(b, own(20_000))).rejects.toBeInstanceOf(ConflictException);
      await expect(link(b, other)).rejects.toBeInstanceOf(ConflictException);
      await expect(cards.remove(b)).rejects.toBeInstanceOf(ConflictException);
      expect((await view(a)).availableCreditPaise).toBe(40_000);

      await services[0].payments.create({ cardId: b, amountPaise: 10_000, date: '2026-06-20' });
      await expect(cards.unlinkSharedLimit(b, own(20_000, { confirmIncreasePaise: 20_000 }))).resolves.toMatchObject({ sharedLimit: null });
    });

    it('refuses to delete a card with an opening outstanding balance', async () => {
      const [a, b] = await group(50_000, 'A', 'B');
      await cards.adjustOpeningBalance(b, { openingOutstandingPaise: 20_000, openingDate: '2026-01-01', reason: 'x' });
      await expect(cards.remove(b)).rejects.toBeInstanceOf(ConflictException);
      expect((await view(a)).availableCreditPaise).toBe(30_000);
    });

    it('refuses to delete a card with a purchase or a payment, even when nothing is owed', async () => {
      const [a, b] = await group(50_000, 'A', 'B');
      const purchase = await buy([[a, 1_000]]);
      await services[0].refunds.create({ transactionId: purchase.legs[0].id, amountPaise: 1_000, date: '2026-06-16' });
      await services[0].payments.create({ cardId: b, amountPaise: 1_000, date: '2026-06-16' });
      await expect(cards.remove(a)).rejects.toBeInstanceOf(ConflictException);
      await expect(cards.remove(b)).rejects.toBeInstanceOf(ConflictException);
    });

    it('deletes a clean member without affecting the rest of the group', async () => {
      const [a, b] = await group(50_000, 'A', 'B');
      await cards.remove(b);
      expect(await view(a)).toMatchObject({ creditLimitPaise: 50_000 });
    });
  });

  it('refunds and payments on one card free credit on the others', async () => {
    const [a, b] = await group(50_000, 'A', 'B');
    const purchase = await buy([[a, 20_000], [b, 20_000]]);
    const legOnB = purchase.legs.find((leg) => leg.cardId === b)!;

    await services[0].refunds.create({ transactionId: legOnB.id, amountPaise: 5_000, date: '2026-06-20' });
    expect(await view(a)).toMatchObject({ outstandingPaise: 20_000, availableCreditPaise: 15_000 });

    const payment = await services[0].payments.create({ cardId: b, amountPaise: 10_000, date: '2026-06-21' });
    expect(await view(a)).toMatchObject({ outstandingPaise: 20_000, availableCreditPaise: 25_000 });

    await services[0].payments.remove(payment.id);
    expect((await view(a)).availableCreditPaise).toBe(15_000);
  });

  describe('database constraints (writes that bypass the services)', () => {
    let a: string;
    let sharedLimitId: string;

    beforeEach(async () => {
      [a] = await group(50_000, 'A', 'B');
      sharedLimitId = (await db.card.findUniqueOrThrow({ where: { id: a } })).sharedLimitId!;
    });

    const raw = async (id: string, data: object) => db.card.update({ where: { id }, data });

    it('refuses another user or another bank in a group', async () => {
      const theirs = (await servicesFor(db, await newUser()).cards.create(cardDto('X'))).id;
      const sbi = await newCard('Y', { bank: 'SBI' });
      const join = { sharedLimitId, creditLimitPaise: null };
      await expect(raw(theirs, join)).rejects.toMatchObject({ code: 'P2003' });
      await expect(raw(sbi, join)).rejects.toMatchObject({ code: 'P2003' });
      await expect(raw(a, { bank: 'SBI' })).rejects.toMatchObject({ code: 'P2003' });
      await expect(raw(a, { userId: await newUser() })).rejects.toMatchObject({ code: 'P2003' });
    });

    it('derives bankKey itself, so it cannot be forged', async () => {
      const sbi = await newCard('Y', { bank: 'SBI' });
      expect((await raw(sbi, { bankKey: 'hdfc' })).bankKey).toBe('sbi');
    });

    it('refuses zero or negative limits', async () => {
      const own = await newCard('C');
      for (const limit of [0, -5]) {
        await expect(raw(own, { creditLimitPaise: limit })).rejects.toThrow(/card_credit_limit_positive_check/);
        await expect(db.sharedLimit.update({ where: { id: sharedLimitId }, data: { limitPaise: limit } })).rejects.toThrow(
          /shared_limit_positive_check/,
        );
      }
    });

    it('refuses a card with both limits or with none', async () => {
      await expect(raw(a, { creditLimitPaise: 50_000 })).rejects.toThrow(/card_own_or_shared_limit_check/);
      await expect(raw(a, { sharedLimitId: null })).rejects.toThrow(/card_own_or_shared_limit_check/);
    });

    it('refuses to delete a shared limit that still has cards', async () => {
      await expect(db.sharedLimit.delete({ where: { id: sharedLimitId } })).rejects.toMatchObject({ code: 'P2003' });
      expect((await view(a)).creditLimitPaise).toBe(50_000);
    });
  });

  describe('unlinking never raises total credit silently', () => {
    it('refuses without a repeated limit, and without the exact increase', async () => {
      const [a, b] = await group(50_000, 'A', 'B');
      await expect(cards.unlinkSharedLimit(b, { creditLimitPaise: 20_000, confirmCreditLimitPaise: 2_000 })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      for (const extra of [{}, { confirmIncreasePaise: 5_000 }]) {
        await expect(cards.unlinkSharedLimit(b, own(20_000, extra))).rejects.toMatchObject({
          response: { code: 'CREDIT_INCREASE', increasePaise: 20_000 },
        });
      }
      expect((await view(b)).sharedLimit).not.toBeNull();

      await cards.unlinkSharedLimit(b, own(20_000, { confirmIncreasePaise: 20_000 }));
      expect((await view(a)).creditLimitPaise).toBe(50_000);
    });

    it('splits the limit without extra confirmation when the total does not grow', async () => {
      const [a, b, c] = await group(50_000, 'A', 'B', 'C');
      await cards.unlinkSharedLimit(b, own(20_000, { remainingSharedLimitPaise: 30_000 }));
      expect((await view(b)).creditLimitPaise).toBe(20_000);
      for (const id of [a, c]) expect((await view(id)).creditLimitPaise).toBe(30_000);
    });

    it('compares the last card leaving with the shared limit alone', async () => {
      const [a, b] = await group(50_000, 'A', 'B');
      await cards.unlinkSharedLimit(b, own(10_000, { remainingSharedLimitPaise: 40_000 }));
      await expect(cards.unlinkSharedLimit(a, own(40_000, { remainingSharedLimitPaise: 1 }))).rejects.toBeInstanceOf(BadRequestException);
      await expect(cards.unlinkSharedLimit(a, own(40_001))).rejects.toMatchObject({ response: { code: 'CREDIT_INCREASE' } });
      await cards.unlinkSharedLimit(a, own(40_000));
      expect(await db.sharedLimit.count({ where: { userId } })).toBe(0);
    });
  });

  describe('taking back a payment whose credit was used again', () => {
    const overLimit = { response: { code: 'OVER_LIMIT' } };
    const payments = () => services[0].payments;

    it('on another card of the group: refused unless confirmed', async () => {
      const [a, b] = await group(50_000, 'A', 'B');
      await buy([[a, 50_000]]);
      const payment = await pay(a, 30_000);
      await buy([[b, 30_000]]);

      await expect(payments().remove(payment.id)).rejects.toMatchObject(overLimit);
      await expect(payments().update(payment.id, { amountPaise: 29_999, date: '2026-06-20' })).rejects.toMatchObject(overLimit);
      // Dated before the opening date, the payment would stop counting.
      await expect(payments().update(payment.id, { amountPaise: 30_000, date: '2025-12-31' })).rejects.toMatchObject(overLimit);
      expect((await view(b)).availableCreditPaise).toBe(0);

      await payments().update(payment.id, { amountPaise: 40_000, date: '2026-06-20' });
      expect((await view(b)).availableCreditPaise).toBe(10_000);
      await payments().remove(payment.id, true);
      expect((await view(b)).availableCreditPaise).toBe(-30_000);
    });

    it('on an individual card: the same rule, and unused credit can be taken back freely', async () => {
      const card = await newCard('A');
      await buy([[card, 50_000]]);
      const [used, unused] = [await pay(card, 20_000), await pay(card, 10_000)];
      await buy([[card, 20_000]]);
      await expect(payments().remove(used.id)).rejects.toMatchObject(overLimit);
      await payments().remove(unused.id);
      expect((await view(card)).availableCreditPaise).toBe(0);
    });

    it('lets an already overspent card improve', async () => {
      const card = await newCard('A', { creditLimitPaise: 10_000, openingOutstandingPaise: 30_000 });
      const payment = await pay(card, 5_000);
      await payments().update(payment.id, { amountPaise: 6_000, date: '2026-06-20' });
      expect((await view(card)).availableCreditPaise).toBe(-14_000);
    });
  });

  describe('opening balance', () => {
    const correction = (openingOutstandingPaise: number, extra = {}) => ({
      openingOutstandingPaise,
      openingDate: '2026-01-01',
      reason: 'Matched to the statement',
      ...extra,
    });

    it('is freely editable on a new individual card', async () => {
      const card = await newCard('A');
      expect(await cards.update(card, { openingOutstandingPaise: 5_000, openingDate: '2026-02-01' })).toMatchObject({
        openingOutstandingPaise: 5_000,
        openingDate: '2026-02-01',
        openingBalanceLocked: false,
      });
    });

    it.each(['a purchase', 'a payment', 'a shared limit', 'archiving', 'a correction'])('is fixed for ordinary edits after %s', async (cause) => {
      const [card, partner] = [await newCard('A'), await newCard('B')];
      if (cause === 'a purchase') await buy([[card, 1_000]]);
      if (cause === 'a payment') await pay(card, 1_000);
      if (cause === 'a shared limit') await link(card, partner);
      if (cause === 'archiving') await cards.archive(card);
      if (cause === 'a correction') await cards.adjustOpeningBalance(card, correction(1));
      const before = await view(card);
      expect(before.openingBalanceLocked).toBe(true);

      await expect(cards.update(card, { openingOutstandingPaise: 9_999 })).rejects.toBeInstanceOf(ConflictException);
      await expect(cards.update(card, { openingDate: '2026-03-01' })).rejects.toBeInstanceOf(ConflictException);
      const unchanged = { openingOutstandingPaise: before.openingOutstandingPaise, openingDate: before.openingDate };
      await expect(cards.update(card, { name: 'Renamed', ...unchanged })).resolves.toMatchObject({ name: 'Renamed', ...unchanged });
    });

    it('a correction is recorded with its reason and moves the whole group, archived cards included', async () => {
      const [a, b] = await group(50_000, 'A', 'B');
      await cards.archive(b);
      await cards.adjustOpeningBalance(b, correction(20_000));

      expect((await view(a)).availableCreditPaise).toBe(30_000);
      expect(await cards.listOpeningBalanceAdjustments(b)).toEqual([
        expect.objectContaining({ previousOutstandingPaise: 0, newOutstandingPaise: 20_000, reason: 'Matched to the statement' }),
      ]);
      await expect(cards.adjustOpeningBalance(b, correction(20_000))).rejects.toBeInstanceOf(BadRequestException);
      await cards.adjustOpeningBalance(b, correction(0));
      await expect(cards.remove(b)).rejects.toBeInstanceOf(ConflictException);
    });

    it('refuses an unconfirmed correction that overspends the group, recording nothing', async () => {
      const [a, b] = await group(50_000, 'A', 'B');
      await buy([[a, 40_000]]);
      await expect(cards.adjustOpeningBalance(b, correction(10_001))).rejects.toMatchObject({ response: { code: 'OVER_LIMIT' } });
      expect(await cards.listOpeningBalanceAdjustments(b)).toEqual([]);
      await cards.adjustOpeningBalance(b, correction(10_001, { confirmOverLimit: true }));
      expect((await view(a)).availableCreditPaise).toBe(-1);
    });

    it('the opening date cannot cross recorded activity in either direction', async () => {
      const card = await newCard('A');
      await buy([[card, 1_000]]); // 2026-06-15
      await expect(cards.adjustOpeningBalance(card, correction(0, { openingDate: '2026-06-16' }))).rejects.toBeInstanceOf(ConflictException);
      await cards.adjustOpeningBalance(card, correction(0, { openingDate: '2026-06-15' }));
      expect((await view(card)).outstandingPaise).toBe(1_000);
      await db.cardPayment.create({ data: { cardId: card, amountPaise: 500, date: new Date('2026-06-01') } }); // predates opening, so uncounted
      await expect(cards.adjustOpeningBalance(card, correction(0, { openingDate: '2026-05-01' }))).rejects.toBeInstanceOf(ConflictException);
    });

    it("cannot be corrected or listed on another user's card", async () => {
      const theirs = (await servicesFor(db, await newUser()).cards.create(cardDto('B'))).id;
      await expect(cards.adjustOpeningBalance(theirs, correction(1))).rejects.toBeInstanceOf(NotFoundException);
      await expect(cards.listOpeningBalanceAdjustments(theirs)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('bank identity', () => {
    it.each([
      ['SBI', 'State Bank of India'],
      ['sbi card', 'S.B.I.'],
      ['HDFC', 'HDFC Bank Ltd.'],
      ['Amex', 'American Express'],
      ['Some Local Bank', 'some local'],
    ])('%s and %s can share a limit', async (first, second) => {
      const a = await newCard('A', { bank: first });
      expect((await link(await newCard('B', { bank: second }), a)).sharedLimit).not.toBeNull();
    });

    it.each([
      ['State Bank of India', 'Bank of India'],
      ['Union Bank of India', 'Bank of India'],
      ['SBI', 'unlisted:sbi'],
      ['HDFC', 'HDFC Securities'],
    ])('%s and %s cannot', async (first, second) => {
      const a = await newCard('A', { bank: first });
      await expect(link(await newCard('B', { bank: second }), a)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses an alias that could never match', async () => {
      await expect(db.bankAlias.create({ data: { alias: 'HDFC Bank', bankId: 'hdfc' } })).rejects.toThrow(/bank_alias_normalized_check/);
    });
  });

  describe('concurrency', () => {
    it('four simultaneous purchases on four members never overspend the limit', async () => {
      const ids = await group(100_000, 'A', 'B', 'C', 'D');
      const outcomes = await Promise.allSettled(ids.map((id, i) => buy([[id, 30_000]], services[i])));

      const rejected = outcomes.filter((o): o is PromiseRejectedResult => o.status === 'rejected');
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(BadRequestException);
      expect((await view(ids[0])).sharedLimit!.totalOutstandingPaise).toBe(90_000);
      expect(await db.purchase.count({ where: { categoryId } })).toBe(3);
    });

    it.each(['a shared limit', 'one individual card'])('taking back a payment racing a purchase never overspends %s', async (kind) => {
      for (let round = 0; round < 8; round++) {
        const [paid, buyer] = kind === 'a shared limit' ? await group(50_000, 'A', 'B') : Array(2).fill(await newCard('A'));
        await buy([[paid, 50_000]]);
        const payment = await pay(paid, 50_000);
        const takeBack =
          round % 2 === 0
            ? services[0].payments.remove(payment.id)
            : services[0].payments.update(payment.id, { amountPaise: 1, date: '2026-06-20' });
        const outcomes = await Promise.allSettled([takeBack, buy([[buyer, 50_000]], services[1])]);

        expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
        if (outcomes[0].status === 'rejected') expect(outcomes[0].reason).toMatchObject({ response: { code: 'OVER_LIMIT' } });
        if (outcomes[1].status === 'rejected') expect(outcomes[1].reason).toBeInstanceOf(BadRequestException);
        expect((await view(buyer)).availableCreditPaise).toBeGreaterThanOrEqual(0);
      }
    });

    it('a balance correction racing a purchase on another card never overspends', async () => {
      for (let round = 0; round < 8; round++) {
        const [a, b] = await group(50_000, 'A', 'B');
        const outcomes = await Promise.allSettled([
          services[0].cards.adjustOpeningBalance(a, { openingOutstandingPaise: 50_000, openingDate: '2026-01-01', reason: 'x' }),
          buy([[b, 50_000]], services[1]),
        ]);
        expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
        expect((await view(b)).availableCreditPaise).toBe(0);
      }
    });

    it('a card list read during writes shows every member the same available credit', async () => {
      const [a, b] = await group(1_000_000, 'A', 'B', 'C');
      let writing = true;
      const writes = (async () => {
        for (let i = 0; i < 25; i++) await buy([[i % 2 ? a : b, 1_000]], services[1]);
      })().finally(() => (writing = false));
      const seen = new Set<number>();
      while (writing) {
        const available = (await services[2].cards.findAll(false)).map((card) => card.availableCreditPaise);
        expect(new Set(available).size).toBe(1);
        seen.add(available[0]);
      }
      await writes;
      expect(seen.size).toBeGreaterThan(1); // reads really did overlap writes
    });

    it('purchases racing with link, unlink and limit changes end consistent, without deadlocks', async () => {
      for (let round = 0; round < 5; round++) {
        const [a, b, c] = await group(100_000, 'A', 'B', 'C');
        const outcomes = await Promise.allSettled([
          buy([[a, 30_000], [c, 30_000]], services[0]),
          buy([[c, 30_000], [b, 30_000]], services[1]),
          services[2].cards.unlinkSharedLimit(b, own(40_000, { confirmIncreasePaise: 40_000 })),
          services[3].cards.changeSharedLimit(a, { limitPaise: 90_000 }),
        ]);

        for (const outcome of outcomes) {
          if (outcome.status === 'rejected') expect(outcome.reason).toBeInstanceOf(BadRequestException);
        }
        expect(outcomes.slice(2).map((o) => o.status)).toEqual(['fulfilled', 'fulfilled']);
        const charged = outcomes.slice(0, 2).filter((o) => o.status === 'fulfilled').length * 60_000;
        const [va, vb, vc] = [await view(a), await view(b), await view(c)];
        expect(va.outstandingPaise + vb.outstandingPaise + vc.outstandingPaise).toBe(charged);
        expect(vb).toMatchObject({ creditLimitPaise: 40_000, sharedLimit: null });
        expect(vb.availableCreditPaise).toBeGreaterThanOrEqual(0);
        expect(va.creditLimitPaise).toBe(90_000);
        expect(va.availableCreditPaise).toBeGreaterThanOrEqual(0);
      }
    });
  });
});
