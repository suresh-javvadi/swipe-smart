import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { seedCatalogue } from '../../prisma/seed';
import { CardsService } from '../cards/cards.service';
import { CardNetwork, PrismaClient } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { PurchasesService } from '../purchases/purchases.service';
import { RefundsService } from '../refunds/refunds.service';
import { TransactionsService } from '../transactions/transactions.service';
import type { CurrentUserService } from '../users/current-user.service';
import { CardProductsService } from './card-products.service';

// Catalogue management end to end against real PostgreSQL: changes made
// through CardProductsService, rewards observed through real purchases.
// Throwaway database only -- see purchases.concurrency.spec.ts.
const TEST_DATABASE_URL =
  process.env.CONCURRENCY_TEST_DATABASE_URL ?? 'postgresql://postgres:localdev@127.0.0.1:5433/swipesmart_concurrency_test';

const clients = Array.from({ length: 2 }, () => new PrismaClient({ adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL }) }));
const db = clients[0];

function servicesFor(client: PrismaClient, userId: string) {
  const prisma = client as unknown as PrismaService;
  const currentUser = { getCurrentUserId: async () => userId } as unknown as CurrentUserService;
  const transactions = new TransactionsService(prisma);
  return {
    products: new CardProductsService(prisma, currentUser),
    cards: new CardsService(prisma, currentUser, transactions),
    purchases: new PurchasesService(prisma, currentUser, transactions),
    refunds: new RefundsService(prisma, currentUser, transactions),
  };
}

const EMAIL = 'catalogue-';

