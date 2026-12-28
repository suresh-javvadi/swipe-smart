import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from '../transactions/transactions.service';
import { CurrentUserService } from '../users/current-user.service';
import { RefundsService } from './refunds.service';

const USER_ID = 'user-1';
const PURCHASE_ID = 'purchase-1';
const TRANSACTION_ID = 'txn-1';

function purchase(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: PURCHASE_ID,
    transactions: [
      {
        id: TRANSACTION_ID,
        purchaseId: PURCHASE_ID,
        amountPaise: 10_000,
        refunds: [] as { amountPaise: number }[],
        rewardAccrual: null as { id: string; pointsEarned: number | null; cashbackPaise: number | null } | null,
      },
    ],
    offerRedemption: null as { id: string; reversedAt: Date | null } | null,
    ...overrides,
  };
}

describe('RefundsService', () => {
  let service: RefundsService;
  let prisma: any;
  let transactions: { [K in keyof TransactionsService]?: jest.Mock };

  beforeEach(async () => {
    prisma = {
      transaction: { findFirst: jest.fn() },
      purchase: { findUnique: jest.fn() },
      refund: { create: jest.fn(), findMany: jest.fn() },
      rewardAccrual: { update: jest.fn() },
      offerRedemption: { update: jest.fn() },
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn(),
      $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
    };

    transactions = {
      lockPurchase: jest.fn().mockResolvedValue(undefined),
      lockTransaction: jest.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        RefundsService,
        { provide: PrismaService, useValue: prisma },
        { provide: TransactionsService, useValue: transactions },
        { provide: CurrentUserService, useValue: { getCurrentUserId: jest.fn().mockResolvedValue(USER_ID) } },
      ],
    }).compile();

    service = moduleRef.get(RefundsService);
  });

  describe('create -- ownership and not-found', () => {
    it('throws NotFoundException when the transaction does not belong to the current user (or does not exist)', async () => {
      prisma.transaction.findFirst.mockResolvedValue(null);
      await expect(service.create({ transactionId: TRANSACTION_ID, amountPaise: 1000, date: '2026-06-15' })).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.refund.create).not.toHaveBeenCalled();
    });

    it('throws NotFoundException if the purchase was deleted between the initial read and the lock', async () => {
      prisma.transaction.findFirst.mockResolvedValue({ purchaseId: PURCHASE_ID });
      prisma.purchase.findUnique.mockResolvedValue(null);
      await expect(service.create({ transactionId: TRANSACTION_ID, amountPaise: 1000, date: '2026-06-15' })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('create -- over-refund rejection', () => {
    it('rejects a refund that would exceed the leg\'s original amount', async () => {
      prisma.transaction.findFirst.mockResolvedValue({ purchaseId: PURCHASE_ID });
      prisma.purchase.findUnique.mockResolvedValue(purchase());
      await expect(
        service.create({ transactionId: TRANSACTION_ID, amountPaise: 10_001, date: '2026-06-15' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.refund.create).not.toHaveBeenCalled();
    });

    it('rejects a second partial refund whose cumulative total would exceed the leg\'s amount', async () => {
      prisma.transaction.findFirst.mockResolvedValue({ purchaseId: PURCHASE_ID });
      prisma.purchase.findUnique.mockResolvedValue(
        purchase({
          transactions: [
            { id: TRANSACTION_ID, purchaseId: PURCHASE_ID, amountPaise: 10_000, refunds: [{ amountPaise: 6_000 }], rewardAccrual: null },
          ],
        }),
      );
      await expect(
        service.create({ transactionId: TRANSACTION_ID, amountPaise: 5_000, date: '2026-06-15' }), // 6000 + 5000 = 11000 > 10000
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.refund.create).not.toHaveBeenCalled();
    });
  });

  describe('create -- partial refund', () => {
    it('creates the refund and estimates a proportional reward reversal, never rewriting the original accrual', async () => {
      prisma.transaction.findFirst.mockResolvedValue({ purchaseId: PURCHASE_ID });
      prisma.purchase.findUnique.mockResolvedValue(
        purchase({
          transactions: [
            {
              id: TRANSACTION_ID,
              purchaseId: PURCHASE_ID,
              amountPaise: 10_000,
              refunds: [],
              rewardAccrual: { id: 'accrual-1', pointsEarned: 100, cashbackPaise: null },
            },
          ],
        }),
      );
      prisma.refund.create.mockResolvedValue({ id: 'refund-1', amountPaise: 4_000 });

      const result = await service.create({ transactionId: TRANSACTION_ID, amountPaise: 4_000, date: '2026-06-15' });

      expect(prisma.refund.create).toHaveBeenCalledWith({
        data: { transactionId: TRANSACTION_ID, amountPaise: 4_000, date: new Date('2026-06-15') },
      });
      // 40% refunded -> floor(100 * 4000 / 10000) = 40 points reversed, estimate only.
      expect(prisma.rewardAccrual.update).toHaveBeenCalledWith({
        where: { id: 'accrual-1' },
        data: { reversedPointsEarned: 40, reversedCashbackPaise: 0 },
      });
      expect(result.fullyRefunded).toBe(false);
      expect(result.reward?.estimatedReversedPointsEarned).toBe(40);
      expect(result.reward?.note).toContain('not confirmed by the bank');
      expect(prisma.offerRedemption.update).not.toHaveBeenCalled();
    });

    it('never touches the original pointsEarned/cashbackPaise fields', async () => {
      prisma.transaction.findFirst.mockResolvedValue({ purchaseId: PURCHASE_ID });
      prisma.purchase.findUnique.mockResolvedValue(
        purchase({
          transactions: [
            {
              id: TRANSACTION_ID,
              purchaseId: PURCHASE_ID,
              amountPaise: 10_000,
              refunds: [],
              rewardAccrual: { id: 'accrual-1', pointsEarned: 100, cashbackPaise: null },
            },
          ],
        }),
      );
      prisma.refund.create.mockResolvedValue({ id: 'refund-1', amountPaise: 4_000 });

      await service.create({ transactionId: TRANSACTION_ID, amountPaise: 4_000, date: '2026-06-15' });

      const updateCall = prisma.rewardAccrual.update.mock.calls[0][0];
      expect(updateCall.data).not.toHaveProperty('pointsEarned');
      expect(updateCall.data).not.toHaveProperty('cashbackPaise');
    });

    it('does not create a RewardAccrual update when the leg never earned anything (no catalogue link)', async () => {
      prisma.transaction.findFirst.mockResolvedValue({ purchaseId: PURCHASE_ID });
      prisma.purchase.findUnique.mockResolvedValue(purchase());
      prisma.refund.create.mockResolvedValue({ id: 'refund-1', amountPaise: 4_000 });

      const result = await service.create({ transactionId: TRANSACTION_ID, amountPaise: 4_000, date: '2026-06-15' });

      expect(prisma.rewardAccrual.update).not.toHaveBeenCalled();
      expect(result.reward).toBeNull();
    });
  });

  describe('create -- cashback reversal', () => {
    it('estimates a proportional cashback reversal (never points) for a CASHBACK accrual', async () => {
      prisma.transaction.findFirst.mockResolvedValue({ purchaseId: PURCHASE_ID });
      prisma.purchase.findUnique.mockResolvedValue(
        purchase({
          transactions: [
            {
              id: TRANSACTION_ID,
              purchaseId: PURCHASE_ID,
              amountPaise: 10_000,
              refunds: [],
              rewardAccrual: { id: 'accrual-1', pointsEarned: null, cashbackPaise: 500 },
            },
          ],
        }),
      );
      prisma.refund.create.mockResolvedValue({ id: 'refund-1', amountPaise: 10_000 }); // full refund

      const result = await service.create({ transactionId: TRANSACTION_ID, amountPaise: 10_000, date: '2026-06-15' });

      expect(prisma.rewardAccrual.update).toHaveBeenCalledWith({
        where: { id: 'accrual-1' },
        data: { reversedPointsEarned: 0, reversedCashbackPaise: 500 },
      });
      expect(result.fullyRefunded).toBe(true);
    });
  });

  describe('create -- offer-redemption reversal', () => {
    it('reverses the OfferRedemption only when every leg of the purchase is fully refunded', async () => {
      prisma.transaction.findFirst.mockResolvedValue({ purchaseId: PURCHASE_ID });
      prisma.purchase.findUnique.mockResolvedValue(
        purchase({
          transactions: [
            { id: TRANSACTION_ID, purchaseId: PURCHASE_ID, amountPaise: 10_000, refunds: [], rewardAccrual: null },
            { id: 'txn-2', purchaseId: PURCHASE_ID, amountPaise: 5_000, refunds: [{ amountPaise: 5_000 }], rewardAccrual: null }, // already fully refunded
          ],
          offerRedemption: { id: 'redemption-1', reversedAt: null },
        }),
      );
      prisma.refund.create.mockResolvedValue({ id: 'refund-1', amountPaise: 10_000 });

      const result = await service.create({ transactionId: TRANSACTION_ID, amountPaise: 10_000, date: '2026-06-15' }); // fully refunds the last leg too

      expect(prisma.offerRedemption.update).toHaveBeenCalledWith({ where: { id: 'redemption-1' }, data: { reversedAt: expect.any(Date) } });
      expect(result.offerRedemptionReversed).toBe(true);
    });

    it('does NOT reverse the OfferRedemption on a partial refund, even if minSpend would no longer be met', async () => {
      prisma.transaction.findFirst.mockResolvedValue({ purchaseId: PURCHASE_ID });
      prisma.purchase.findUnique.mockResolvedValue(
        purchase({ offerRedemption: { id: 'redemption-1', reversedAt: null } }),
      );
      prisma.refund.create.mockResolvedValue({ id: 'refund-1', amountPaise: 4_000 }); // only a partial refund of the one leg

      const result = await service.create({ transactionId: TRANSACTION_ID, amountPaise: 4_000, date: '2026-06-15' });

      expect(prisma.offerRedemption.update).not.toHaveBeenCalled();
      expect(result.offerRedemptionReversed).toBe(false);
    });

    it('does not try to reverse an already-reversed OfferRedemption again', async () => {
      prisma.transaction.findFirst.mockResolvedValue({ purchaseId: PURCHASE_ID });
      prisma.purchase.findUnique.mockResolvedValue(
        purchase({ offerRedemption: { id: 'redemption-1', reversedAt: new Date('2026-05-01') } }),
      );
      prisma.refund.create.mockResolvedValue({ id: 'refund-1', amountPaise: 10_000 });

      await service.create({ transactionId: TRANSACTION_ID, amountPaise: 10_000, date: '2026-06-15' });

      expect(prisma.offerRedemption.update).not.toHaveBeenCalled();
    });
  });

  describe('create -- locking order', () => {
    it('locks the purchase, then the transaction leg, before validating or writing anything', async () => {
      prisma.transaction.findFirst.mockResolvedValue({ purchaseId: PURCHASE_ID });
      prisma.purchase.findUnique.mockResolvedValue(purchase());
      prisma.refund.create.mockResolvedValue({ id: 'refund-1', amountPaise: 1_000 });

      const callOrder: string[] = [];
      (transactions.lockPurchase as jest.Mock).mockImplementation(async () => callOrder.push('lockPurchase'));
      (transactions.lockTransaction as jest.Mock).mockImplementation(async () => callOrder.push('lockTransaction'));
      prisma.purchase.findUnique.mockImplementation(async () => {
        callOrder.push('purchase.findUnique');
        return purchase();
      });

      await service.create({ transactionId: TRANSACTION_ID, amountPaise: 1_000, date: '2026-06-15' });

      expect(callOrder).toEqual(['lockPurchase', 'lockTransaction', 'purchase.findUnique']);
    });
  });

  describe('findAll -- ownership and filtering', () => {
    it('scopes to the current user\'s own cards', async () => {
      prisma.refund.findMany.mockResolvedValue([]);
      await service.findAll();
      expect(prisma.refund.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { transaction: { card: { userId: USER_ID } } } }),
      );
    });

    it('filters to one transaction when given', async () => {
      prisma.refund.findMany.mockResolvedValue([]);
      await service.findAll(TRANSACTION_ID);
      expect(prisma.refund.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { transaction: { card: { userId: USER_ID }, id: TRANSACTION_ID } } }),
      );
    });
  });
});
