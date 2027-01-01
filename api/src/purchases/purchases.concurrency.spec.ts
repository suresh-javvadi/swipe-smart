import { randomUUID } from 'crypto';
import { BadRequestException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from '../transactions/transactions.service';
import type { CurrentUserService } from '../users/current-user.service';
import { PurchasesService } from './purchases.service';

/**
 * Real-PostgreSQL concurrency verification -- see CLAUDE.md's concurrency
 * note. These specs do NOT run as part of `npm test` (excluded by
 * jest.config.cjs's testPathIgnorePatterns); run them with
 * `npm run test:concurrency` after setting CONCURRENCY_TEST_DATABASE_URL
 * (default below points at the throwaway `swipesmart_concurrency_test`
 * database created alongside the real `swipesmart` one -- never run this
 * against a real/production database).
 *
 * Each test opens two independent PrismaClient connections (simulating two
 * separate Node processes / requests, exactly as CLAUDE.md's concurrency
 * note requires -- "do not assume a single Node.js process prevents
 * concurrent requests") and fires two genuinely competing
 * PurchasesService.create() calls via Promise.allSettled, then asserts
 * directly against the database: exactly one succeeded, the row counts
 * match only the successful request, and no over-limit/over-redemption
 * ever got written.
 */
const TEST_DATABASE_URL =
  process.env.CONCURRENCY_TEST_DATABASE_URL ?? 'postgresql://postgres:localdev@127.0.0.1:5433/swipesmart_concurrency_test';

function makeClient(): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL }) });
}

function buildPurchasesService(client: PrismaClient, userId: string): PurchasesService {
  const prisma = client as unknown as PrismaService;
  const transactions = new TransactionsService(prisma);
  const currentUser = { getCurrentUserId: async () => userId } as unknown as CurrentUserService;
  return new PurchasesService(prisma, currentUser, transactions);
}