describe('Card catalogue management (real PostgreSQL, throwaway database)', () => {
  let userId: string;
  let s: ReturnType<typeof servicesFor>;
  let food: string;
  let fuel: string;
  let shop: string;

  const newUser = async () => (await db.user.create({ data: { email: `${EMAIL}${randomUUID()}@test.local` } })).id;
  const newProduct = (overrides = {}) =>
    s.products.create({
      bank: 'HDFC',
      name: `Card ${randomUUID()}`,
      rewardType: 'POINTS',
      effectiveFrom: '2026-01-01',
      points: 4,
      perAmountPaise: 20_000,
      paisePerPoint: 25,
      excludedCategoryIds: [fuel],
      ...overrides,
    });
  const newCard = async (productId?: string) =>
    (
      await s.cards.create({
        name: 'Test',
        bank: 'HDFC',
        creditLimitPaise: 100_000_000,
        openingDate: '2026-01-01',
        billingDay: 5,
        dueDay: 20,
        ...(productId && { productId }),
      })
    ).id;
  const buy = (cardId: string, amountPaise: number, date: string, overrides: object = {}, using = s) =>
    using.purchases.create({
      categoryId: food,
      channel: 'ONLINE' as const,
      date,
      totalAmountPaise: amountPaise,
      legs: [{ cardId, amountPaise }],
      ...overrides,
    });
  const points = async (...args: Parameters<typeof buy>) => (await buy(...args)).legs[0].pointsEarned;
  const recommend = async (cardId: string, amountPaise: number, date: string, overrides: object = {}) =>
    (await s.purchases.recommend({ categoryId: food, channel: 'ONLINE', date, amountPaise, ...overrides })).recommendations.find((r) => r.cardId === cardId)!;
  const offerDto = (overrides = {}) => ({
    merchantId: shop,
    title: 'Rs 100 off',
    discountType: 'FLAT' as const,
    discountValue: 10_000,
    minSpendPaise: 50_000,
    usesPerMonth: 1,
    effectiveFrom: '2026-01-01',
    ...overrides,
  });

  beforeAll(async () => {
    const [{ name }] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (!name.endsWith('_test')) throw new Error(`Refusing to run against "${name}"`);
  });

  beforeEach(async () => {
    userId = await newUser();
    s = servicesFor(db, userId);
    food = (await db.category.create({ data: { name: `Food ${randomUUID()}` } })).id;
    fuel = (await db.category.create({ data: { name: `Fuel ${randomUUID()}` } })).id;
    shop = (await db.merchant.create({ data: { name: `Shop ${randomUUID()}`, defaultCategoryId: food } })).id;
  });

  afterEach(async () => {
    const mine = { user: { email: { startsWith: EMAIL } } };
    await db.purchase.deleteMany({ where: { transactions: { some: { card: mine } } } });
    await db.card.deleteMany({ where: mine });
    await db.catalogueChange.deleteMany({ where: mine });
    await db.cardProduct.deleteMany({ where: { owner: { email: { startsWith: EMAIL } } } });
    await db.user.deleteMany({ where: { email: { startsWith: EMAIL } } });
    await db.merchant.deleteMany({ where: { id: shop } });
    await db.category.deleteMany({ where: { id: { in: [food, fuel] } } });
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.$disconnect()));
  });

  describe('products', () => {
    it('creates a product whose rates, exclusions and point value drive real rewards', async () => {
      const product = await newProduct();
      expect(product).toMatchObject({ isSystem: false, rewardType: 'POINTS', pointValues: [{ paisePerPoint: 25, validFrom: '2026-01-01' }] });
      expect(product.rules).toHaveLength(2);
      const card = await newCard(product.id);

      expect(await recommend(card, 100_000, '2026-06-10')).toMatchObject({ pointsEarned: 20, estimatedValuePaise: 500 });
      expect(await points(card, 100_000, '2026-06-10')).toBe(20);
      expect(await points(card, 19_999, '2026-06-10')).toBe(0);
      expect(await points(card, 100_000, '2026-06-10', { categoryId: fuel })).toBeNull();
    });

    it('creates a cashback product', async () => {
      const product = await newProduct({ rewardType: 'CASHBACK', points: undefined, perAmountPaise: undefined, paisePerPoint: undefined, cashbackBps: 150 });
      const purchase = await buy(await newCard(product.id), 99_999, '2026-06-10');
      expect(purchase.legs[0]).toMatchObject({ pointsEarned: null, cashbackPaise: 1_499 });
    });

    it('edits details and records who changed what', async () => {
      const product = await newProduct();
      const updated = await s.products.update(product.id, { bank: 'HDFC', name: product.name, network: 'VISA', description: 'Everyday card' });
      expect(updated).toMatchObject({ network: 'VISA', description: 'Everyday card' });
      expect(updated.changes[0]).toMatchObject({ entity: 'PRODUCT', action: 'UPDATED', before: { network: null }, after: { network: 'VISA' } });
      expect(updated.changes[0].changedBy).toContain(EMAIL);
    });

    it('refuses a second product with the same bank and name, however they are typed', async () => {
      const product = await newProduct({ bank: 'State Bank of India' });
      await expect(newProduct({ bank: 'sbi', name: `  ${product.name.toUpperCase()} ` })).rejects.toBeInstanceOf(ConflictException);
      const other = await newProduct({ bank: 'SBI' });
      await expect(s.products.update(other.id, { bank: 'SBI', name: product.name })).rejects.toBeInstanceOf(ConflictException);
    });

    it('hides an archived product from new cards but keeps it earning on its own', async () => {
      const product = await newProduct();
      const card = await newCard(product.id);
      await s.products.setArchived(product.id, true);

      expect((await s.products.list(false)).some((p) => p.id === product.id)).toBe(false);
      await expect(newCard(product.id)).rejects.toBeInstanceOf(BadRequestException);
      await expect(s.products.addCap(product.id, { name: 'x', unit: 'POINTS', limit: 1, period: 'CALENDAR_MONTH' })).rejects.toBeInstanceOf(ConflictException);
      expect(await points(card, 100_000, '2026-06-10')).toBe(20);

      await s.products.setArchived(product.id, false);
      await expect(newCard(product.id)).resolves.toBeDefined();
    });

    it('protects system products, and keeps other users\' products private', async () => {
      const system = await db.cardProduct.create({ data: { bank: 'HDFC', name: `System ${randomUUID()}`, rewardType: 'POINTS' } });
      try {
        await expect(s.products.update(system.id, { bank: 'HDFC', name: 'Mine now' })).rejects.toBeInstanceOf(ForbiddenException);
        await expect(s.products.setExclusions(system.id, { categoryIds: [fuel], effectiveFrom: '2026-01-01' })).rejects.toBeInstanceOf(ForbiddenException);
      } finally {
        await db.cardProduct.delete({ where: { id: system.id } });
      }

      const mine = await newProduct();
      const other = servicesFor(db, await newUser());
      await expect(other.products.get(mine.id)).rejects.toBeInstanceOf(NotFoundException);
      await expect(other.products.setArchived(mine.id, true)).rejects.toBeInstanceOf(NotFoundException);
      expect((await other.products.list(true)).some((p) => p.id === mine.id)).toBe(false);
    });

    it('links and unlinks a card without touching its money or past rewards', async () => {
      const product = await newProduct();
      const card = await newCard();
      expect(await points(card, 100_000, '2026-06-10')).toBeNull();
      const before = (await s.cards.findAll(true)).find((c) => c.id === card)!;

      const linked = await s.cards.update(card, { productId: product.id });
      expect(linked).toMatchObject({ outstandingPaise: before.outstandingPaise, creditLimitPaise: before.creditLimitPaise });
      expect(await points(card, 100_000, '2026-06-11')).toBe(20);
      await s.cards.update(card, { productId: null });
      expect(await points(card, 100_000, '2026-06-12')).toBeNull();
      expect((await s.purchases.findAll()).map((p) => p.legs[0].pointsEarned).sort()).toEqual([20, null, null].sort());

      const other = servicesFor(db, await newUser());
      await expect(
        other.cards.create({ name: 'X', bank: 'HDFC', creditLimitPaise: 1, openingDate: '2026-01-01', billingDay: 1, dueDay: 1, productId: product.id }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('card network', () => {
    const details = { name: 'Test', bank: 'HDFC', creditLimitPaise: 100_000_000, openingDate: '2026-01-01', billingDay: 5, dueDay: 20 };
    const stored = async (id: string) => (await db.card.findUniqueOrThrow({ where: { id } })).network;

    it('stores every network, and none, on a card and lets it be changed or cleared', async () => {
      for (const network of [...Object.values(CardNetwork), null]) {
        const card = await s.cards.create({ ...details, network });
        expect(card.network).toBe(network);
        expect(await stored(card.id)).toBe(network);
      }
      const card = await s.cards.create(details);
      expect(card.network).toBeNull();
      expect((await s.cards.update(card.id, { network: 'RUPAY' })).network).toBe('RUPAY');
      expect((await s.cards.update(card.id, { name: 'Renamed' })).network).toBe('RUPAY');
      expect((await s.cards.update(card.id, { network: null })).network).toBeNull();
    });

    it('keeps the card\'s own network whatever its product says or becomes', async () => {
      const visa = await newProduct({ network: 'VISA' });
      const amex = await newProduct({ network: 'AMEX' });
      expect(visa.network).toBe('VISA');

      const unknown = await s.cards.create({ ...details, productId: visa.id });
      const rupay = await s.cards.create({ ...details, productId: visa.id, network: 'RUPAY' });
      await s.products.update(visa.id, { bank: visa.bank, name: visa.name, network: 'MASTERCARD' });
      for (const productId of [amex.id, null, visa.id]) {
        await s.cards.update(unknown.id, { productId });
        await s.cards.update(rupay.id, { productId });
        expect(await stored(unknown.id)).toBeNull();
        expect(await stored(rupay.id)).toBe('RUPAY');
      }
    });

    it('changes no recommendation, reward or balance', async () => {
      const { id: productId } = await newProduct();
      await s.products.addOffer(productId, offerDto({ usesPerMonth: undefined }));
      const results = [];
      for (const network of [null, 'VISA', 'RUPAY'] as const) {
        const card = await s.cards.create({ ...details, productId, network });
        const { cardId: _id, cardName: _name, ...recommendation } = (await recommend(card.id, 60_000, '2026-06-10', { merchantId: shop })) as unknown as Record<string, unknown>;
        const earned = await points(card.id, 60_000, '2026-06-10', { merchantId: shop });
        const { outstandingPaise, availableCreditPaise, creditLimitPaise } = (await s.cards.findAll(true)).find((c) => c.id === card.id)!;
        results.push({ recommendation, earned, outstandingPaise, availableCreditPaise, creditLimitPaise });
      }
      expect(results[0]).toMatchObject({ earned: 12, outstandingPaise: 60_000, recommendation: { discountPaise: 10_000 } });
      expect(results[1]).toEqual(results[0]);
      expect(results[2]).toEqual(results[0]);
    });
  });

  describe('rules', () => {
    it('applies the most specific rate, and an exclusion over any rate', async () => {
      const { id } = await newProduct();
      await s.products.addRule(id, { kind: 'EARN', categoryId: food, points: 10, perAmountPaise: 10_000, effectiveFrom: '2026-01-01' });
      await s.products.addRule(id, { kind: 'EARN', merchantId: shop, channel: 'ONLINE', points: 20, perAmountPaise: 10_000, effectiveFrom: '2026-01-01' });
      const card = await newCard(id);

      expect((await recommend(card, 100_000, '2026-06-10', { merchantId: shop })).pointsEarned).toBe(200);
      expect((await recommend(card, 100_000, '2026-06-10', { merchantId: shop, channel: 'OFFLINE' })).pointsEarned).toBe(100);
      await s.products.setExclusions(id, { categoryIds: [fuel, food], effectiveFrom: '2026-07-01' });
      expect((await recommend(card, 100_000, '2026-06-30', { merchantId: shop })).pointsEarned).toBe(200);
      expect((await recommend(card, 100_000, '2026-07-01', { merchantId: shop })).pointsEarned).toBe(0);
    });

    it('changes a rate from a date on, leaving earlier purchases and their snapshots alone', async () => {
      const product = await newProduct();
      const base = product.rules.find((r) => r.kind === 'EARN')!;
      const card = await newCard(product.id);
      const old = await buy(card, 100_000, '2026-06-10');
      const snapshot = await db.rewardAccrual.findMany({ where: { transaction: { cardId: card } } });

      const next = { kind: 'EARN' as const, points: 1, perAmountPaise: 20_000 };
      await expect(s.products.replaceRule(product.id, base.id, { ...next, effectiveFrom: '2026-06-10' })).rejects.toThrow(/2026-06-10/);
      const changed = await s.products.replaceRule(product.id, base.id, { ...next, effectiveFrom: '2026-07-01' });

      expect(changed.rules.find((r) => r.id === base.id)).toMatchObject({ points: 4, validFrom: '2026-01-01', validTo: '2026-06-30', used: true });
      expect(changed.changes[0]).toMatchObject({ entity: 'RULE', action: 'REPLACED', before: { points: 4 }, after: { points: 1, validFrom: '2026-07-01' } });
      expect(await db.rewardAccrual.findMany({ where: { transaction: { cardId: card } } })).toEqual(snapshot);
      expect(await points(card, 100_000, '2026-06-30')).toBe(20); // backdated: the old rate
      expect(await points(card, 100_000, '2026-07-01')).toBe(5);

      // Editing the old purchase recalculates it with the rate of its own date.
      const edited = await s.purchases.update(old.id, { categoryId: food, channel: 'ONLINE', date: '2026-06-10', totalAmountPaise: 200_000, legs: [{ cardId: card, amountPaise: 200_000 }] });
      expect(edited.legs[0].pointsEarned).toBe(40);
    });

    it('never removes or shortens a rule that decided a purchase, including an exclusion', async () => {
      const product = await newProduct();
      const [earn, exclude] = ['EARN', 'EXCLUDE'].map((kind) => product.rules.find((r) => r.kind === kind)!);
      const card = await newCard(product.id);
      await buy(card, 100_000, '2026-06-10');
      await buy(card, 100_000, '2026-06-20', { categoryId: fuel });

      for (const [rule, last] of [[earn, '2026-06-10'], [exclude, '2026-06-20']] as const) {
        await expect(s.products.removeRule(product.id, rule.id)).rejects.toBeInstanceOf(ConflictException);
        await expect(s.products.endRule(product.id, rule.id, { lastDay: '2026-06-09' })).rejects.toBeInstanceOf(ConflictException);
        const ended = await s.products.endRule(product.id, rule.id, { lastDay: last });
        expect(ended.rules.find((r) => r.id === rule.id)).toMatchObject({ validTo: last });
      }
      await expect(s.products.addRule(product.id, { kind: 'EARN', categoryId: food, points: 9, perAmountPaise: 100, effectiveFrom: '2026-06-01' })).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects overlapping rates, unless priorities or dates separate them, and rolls back', async () => {
      const { id } = await newProduct();
      const rate = { kind: 'EARN' as const, points: 1, perAmountPaise: 10_000 };
      await expect(s.products.addRule(id, { ...rate, effectiveFrom: '2026-05-01' })).rejects.toThrow(/already a rate for all spending/);
      expect((await s.products.get(id)).rules).toHaveLength(2);
      expect((await s.products.get(id)).changes.filter((c) => c.entity === 'RULE')).toHaveLength(2);

      await s.products.addRule(id, { ...rate, priority: 1, effectiveFrom: '2026-05-01', validTo: '2026-05-31' });
      await s.products.addRule(id, { ...rate, priority: 1, effectiveFrom: '2026-06-01' });
      expect((await s.products.get(id)).rules).toHaveLength(4);
    });

    it.each([
      ['no rate', { kind: 'EARN' as const }],
      ['an exclusion that earns', { kind: 'EXCLUDE' as const, points: 1, perAmountPaise: 100 }],
      ['an end before its start', { kind: 'EARN' as const, channel: 'ONLINE' as const, points: 1, perAmountPaise: 100, validTo: '2025-12-31' }],
      ['an unreal date', { kind: 'EARN' as const, channel: 'ONLINE' as const, points: 1, perAmountPaise: 100, effectiveFrom: '2026-02-30' }],
      ['both units', { kind: 'EARN' as const, channel: 'ONLINE' as const, points: 1, perAmountPaise: 100, cashbackBps: 5 }],
    ])('rejects a rule with %s', async (_label, dto) => {
      const { id } = await newProduct();
      await expect(s.products.addRule(id, { effectiveFrom: '2026-01-01', ...dto })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('sets the exclusion list from a date, ending what was dropped', async () => {
      const { id } = await newProduct();
      const after = await s.products.setExclusions(id, { categoryIds: [food], effectiveFrom: '2026-07-01' });
      const excluded = after.rules.filter((r) => r.kind === 'EXCLUDE');
      expect(excluded.find((r) => r.categoryId === fuel)).toMatchObject({ validTo: '2026-06-30' });
      expect(excluded.find((r) => r.categoryId === food)).toMatchObject({ validFrom: '2026-07-01', validTo: null });
    });

    it('a purchase racing a rate change is always rewarded by the rule valid on its date', async () => {
      const product = await newProduct();
      const base = product.rules.find((r) => r.kind === 'EARN')!;
      const card = await newCard(product.id);
      const other = servicesFor(clients[1], userId);

      const [change, purchase] = await Promise.allSettled([
        s.products.replaceRule(product.id, base.id, { kind: 'EARN', points: 1, perAmountPaise: 20_000, effectiveFrom: '2026-06-01' }),
        buy(card, 100_000, '2026-06-10', {}, other),
      ]);

      expect(purchase.status).toBe('fulfilled');
      const [accrual] = await db.rewardAccrual.findMany({ where: { transaction: { cardId: card } }, include: { rule: true } });
      expect(accrual.pointsEarned).toBe(change.status === 'fulfilled' ? 5 : 20);
      expect(accrual.rule!.validFrom <= new Date('2026-06-10') && (!accrual.rule!.validTo || accrual.rule!.validTo >= new Date('2026-06-10'))).toBe(true);
    });
  });

  describe('caps', () => {
    const cappedProduct = async (period: 'CALENDAR_MONTH' | 'STATEMENT_CYCLE' = 'CALENDAR_MONTH') => {
      const { id } = await newProduct();
      const { caps } = await s.products.addCap(id, { name: 'Monthly bonus', unit: 'POINTS', limit: 100, period });
      await s.products.addRule(id, { kind: 'EARN', merchantId: shop, points: 10, perAmountPaise: 10_000, capGroupId: caps[0].id, afterCapPoints: 1, effectiveFrom: '2026-01-01' });
      return { id, capId: caps[0].id };
    };

    it('counts each card separately, and frees room when a purchase is refunded', async () => {
      const { id } = await cappedProduct();
      const [a, b] = [await newCard(id), await newCard(id)];
      const first = await buy(a, 80_000, '2026-06-10', { merchantId: shop });
      expect(await points(a, 50_000, '2026-06-11', { merchantId: shop })).toBe(23); // 2 units at 10, 3 at 1
      expect(await points(b, 50_000, '2026-06-11', { merchantId: shop })).toBe(50);

      await s.refunds.create({ transactionId: first.legs[0].id, amountPaise: 80_000, date: '2026-06-12' });
      expect((await s.cards.getUsage(a)).caps[0]).toMatchObject({ limit: 100 });
      expect(await points(a, 30_000, '2026-06-13', { merchantId: shop })).toBe(30);
    });

    it('follows the statement cycle when asked to', async () => {
      const { id } = await cappedProduct('STATEMENT_CYCLE');
      const card = await newCard(id); // billed on the 5th
      expect(await points(card, 100_000, '2026-06-05', { merchantId: shop })).toBe(100);
      expect(await points(card, 100_000, '2026-06-06', { merchantId: shop })).toBe(100);
      expect(await points(card, 100_000, '2026-07-05', { merchantId: shop })).toBe(10);
    });

    it('changes a limit from a date on, keeping what was already used', async () => {
      const { id, capId } = await cappedProduct();
      const card = await newCard(id);
      expect(await points(card, 80_000, '2026-06-10', { merchantId: shop })).toBe(80);
      await expect(s.products.changeCapLimit(id, capId, { limit: 200, effectiveFrom: '2026-06-10' })).rejects.toBeInstanceOf(ConflictException);
      const changed = await s.products.changeCapLimit(id, capId, { limit: 200, effectiveFrom: '2026-06-15' });
      expect(changed.changes[0]).toMatchObject({ entity: 'CAP', before: { limit: 100 }, after: { limit: 200 } });

      expect((await recommend(card, 100_000, '2026-06-14', { merchantId: shop })).pointsEarned).toBe(28);
      expect((await recommend(card, 100_000, '2026-06-15', { merchantId: shop })).pointsEarned).toBe(100);
      await expect(s.products.removeCap(id, capId)).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects a cap of the wrong unit or another product', async () => {
      const { id } = await newProduct();
      const { caps } = await s.products.addCap(id, { name: 'Rupees', unit: 'PAISE', limit: 100, period: 'CALENDAR_MONTH' });
      const foreign = await cappedProduct();
      const rate = { kind: 'EARN' as const, merchantId: shop, points: 10, perAmountPaise: 10_000, effectiveFrom: '2026-01-01' };
      for (const capGroupId of [caps[0].id, foreign.capId]) {
        await expect(s.products.addRule(id, { ...rate, capGroupId })).rejects.toBeInstanceOf(BadRequestException);
      }
    });
  });

  describe('offers', () => {
    it('edits an offer from a date on, still counting uses of the earlier version', async () => {
      const { id } = await newProduct();
      const { offers } = await s.products.addOffer(id, offerDto());
      const card = await newCard(id);
      const used = await buy(card, 60_000, '2026-06-10', { merchantId: shop, offerId: offers[0].id });
      expect(used.offer).toMatchObject({ discountPaise: 10_000 });

      const changed = await s.products.replaceOffer(id, offers[0].id, offerDto({ title: 'Rs 200 off', discountValue: 20_000, effectiveFrom: '2026-06-15' }));
      expect(changed.offers.find((o) => o.id === offers[0].id)).toMatchObject({ validTo: '2026-06-14', used: true });
      const next = changed.offers.find((o) => o.title === 'Rs 200 off')!;

      expect((await recommend(card, 60_000, '2026-06-20', { merchantId: shop })).discountPaise).toBe(0); // June's one use is gone
      expect((await recommend(card, 60_000, '2026-07-01', { merchantId: shop })).discountPaise).toBe(20_000);
      await expect(buy(card, 60_000, '2026-06-20', { merchantId: shop, offerId: next.id })).rejects.toBeInstanceOf(BadRequestException);
      await expect(s.products.removeOffer(id, offers[0].id)).rejects.toBeInstanceOf(ConflictException);

      // A full refund gives the June use back, to the new version too.
      await s.refunds.create({ transactionId: used.legs[0].id, amountPaise: 60_000, date: '2026-06-18' });
      expect((await recommend(card, 60_000, '2026-06-20', { merchantId: shop })).discountPaise).toBe(20_000);
    });

    it('ends, removes and validates offers', async () => {
      const { id } = await newProduct();
      const { offers } = await s.products.addOffer(id, offerDto());
      await s.products.endOffer(id, offers[0].id, { lastDay: '2026-06-30' });
      const card = await newCard(id);
      expect((await recommend(card, 60_000, '2026-06-30', { merchantId: shop })).discountPaise).toBe(10_000);
      expect((await recommend(card, 60_000, '2026-07-01', { merchantId: shop })).discountPaise).toBe(0);
      expect((await s.products.removeOffer(id, offers[0].id)).offers).toHaveLength(0);

      for (const bad of [{ validTo: '2025-01-01' }, { discountType: 'PERCENT' as const, discountValue: 101 }, { requiredPastSpendPaise: 100 }]) {
        await expect(s.products.addOffer(id, offerDto(bad))).rejects.toBeInstanceOf(BadRequestException);
      }
    });
  });

  describe('seed.ts and Axis NEO', () => {
    // Every other row in the throwaway database has a UUID in its name.
    const removeSeeded = async () => {
      const seeded = (row: { name: string }) => !/[0-9a-f]{8}-[0-9a-f]{4}/i.test(row.name);
      const ids = async (rows: Promise<{ id: string; name: string }[]>) => ({ id: { in: (await rows).filter(seeded).map((r) => r.id) } });
      await db.cardProduct.deleteMany({ where: await ids(db.cardProduct.findMany({ where: { ownerId: null } })) });
      await db.merchant.deleteMany({ where: await ids(db.merchant.findMany()) });
      await db.category.deleteMany({ where: await ids(db.category.findMany()) });
    };
    const cleanUp = async () => {
      await db.purchase.deleteMany({ where: { transactions: { some: { card: { userId } } } } });
      await db.card.deleteMany({ where: { userId } });
      await removeSeeded();
    };
    beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => undefined));
    afterEach(async () => {
      jest.restoreAllMocks();
      await cleanUp();
    });

    const catalogue = () =>
      Promise.all([
        db.cardProduct.findMany({ orderBy: { id: 'asc' } }),
        db.rewardRule.findMany({ orderBy: { id: 'asc' } }),
        db.capGroup.findMany({ orderBy: { id: 'asc' } }),
        db.offer.findMany({ orderBy: { id: 'asc' } }),
        db.pointValue.findMany({ orderBy: { id: 'asc' } }),
      ]);

    it('reruns without changing anything, custom products included', async () => {
      const custom = await newProduct();
      await s.products.addOffer(custom.id, offerDto());
      await seedCatalogue(db);
      const before = await catalogue();
      await seedCatalogue(db);
      expect(await catalogue()).toEqual(before);
    });

    it('leaves a custom product alone even when it has the name of a seeded one', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      const custom = await newProduct({ bank: 'Axis Bank', name: 'NEO' });
      await seedCatalogue(db);
      expect(await s.products.get(custom.id)).toEqual(custom);
      expect(await db.cardProduct.count({ where: { bankKey: 'axis', nameKey: (await db.cardProduct.findUniqueOrThrow({ where: { id: custom.id } })).nameKey } })).toBe(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('Skipped'));
    });

    it('stops, changing nothing, when a seeded rule was altered', async () => {
      await seedCatalogue(db);
      await db.rewardRule.update({ where: { id: 'axis-neo-1x-base' }, data: { points: 7 } });
      const before = await catalogue();
      await expect(seedCatalogue(db)).rejects.toThrow(/never overwritten/);
      expect(await catalogue()).toEqual(before);
    });

    it('recommends and rewards Axis NEO by its published terms', async () => {
      await seedCatalogue(db);
      const neo = await db.cardProduct.findFirstOrThrow({ where: { bankKey: 'axis', nameKey: { contains: 'neo' } } });
      const card = await newCard(neo.id);
      const at = async (merchantName: string | null, categoryName?: string) => {
        const merchant = merchantName ? await db.merchant.findUniqueOrThrow({ where: { name: merchantName } }) : null;
        const categoryId = merchant?.defaultCategoryId ?? (await db.category.findUniqueOrThrow({ where: { name: categoryName! } })).id;
        return { categoryId, ...(merchant && { merchantId: merchant.id }) };
      };
      const date = '2026-12-31';

      expect(await recommend(card, 60_000, date, await at('Zomato'))).toMatchObject({ pointsEarned: 3, discountPaise: 12_000, estimatedValuePaise: 12_060 });
      expect(await recommend(card, 49_800, date, await at('Zomato'))).toMatchObject({ pointsEarned: 2, discountPaise: 0 });
      expect(await recommend(card, 300_000, date, await at('Blinkit'))).toMatchObject({ discountPaise: 25_000 });

      const dining = await at(null, 'Dining');
      expect((await recommend(card, 199_900, date, dining)).pointsEarned).toBe(9);
      expect(await points(card, 199_900, date, dining)).toBe(9);
      expect(await points(card, 19_900, date, dining)).toBe(0);
      for (const excluded of ['Fuel', 'Insurance', 'Utilities', 'Education']) {
        expect(await points(card, 100_000, date, await at(null, excluded))).toBeNull();
      }
    });
  });
});
