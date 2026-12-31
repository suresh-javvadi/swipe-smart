import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from './transactions.service';

const CARD_ID = 'card-1';

function card(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: CARD_ID,
    userId: 'user-1',
    productId: null as string | null,
    name: 'My Card',
    bank: 'SBI',
    bankKey: 'sbi',
    network: null,
    creditLimitPaise: 100_000_00 as number | null,
    openingOutstandingPaise: 0,
    openingDate: new Date('2026-01-01T00:00:00.000Z'),
    billingDay: 5,
    dueDay: 20,
    sharedLimitId: null as string | null,
    archivedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('TransactionsService', () => {
  let service: TransactionsService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      transaction: { findMany: jest.fn().mockResolvedValue([]) },
      cardPayment: { findMany: jest.fn().mockResolvedValue([]) },
      refund: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      rewardRule: { findMany: jest.fn().mockResolvedValue([]) },
      capGroup: { findMany: jest.fn().mockResolvedValue([]) },
      offer: { findMany: jest.fn().mockResolvedValue([]) },
      rewardAccrual: { findMany: jest.fn().mockResolvedValue([]) },
      offerRedemption: { findMany: jest.fn().mockResolvedValue([]) },
      pointValue: { findFirst: jest.fn().mockResolvedValue(null) },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [TransactionsService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = moduleRef.get(TransactionsService);
  });

  describe('shared credit limit', () => {
    const shared = (overrides = {}) => card({ sharedLimitId: 'shared-1', creditLimitPaise: null, ...overrides }) as any;

    beforeEach(() => {
      prisma.sharedLimit = {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'shared-1',
          limitPaise: 50_000_00,
          cards: [shared({ id: 'card-2', name: 'Other', bank: 'HDFC', openingOutstandingPaise: 10_000_00 })],
        }),
      };
      prisma.transaction.findMany.mockImplementation(({ where }: any) =>
        Promise.resolve(
          where.cardId === CARD_ID ? [{ amountPaise: 5_000_00, purchase: { date: new Date('2026-02-01T00:00:00.000Z') } }] : [],
        ),
      );
    });

    it('subtracts the outstanding of every card sharing the limit', async () => {
      await expect(service.computeAvailableCredit(shared())).resolves.toBe(35_000_00);
    });

    it('reports own outstanding but shared limit, availability and utilisation', async () => {
      await expect(service.computeCardFinancials(shared(), 30)).resolves.toEqual({
        creditLimitPaise: 50_000_00,
        outstandingPaise: 5_000_00,
        availableCreditPaise: 35_000_00,
        utilisationPercent: 30,
        isOverWarning: true,
        sharedLimit: { otherCards: [{ id: 'card-2', name: 'Other', bank: 'HDFC' }], totalOutstandingPaise: 15_000_00 },
      });
    });

    it('feeds the shared availability into recommendations', async () => {
      const input = await service.buildCardEvaluationInput(shared(), '2026-06-15');
      expect(input.availableCreditPaise).toBe(35_000_00);
    });
  });

  describe('lockCards / lockOffer / lockPurchase', () => {
    it('lockCards dedupes and sorts ids, locking only the user\'s own cards and then any limit they share', async () => {
      const tx: any = { $queryRaw: jest.fn().mockResolvedValue([]) };

      await service.lockCards(tx, ['card-2', 'card-1', 'card-2'], 'user-1');

      expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
      const tables = ['FROM "Card"', 'FROM "SharedLimit"'];
      tx.$queryRaw.mock.calls.forEach(([strings, ...values]: [string[], ...unknown[]], i: number) => {
        expect(strings.join('?')).toContain(`SELECT id ${tables[i]}`);
        expect(strings.join('?')).toContain('FOR UPDATE');
        expect(values).toEqual([['card-1', 'card-2'], 'user-1']);
      });
    });

    it('lockCards makes no query at all for an empty list', async () => {
      const tx: any = { $queryRaw: jest.fn() };

      await service.lockCards(tx, [], 'user-1');

      expect(tx.$queryRaw).not.toHaveBeenCalled();
    });

    it('lockOffer locks the offer only if one of the user\'s cards can use it', async () => {
      const tx: any = { $queryRaw: jest.fn().mockResolvedValue([]) };

      await service.lockOffer(tx, 'offer-1', 'user-1');

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      const [strings, ...values] = tx.$queryRaw.mock.calls[0];
      expect(strings.join('?')).toContain('FOR UPDATE');
      expect(values).toEqual(['offer-1', 'user-1']);
    });

    it('lockPurchase locks the purchase only if it is the user\'s', async () => {
      const tx: any = { $queryRaw: jest.fn().mockResolvedValue([]) };

      await service.lockPurchase(tx, 'purchase-1', 'user-1');

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      const [strings, ...values] = tx.$queryRaw.mock.calls[0];
      expect(strings.join('?')).toContain('FOR UPDATE');
      expect(values).toEqual(['purchase-1', 'user-1']);
    });

    it('lockTransaction locks the given transaction id', async () => {
      const tx: any = { $queryRaw: jest.fn().mockResolvedValue([]) };

      await service.lockTransaction(tx, 'txn-1');

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      const [strings, ...values] = tx.$queryRaw.mock.calls[0];
      expect(strings.join('?')).toContain('FOR UPDATE');
      expect(values).toEqual(['txn-1']);
    });
  });

  describe('getCardActivity -- date handling', () => {
    it('converts every Prisma Date to an IsoDate string, keyed by Purchase.date for transactions', async () => {
      prisma.transaction.findMany.mockResolvedValue([
        { amountPaise: 5000, purchase: { date: new Date('2026-03-10T00:00:00.000Z') } },
      ]);
      prisma.cardPayment.findMany.mockResolvedValue([{ amountPaise: 2000, date: new Date('2026-03-01T00:00:00.000Z') }]);
      prisma.refund.findMany.mockResolvedValue([
        {
          amountPaise: 500,
          date: new Date('2026-03-05T00:00:00.000Z'),
          transaction: { purchase: { date: new Date('2026-03-02T00:00:00.000Z') } },
        },
      ]);

      const activity = await service.getCardActivity(CARD_ID);

      expect(activity.transactions).toEqual([{ cardId: CARD_ID, amountPaise: 5000, purchaseDate: '2026-03-10' }]);
      expect(activity.payments).toEqual([{ cardId: CARD_ID, amountPaise: 2000, date: '2026-03-01' }]);
      expect(activity.refunds).toEqual([{ cardId: CARD_ID, amountPaise: 500, date: '2026-03-05', purchaseDate: '2026-03-02' }]);
    });

    it('excludes the given purchase\'s own legs from both the transaction and refund queries when editing', async () => {
      await service.getCardActivity(CARD_ID, { excludePurchaseId: 'purchase-9' });

      expect(prisma.transaction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { cardId: CARD_ID, purchaseId: { not: 'purchase-9' } } }),
      );
      expect(prisma.refund.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { transaction: { cardId: CARD_ID, purchaseId: { not: 'purchase-9' } } } }),
      );
    });

    it('does not filter by purchase when no exclusion is given', async () => {
      await service.getCardActivity(CARD_ID);
      expect(prisma.transaction.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { cardId: CARD_ID } }));
    });
  });

  describe('computeAvailableCredit', () => {
    it('subtracts real outstanding (txns - payments - refunds) from the credit limit', async () => {
      prisma.transaction.findMany.mockResolvedValue([{ amountPaise: 30000, purchase: { date: new Date('2026-02-01T00:00:00.000Z') } }]);
      prisma.cardPayment.findMany.mockResolvedValue([{ amountPaise: 10000, date: new Date('2026-02-05T00:00:00.000Z') }]);

      const available = await service.computeAvailableCredit(card());
      // outstanding = 0 (opening) + 30000 (txn) - 10000 (payment) = 20000; available = 10,000,000 - 20,000
      expect(available).toBe(100_000_00 - 20000);
    });
  });

  describe('computeCardFinancials', () => {
    it('reports utilisation as a percentage and flags over-warning', async () => {
      prisma.transaction.findMany.mockResolvedValue([{ amountPaise: 40_000_00, purchase: { date: new Date('2026-02-01T00:00:00.000Z') } }]);

      const financials = await service.computeCardFinancials(card(), 30);

      expect(financials.outstandingPaise).toBe(40_000_00);
      expect(financials.availableCreditPaise).toBe(60_000_00);
      expect(financials.utilisationPercent).toBe(40);
      expect(financials.isOverWarning).toBe(true); // 40% >= 30% warn threshold
    });
  });

  describe('buildCardEvaluationInput -- no catalogue link', () => {
    it('returns empty rules/capGroups/offers and makes no catalogue queries for a card with no productId', async () => {
      const result = await service.buildCardEvaluationInput(card({ productId: null }), '2026-06-15');

      expect(result).toMatchObject({ rules: [], capGroups: [], accruals: [], offers: [], redemptions: [] });
      expect(prisma.rewardRule.findMany).not.toHaveBeenCalled();
      expect(prisma.capGroup.findMany).not.toHaveBeenCalled();
      expect(prisma.offer.findMany).not.toHaveBeenCalled();
    });
  });

  describe('buildCardEvaluationInput -- with a catalogue link', () => {
    it('loads and converts rules/capGroups/offers for the card\'s product, with every date as an IsoDate string', async () => {
      prisma.rewardRule.findMany.mockResolvedValue([
        {
          id: 'rule-1', productId: 'sbi', kind: 'EARN', rewardType: 'POINTS', priority: 0,
          merchantId: null, categoryId: null, channel: null, points: 10, cashbackBps: 0,
          perAmountPaise: 10000, capGroupId: null, afterCapPoints: 1,
          validFrom: new Date('2026-01-01T00:00:00.000Z'), validTo: null,
        },
      ]);
      prisma.capGroup.findMany.mockResolvedValue([{ id: 'cap-1', productId: 'sbi', limit: 5000, period: 'CALENDAR_MONTH', limitChanges: [{ limit: 10000 }] }]);
      prisma.offer.findMany.mockResolvedValue([]);

      const result = await service.buildCardEvaluationInput(card({ productId: 'sbi' }), '2026-06-15');

      expect(result.rules).toEqual([
        expect.objectContaining({ id: 'rule-1', validFrom: '2026-01-01', validTo: null }),
      ]);
      expect(result.capGroups).toEqual([{ id: 'cap-1', productId: 'sbi', limit: 10000, period: 'CALENDAR_MONTH' }]);
    });

    it('skips the RewardAccrual query entirely when the product has no rules (nothing to look up)', async () => {
      prisma.rewardRule.findMany.mockResolvedValue([]);
      await service.buildCardEvaluationInput(card({ productId: 'sbi' }), '2026-06-15');
      expect(prisma.rewardAccrual.findMany).not.toHaveBeenCalled();
    });

    it('skips the OfferRedemption query entirely when the product has no offers', async () => {
      prisma.offer.findMany.mockResolvedValue([]);
      await service.buildCardEvaluationInput(card({ productId: 'sbi' }), '2026-06-15');
      expect(prisma.offerRedemption.findMany).not.toHaveBeenCalled();
    });

    it('passes excludePurchaseId through to the accrual and redemption queries', async () => {
      prisma.rewardRule.findMany.mockResolvedValue([
        { id: 'rule-1', productId: 'sbi', kind: 'EARN', rewardType: 'POINTS', priority: 0, merchantId: null, categoryId: null, channel: null, points: 10, cashbackBps: 0, perAmountPaise: 10000, capGroupId: null, afterCapPoints: 1, validFrom: new Date('2026-01-01T00:00:00.000Z'), validTo: null },
      ]);
      prisma.offer.findMany.mockResolvedValue([
        { id: 'offer-1', productId: 'sbi', merchantId: 'm1', title: 'x', discountType: 'FLAT', discountValue: 100, maxDiscountPaise: null, minSpendPaise: 0, usesPerMonth: null, requiredPastSpendPaise: null, requiredPastMonths: null, validFrom: new Date('2026-01-01T00:00:00.000Z'), validTo: null },
      ]);

      await service.buildCardEvaluationInput(card({ productId: 'sbi' }), '2026-06-15', { excludePurchaseId: 'purchase-9' });

      expect(prisma.rewardAccrual.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { ruleId: { in: ['rule-1'] }, transaction: { cardId: CARD_ID, purchaseId: { not: 'purchase-9' } } },
        }),
      );
      expect(prisma.offerRedemption.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            offerId: { in: ['offer-1'] },
            purchase: { transactions: { some: { card: { userId: card().userId } } } },
            purchaseId: { not: 'purchase-9' },
          },
        }),
      );
    });

    it('computes pastSpendByOfferId only for offers that require it, summing this card\'s spend in the requiredPastMonths window', async () => {
      prisma.offer.findMany.mockResolvedValue([
        {
          id: 'offer-needs-spend', productId: 'sbi', merchantId: 'm1', title: 'needs spend',
          discountType: 'FLAT', discountValue: 100, maxDiscountPaise: null, minSpendPaise: 0, usesPerMonth: null,
          requiredPastSpendPaise: 25000_00, requiredPastMonths: 3,
          validFrom: new Date('2026-01-01T00:00:00.000Z'), validTo: null,
        },
        {
          id: 'offer-no-requirement', productId: 'sbi', merchantId: 'm1', title: 'no requirement',
          discountType: 'FLAT', discountValue: 100, maxDiscountPaise: null, minSpendPaise: 0, usesPerMonth: null,
          requiredPastSpendPaise: null, requiredPastMonths: null,
          validFrom: new Date('2026-01-01T00:00:00.000Z'), validTo: null,
        },
      ]);
      // Spend inside the 3-month window before 2026-06-15 (i.e. >= 2026-03-15, < 2026-06-15).
      // (purchase.date is only read by getCardActivity's own outstanding-calc query, which
      // shares this same mocked method; computePastSpend's real query selects amountPaise only.)
      prisma.transaction.findMany.mockResolvedValue([{ amountPaise: 30000_00, purchase: { date: new Date('2026-04-01T00:00:00.000Z') } }]);

      const result = await service.buildCardEvaluationInput(card({ productId: 'sbi' }), '2026-06-15');

      expect(result.pastSpendByOfferId).toEqual({ 'offer-needs-spend': 30000_00 });
      expect(prisma.transaction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            cardId: CARD_ID,
            purchase: { date: { gte: new Date('2026-03-15T00:00:00.000Z'), lt: new Date('2026-06-15T00:00:00.000Z') } },
          }),
        }),
      );
    });
  });

  describe('latestPointValuePaise', () => {
    it('returns 0 when no PointValue row exists yet for the product', async () => {
      await expect(service.latestPointValuePaise('sbi', '2026-06-15')).resolves.toBe(0);
    });

    it('returns the most recent paisePerPoint as of the given date', async () => {
      prisma.pointValue.findFirst.mockResolvedValue({ paisePerPoint: 25 });
      await expect(service.latestPointValuePaise('sbi', '2026-06-15')).resolves.toBe(25);
      expect(prisma.pointValue.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { productId: 'sbi', validFrom: { lte: new Date('2026-06-15') } }, orderBy: { validFrom: 'desc' } }),
      );
    });
  });

  describe('purchaseHasRefunds', () => {
    it('is false when no refund is recorded against any leg of the purchase', async () => {
      await expect(service.purchaseHasRefunds('purchase-1')).resolves.toBe(false);
    });

    it('is true when at least one leg has a refund', async () => {
      prisma.refund.count.mockResolvedValue(1);
      await expect(service.purchaseHasRefunds('purchase-1')).resolves.toBe(true);
      expect(prisma.refund.count).toHaveBeenCalledWith({ where: { transaction: { purchaseId: 'purchase-1' } } });
    });
  });
});