describe('PurchasesService -- concurrency (real PostgreSQL, throwaway database)', () => {
  let admin: PrismaClient;
  let clientA: PrismaClient;
  let clientB: PrismaClient;

  beforeAll(async () => {
    admin = makeClient();
    clientA = makeClient();
    clientB = makeClient();
    await Promise.all([admin.$connect(), clientA.$connect(), clientB.$connect()]);
  });

  afterAll(async () => {
    await Promise.all([admin.$disconnect(), clientA.$disconnect(), clientB.$disconnect()]);
  });

  it('two concurrent purchases racing for the same card never together overspend its available credit, and the loser leaves no partial row', async () => {
    const userId = (await admin.user.create({ data: { email: `concurrency-${randomUUID()}@test.local` } })).id;
    const categoryId = (await admin.category.create({ data: { name: `Concurrency Category ${randomUUID()}` } })).id;
    const card = await admin.card.create({
      data: {
        userId,
        name: 'Concurrency Card',
        bank: 'Test Bank',
        billingDay: 5,
        dueDay: 20,
        creditLimitPaise: 100_000, // Rs 1,000
        openingOutstandingPaise: 0,
        openingDate: new Date('2026-01-01T00:00:00.000Z'),
      },
    });

    const serviceA = buildPurchasesService(clientA, userId);
    const serviceB = buildPurchasesService(clientB, userId);

    const dto = (amountPaise: number) => ({
      merchantId: undefined,
      categoryId,
      channel: 'ONLINE' as const,
      date: '2026-06-15',
      totalAmountPaise: amountPaise,
      note: undefined,
      legs: [{ cardId: card.id, amountPaise }],
      offerId: undefined,
    });

    // Each leg (70,000 paise) fits alone within the 100,000 paise limit,
    // but the two together (140,000) do not -- exactly the overspend a
    // stale, unlocked "available credit" read would allow.
    const [resultA, resultB] = await Promise.allSettled([serviceA.create(dto(70_000)), serviceB.create(dto(70_000))]);

    const outcomes = [resultA, resultB];
    const fulfilled = outcomes.filter((r) => r.status === 'fulfilled');
    const rejected = outcomes.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(BadRequestException);

    const transactionRows = await admin.transaction.findMany({ where: { cardId: card.id } });
    const purchaseRows = await admin.purchase.findMany({ where: { transactions: { some: { cardId: card.id } } } });
    expect(purchaseRows).toHaveLength(1); // the loser left no partial Purchase row
    expect(transactionRows).toHaveLength(1); // nor any partial Transaction row
    expect(transactionRows[0].amountPaise).toBe(70_000);

    const totalCharged = transactionRows.reduce((sum, t) => sum + t.amountPaise, 0);
    expect(totalCharged).toBeLessThanOrEqual(100_000); // the invariant that matters: never over the limit

    await admin.transaction.deleteMany({ where: { cardId: card.id } });
    await admin.purchase.deleteMany({ where: { id: { in: purchaseRows.map((p) => p.id) } } });
    await admin.card.delete({ where: { id: card.id } });
    await admin.category.delete({ where: { id: categoryId } });
    await admin.user.delete({ where: { id: userId } });
  });

  it('concurrent purchases on two different cards never together overspend the limit they share', async () => {
    const userId = (await admin.user.create({ data: { email: `concurrency-${randomUUID()}@test.local` } })).id;
    const categoryId = (await admin.category.create({ data: { name: `Concurrency Category ${randomUUID()}` } })).id;
    const sharedLimit = await admin.sharedLimit.create({ data: { userId, bankKey: 'unlisted:test', limitPaise: 100_000 } });
    const makeCard = (name: string) =>
      admin.card.create({
        data: {
          userId,
          name,
          bank: 'Test Bank',
          billingDay: 5,
          dueDay: 20,
          openingDate: new Date('2026-01-01T00:00:00.000Z'),
          sharedLimitId: sharedLimit.id,
        },
      });
    const cardIds = [(await makeCard('Shared A')).id, (await makeCard('Shared B')).id];
    const dto = (legs: { cardId: string; amountPaise: number }[]) => ({
      categoryId,
      channel: 'ONLINE' as const,
      date: '2026-06-15',
      totalAmountPaise: legs.reduce((sum, l) => sum + l.amountPaise, 0),
      legs,
    });
    const serviceA = buildPurchasesService(clientA, userId);
    const serviceB = buildPurchasesService(clientB, userId);

    try {
      // One split purchase whose legs only fit individually.
      await expect(serviceA.create(dto(cardIds.map((cardId) => ({ cardId, amountPaise: 70_000 }))))).rejects.toBeInstanceOf(
        BadRequestException,
      );

      const outcomes = await Promise.allSettled([
        serviceA.create(dto([{ cardId: cardIds[0], amountPaise: 70_000 }])),
        serviceB.create(dto([{ cardId: cardIds[1], amountPaise: 70_000 }])),
      ]);
      expect(outcomes.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected']);
      const loser = outcomes.find((o) => o.status === 'rejected') as PromiseRejectedResult;
      expect(loser.reason).toBeInstanceOf(BadRequestException);

      const rows = await admin.transaction.findMany({ where: { cardId: { in: cardIds } } });
      expect(rows.map((r) => r.amountPaise)).toEqual([70_000]);
    } finally {
      await admin.purchase.deleteMany({ where: { categoryId } });
      await admin.card.deleteMany({ where: { userId } });
      await admin.sharedLimit.deleteMany({ where: { userId } });
      await admin.category.delete({ where: { id: categoryId } });
      await admin.user.delete({ where: { id: userId } });
    }
  });

  it('two concurrent purchases racing to redeem the same once-a-month offer never both succeed, and the loser leaves no partial row', async () => {
    const userId = (await admin.user.create({ data: { email: `concurrency-${randomUUID()}@test.local` } })).id;
    const categoryId = (await admin.category.create({ data: { name: `Concurrency Category ${randomUUID()}` } })).id;
    const merchant = await admin.merchant.create({
      data: { name: `Concurrency Merchant ${randomUUID()}`, defaultCategoryId: categoryId },
    });
    const product = await admin.cardProduct.create({
      data: { bank: 'Test Bank', name: `Concurrency Product ${randomUUID()}` },
    });
    const offer = await admin.offer.create({
      data: {
        productId: product.id,
        merchantId: merchant.id,
        title: 'Rs 10 off, once a month',
        discountType: 'FLAT',
        discountValue: 1_000,
        minSpendPaise: 0,
        usesPerMonth: 1,
        validFrom: new Date('2026-01-01T00:00:00.000Z'),
      },
    });
    const card = await admin.card.create({
      data: {
        userId,
        productId: product.id,
        name: 'Concurrency Card',
        bank: 'Test Bank',
        billingDay: 5,
        dueDay: 20,
        creditLimitPaise: 10_000_000,
        openingOutstandingPaise: 0,
        openingDate: new Date('2026-01-01T00:00:00.000Z'),
      },
    });

    const serviceA = buildPurchasesService(clientA, userId);
    const serviceB = buildPurchasesService(clientB, userId);

    const dto = {
      merchantId: merchant.id,
      categoryId,
      channel: 'ONLINE' as const,
      date: '2026-06-15',
      totalAmountPaise: 4_000,
      note: undefined,
      legs: [{ cardId: card.id, amountPaise: 4_000 }],
      offerId: offer.id,
      orderValuePaise: 5_000,
    };

    const [resultA, resultB] = await Promise.allSettled([serviceA.create({ ...dto }), serviceB.create({ ...dto })]);

    const outcomes = [resultA, resultB];
    const fulfilled = outcomes.filter((r) => r.status === 'fulfilled');
    const rejected = outcomes.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(BadRequestException);
    expect((rejected[0] as PromiseRejectedResult).reason.message).toContain('monthly uses');

    const redemptionRows = await admin.offerRedemption.findMany({ where: { offerId: offer.id } });
    const purchaseRows = await admin.purchase.findMany({ where: { transactions: { some: { cardId: card.id } } } });
    expect(redemptionRows).toHaveLength(1); // never more than usesPerMonth
    expect(purchaseRows).toHaveLength(1); // the loser left no partial Purchase row

    await admin.offerRedemption.deleteMany({ where: { offerId: offer.id } });
    await admin.transaction.deleteMany({ where: { cardId: card.id } });
    await admin.purchase.deleteMany({ where: { id: { in: purchaseRows.map((p) => p.id) } } });
    await admin.card.delete({ where: { id: card.id } });
    await admin.offer.delete({ where: { id: offer.id } });
    await admin.cardProduct.delete({ where: { id: product.id } });
    await admin.merchant.delete({ where: { id: merchant.id } });
    await admin.category.delete({ where: { id: categoryId } });
    await admin.user.delete({ where: { id: userId } });
  });
});
