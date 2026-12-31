import { randomUUID } from 'crypto';
import { BadRequestException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from '../transactions/transactions.service';
import type { CurrentUserService } from '../users/current-user.service';
import { RefundsService } from './refunds.service';

/**
 * Real-PostgreSQL concurrency verification for Refunds -- see
 * CLAUDE.md's concurrency note and purchases.concurrency.spec.ts (the
 * first module to use this pattern). Excluded from `npm test` by
 * jest.config.cjs; run via `npm run test:concurrency`.
 */
const TEST_DATABASE_URL =
  process.env.CONCURRENCY_TEST_DATABASE_URL ?? 'postgresql://postgres:localdev@127.0.0.1:5433/swipesmart_concurrency_test';

function makeClient(): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL }) });
}

function buildRefundsService(client: PrismaClient, userId: string): RefundsService {
  const prisma = client as unknown as PrismaService;
  const transactions = new TransactionsService(prisma);
  const currentUser = { getCurrentUserId: async () => userId } as unknown as CurrentUserService;
  return new RefundsService(prisma, currentUser, transactions);
}

describe('RefundsService -- concurrency (real PostgreSQL, throwaway database)', () => {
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

  async function seedPurchaseWithOneLeg(legAmountPaise: number) {
    const userId = (await admin.user.create({ data: { email: `refund-concurrency-${randomUUID()}@test.local` } })).id;
    const categoryId = (await admin.category.create({ data: { name: `Refund Concurrency Category ${randomUUID()}` } })).id;
    const card = await admin.card.create({
      data: {
        userId,
        name: 'Refund Concurrency Card',
        bank: 'Test Bank',
        billingDay: 5,
        dueDay: 20,
        creditLimitPaise: 1_000_000,
        openingOutstandingPaise: 0,
        openingDate: new Date('2026-01-01T00:00:00.000Z'),
      },
    });
    const purchase = await admin.purchase.create({
      data: { categoryId, channel: 'ONLINE', date: new Date('2026-06-15T00:00:00.000Z'), totalAmountPaise: legAmountPaise, source: 'MANUAL' },
    });
    const transaction = await admin.transaction.create({
      data: { purchaseId: purchase.id, cardId: card.id, amountPaise: legAmountPaise },
    });
    return { userId, categoryId, card, purchase, transaction };
  }

  async function cleanup(ids: { userId: string; categoryId: string; cardId: string; purchaseId: string }) {
    await admin.refund.deleteMany({ where: { transaction: { purchaseId: ids.purchaseId } } });
    await admin.transaction.deleteMany({ where: { purchaseId: ids.purchaseId } });
    await admin.purchase.delete({ where: { id: ids.purchaseId } });
    await admin.card.delete({ where: { id: ids.cardId } });
    await admin.category.delete({ where: { id: ids.categoryId } });
    await admin.user.delete({ where: { id: ids.userId } });
  }

  it('two concurrent refunds racing against the same leg never together exceed its original amount, and the loser leaves no partial row', async () => {
    const { userId, categoryId, card, purchase, transaction } = await seedPurchaseWithOneLeg(10_000);
    const serviceA = buildRefundsService(clientA, userId);
    const serviceB = buildRefundsService(clientB, userId);

    // Each refund (6,000 paise) fits alone within the 10,000 paise leg,
    // but the two together (12,000) do not -- exactly the over-refund a
    // stale, unlocked "refunded so far" read would allow.
    const [resultA, resultB] = await Promise.allSettled([
      serviceA.create({ transactionId: transaction.id, amountPaise: 6_000, date: '2026-06-16' }),
      serviceB.create({ transactionId: transaction.id, amountPaise: 6_000, date: '2026-06-16' }),
    ]);

    const outcomes = [resultA, resultB];
    const fulfilled = outcomes.filter((r) => r.status === 'fulfilled');
    const rejected = outcomes.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(BadRequestException);

    const refundRows = await admin.refund.findMany({ where: { transactionId: transaction.id } });
    expect(refundRows).toHaveLength(1); // the loser left no partial Refund row
    expect(refundRows[0].amountPaise).toBe(6_000);
    const totalRefunded = refundRows.reduce((sum, r) => sum + r.amountPaise, 0);
    expect(totalRefunded).toBeLessThanOrEqual(10_000); // the invariant that matters: never over the original leg amount

    await cleanup({ userId, categoryId, cardId: card.id, purchaseId: purchase.id });
  });

  it('a refund and a concurrent delete of the same purchase never corrupt each other: whichever commits first wins cleanly', async () => {
    const { userId, categoryId, card, purchase, transaction } = await seedPurchaseWithOneLeg(10_000);
    const refundsService = buildRefundsService(clientA, userId);

    // Simulate PurchasesService.remove()'s own lock-purchase-first,
    // check-refunds, then-delete sequence directly against clientB,
    // racing it against a genuine refund create on clientA.
    const transactionsB = new TransactionsService(clientB as unknown as PrismaService);
    const deleteAttempt = async () =>
      clientB.$transaction(async (innerTx) => {
        await transactionsB.lockPurchase(innerTx, purchase.id, userId);
        const refundCount = await innerTx.refund.count({ where: { transaction: { purchaseId: purchase.id } } });
        if (refundCount > 0) throw new Error('CONFLICT: purchase already has a refund recorded');
        await innerTx.transaction.deleteMany({ where: { purchaseId: purchase.id } });
        await innerTx.purchase.delete({ where: { id: purchase.id } });
        return 'deleted';
      });

    const [refundResult, deleteResult] = await Promise.allSettled([
      refundsService.create({ transactionId: transaction.id, amountPaise: 1_000, date: '2026-06-16' }),
      deleteAttempt(),
    ]);

    // Exactly one of the two must have won; the database must end up
    // consistent with whichever one did -- never both "succeeding" in a
    // way that leaves an orphaned refund or a purchase missing its legs.
    const purchaseStillExists = await admin.purchase.findUnique({ where: { id: purchase.id } });
    const refundRows = await admin.refund.findMany({ where: { transaction: { purchaseId: purchase.id } } });

    if (refundResult.status === 'fulfilled') {
      // The refund won: the purchase must still exist, and the delete must have refused (seen the new refund).
      expect(purchaseStillExists).not.toBeNull();
      expect(deleteResult.status).toBe('rejected');
      expect(refundRows).toHaveLength(1);
    } else {
      // The delete won: the purchase (and its transaction) must be gone, and the refund must have found nothing to refund.
      expect(purchaseStillExists).toBeNull();
      expect(deleteResult.status).toBe('fulfilled');
      expect(refundRows).toHaveLength(0);
    }

    if (purchaseStillExists) {
      await cleanup({ userId, categoryId, cardId: card.id, purchaseId: purchase.id });
    } else {
      await admin.card.delete({ where: { id: card.id } });
      await admin.category.delete({ where: { id: categoryId } });
      await admin.user.delete({ where: { id: userId } });
    }
  });
});
