import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from '../transactions/transactions.service';
import { CurrentUserService } from '../users/current-user.service';
import { PurchasesService } from './purchases.service';
import type { CardEvaluationInput } from '@swipe-smart/rules-engine';

const USER_ID = 'user-1';

function card(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'card-1',
    userId: USER_ID,
    productId: null,
    name: 'My SimplyCLICK',
    bank: 'SBI',
    creditLimitPaise: 100_000_00,
    openingOutstandingPaise: 0,
    openingDate: new Date('2026-01-01T00:00:00.000Z'),
    billingDay: 5,
    dueDay: 20,
    archivedAt: null,
    ...overrides,
  };
}

function emptyEvalInput(cardId: string, availableCreditPaise = 100_000_00): CardEvaluationInput {
  return {
    card: { id: cardId, creditLimitPaise: 100_000_00, openingOutstandingPaise: 0, openingDate: '2026-01-01' },
    availableCreditPaise,
    rules: [],
    capGroups: [],
    accruals: [],
    offers: [],
    redemptions: [],
  };
}

function rewardRule(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'rule-1',
    productId: 'sbi',
    kind: 'EARN',
    rewardType: 'POINTS',
    priority: 0,
    merchantId: null,
    categoryId: null,
    channel: null,
    points: 10,
    cashbackBps: 0,
    perAmountPaise: 10000,
    capGroupId: null,
    afterCapPoints: 1,
    validFrom: '2026-01-01',
    validTo: null,
    ...overrides,
  };
}

function offer(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'offer-1',
    productId: 'axis',
    merchantId: 'swiggy',
    title: 'Rs 120 off',
    discountType: 'FLAT',
    discountValue: 12000,
    maxDiscountPaise: null,
    minSpendPaise: 50000,
    usesPerMonth: 2,
    requiredPastSpendPaise: null,
    requiredPastMonths: null,
    validFrom: '2026-01-01',
    validTo: null,
    ...overrides,
  };
}

const basePurchaseDto = {
  merchantId: undefined,
  categoryId: 'cat-food',
  channel: 'ONLINE' as const,
  date: '2026-06-15',
  totalAmountPaise: 60000,
  note: undefined,
  legs: [{ cardId: 'card-1', amountPaise: 60000 }],
  offerId: undefined,
};

describe('PurchasesService', () => {
  let service: PurchasesService;
  let prisma: any;
  let transactions: { [K in keyof TransactionsService]?: jest.Mock };

  beforeEach(async () => {
    prisma = {
      card: { findMany: jest.fn(), findFirst: jest.fn(), findUniqueOrThrow: jest.fn() },
      category: { findUnique: jest.fn().mockResolvedValue({ id: 'cat-food', name: 'Food Delivery' }) },
      merchant: { findUnique: jest.fn().mockResolvedValue({ id: 'swiggy', name: 'Swiggy' }), findMany: jest.fn().mockResolvedValue([]) },
      offer: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn() },
      purchase: { create: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn(), delete: jest.fn() },
      transaction: { create: jest.fn().mockResolvedValue({ id: 'txn-1' }), deleteMany: jest.fn() },
      rewardAccrual: { create: jest.fn() },
      offerRedemption: { create: jest.fn(), deleteMany: jest.fn() },
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn(),
      $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
    };

    transactions = {
      computeAvailableCredit: jest.fn().mockResolvedValue(100_000_00),
      buildCardEvaluationInput: jest.fn(),
      latestPointValuePaise: jest.fn().mockResolvedValue(0),
      purchaseHasRefunds: jest.fn().mockResolvedValue(false),
      lockCards: jest.fn().mockResolvedValue(undefined),
      lockCatalogue: jest.fn().mockResolvedValue(undefined),
      lockOffer: jest.fn().mockResolvedValue(undefined),
      lockPurchase: jest.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchasesService,
        { provide: PrismaService, useValue: prisma },
        { provide: TransactionsService, useValue: transactions },
        { provide: CurrentUserService, useValue: { getCurrentUserId: jest.fn().mockResolvedValue(USER_ID) } },
      ],
    }).compile();

    service = moduleRef.get(PurchasesService);
  });

  describe('create -- invalid allocations', () => {
    it('rejects when the sum of legs does not equal totalAmountPaise', async () => {
      await expect(
        service.create({ ...basePurchaseDto, legs: [{ cardId: 'card-1', amountPaise: 1000 }] }),
      ).rejects.toBeInstanceOf(BadRequestException);
      // A pure shape check -- fails before even opening a transaction.
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.purchase.create).not.toHaveBeenCalled();
    });

    it('rejects a card used twice in the same purchase', async () => {
      prisma.card.findMany.mockResolvedValue([card()]);
      await expect(
        service.create({
          ...basePurchaseDto,
          totalAmountPaise: 60000,
          legs: [
            { cardId: 'card-1', amountPaise: 30000 },
            { cardId: 'card-1', amountPaise: 30000 },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a card that does not belong to the current user (ownership)', async () => {
      prisma.card.findMany.mockResolvedValue([card({ userId: 'someone-else' })]);
      await expect(service.create(basePurchaseDto)).rejects.toBeInstanceOf(BadRequestException);
      // Ownership is checked inside the locked transaction (see CLAUDE.md's
      // concurrency note), so $transaction does run -- but it must leave no
      // Purchase behind.
      expect(prisma.purchase.create).not.toHaveBeenCalled();
    });

    it('rejects a card that does not exist at all', async () => {
      prisma.card.findMany.mockResolvedValue([]);
      await expect(service.create(basePurchaseDto)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects when a leg exceeds that card\'s available credit', async () => {
      prisma.card.findMany.mockResolvedValue([card()]);
      (transactions.computeAvailableCredit as jest.Mock).mockResolvedValue(10000); // less than the 60000 leg
      await expect(service.create(basePurchaseDto)).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.purchase.create).not.toHaveBeenCalled();
    });

    it('rejects an unknown category or merchant', async () => {
      prisma.category.findUnique.mockResolvedValue(null);
      await expect(service.create(basePurchaseDto)).rejects.toBeInstanceOf(BadRequestException);
    });

    // Audit finding H1: a purchase dated before Card.openingDate would
    // otherwise be silently excluded from outstanding while still earning
    // full rewards.
    it('rejects a purchase dated before the card\'s openingDate', async () => {
      prisma.card.findMany.mockResolvedValue([card({ openingDate: new Date('2026-07-01T00:00:00.000Z') })]);
      await expect(service.create({ ...basePurchaseDto, date: '2026-06-15' })).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.purchase.create).not.toHaveBeenCalled();
    });

    it('accepts a purchase dated exactly on the card\'s openingDate', async () => {
      prisma.card.findMany.mockResolvedValue([card({ openingDate: new Date('2026-06-15T00:00:00.000Z') })]);
      prisma.purchase.create.mockResolvedValue({ id: 'purchase-1' });
      prisma.purchase.findFirst.mockResolvedValue({
        id: 'purchase-1', merchantId: null, categoryId: 'cat-food', channel: 'ONLINE',
        date: new Date('2026-06-15T00:00:00.000Z'), totalAmountPaise: 60000, note: null,
        merchant: null, category: { name: 'Food Delivery' }, transactions: [], offerRedemption: null,
      });
      (transactions.buildCardEvaluationInput as jest.Mock).mockResolvedValue(emptyEvalInput('card-1'));

      await expect(service.create({ ...basePurchaseDto, date: '2026-06-15' })).resolves.toBeDefined();
      expect(prisma.purchase.create).toHaveBeenCalled();
    });

    it('accepts a purchase dated after the card\'s openingDate', async () => {
      prisma.card.findMany.mockResolvedValue([card({ openingDate: new Date('2026-01-01T00:00:00.000Z') })]);
      prisma.purchase.create.mockResolvedValue({ id: 'purchase-1' });
      prisma.purchase.findFirst.mockResolvedValue({
        id: 'purchase-1', merchantId: null, categoryId: 'cat-food', channel: 'ONLINE',
        date: new Date('2026-06-15T00:00:00.000Z'), totalAmountPaise: 60000, note: null,
        merchant: null, category: { name: 'Food Delivery' }, transactions: [], offerRedemption: null,
      });
      (transactions.buildCardEvaluationInput as jest.Mock).mockResolvedValue(emptyEvalInput('card-1'));

      await expect(service.create(basePurchaseDto)).resolves.toBeDefined();
      expect(prisma.purchase.create).toHaveBeenCalled();
    });

    it('rejects a split purchase if even one card has a later openingDate than the purchase date', async () => {
      prisma.card.findMany.mockResolvedValue([
        card({ id: 'card-1', openingDate: new Date('2026-01-01T00:00:00.000Z') }),
        card({ id: 'card-2', openingDate: new Date('2026-07-01T00:00:00.000Z') }), // opens after the purchase date
      ]);
      await expect(
        service.create({
          ...basePurchaseDto,
          date: '2026-06-15',
          totalAmountPaise: 60000,
          legs: [
            { cardId: 'card-1', amountPaise: 30000 },
            { cardId: 'card-2', amountPaise: 30000 },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.purchase.create).not.toHaveBeenCalled();
    });

    // Audit finding H2: an archived card must never accept a new purchase,
    // the same way recommend() already excludes it, even though it still
    // belongs to the current user.
    it('rejects a purchase against an archived card', async () => {
      prisma.card.findMany.mockResolvedValue([]); // archivedAt: null in the query excludes it -- same as "not found"
      await expect(service.create(basePurchaseDto)).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.purchase.create).not.toHaveBeenCalled();
    });

    it('queries cards with archivedAt: null, excluding archived cards from the lookup', async () => {
      prisma.card.findMany.mockResolvedValue([card()]);
      prisma.purchase.create.mockResolvedValue({ id: 'purchase-1' });
      prisma.purchase.findFirst.mockResolvedValue({
        id: 'purchase-1', merchantId: null, categoryId: 'cat-food', channel: 'ONLINE',
        date: new Date('2026-06-15T00:00:00.000Z'), totalAmountPaise: 60000, note: null,
        merchant: null, category: { name: 'Food Delivery' }, transactions: [], offerRedemption: null,
      });
      (transactions.buildCardEvaluationInput as jest.Mock).mockResolvedValue(emptyEvalInput('card-1'));

      await service.create(basePurchaseDto);

      expect(prisma.card.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ archivedAt: null }) }),
      );
    });
  });

  describe('create -- split payments', () => {
    it('creates one Transaction leg per card, atomically, when the split is valid', async () => {
      prisma.card.findMany.mockResolvedValue([card({ id: 'card-1' }), card({ id: 'card-2' })]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockImplementation((c: { id: string }) => emptyEvalInput(c.id));
      prisma.purchase.create.mockResolvedValue({ id: 'purchase-1' });
      prisma.purchase.findFirst.mockResolvedValue({
        id: 'purchase-1',
        merchantId: null,
        categoryId: 'cat-food',
        channel: 'ONLINE',
        date: new Date('2026-06-15T00:00:00.000Z'),
        totalAmountPaise: 60000,
        note: null,
        merchant: null,
        category: { name: 'Food Delivery' },
        transactions: [],
        offerRedemption: null,
      });

      const result = await service.create({
        ...basePurchaseDto,
        legs: [
          { cardId: 'card-1', amountPaise: 40000 },
          { cardId: 'card-2', amountPaise: 20000 },
        ],
      });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.transaction.create).toHaveBeenCalledTimes(2);
      expect(prisma.transaction.create).toHaveBeenCalledWith({ data: { purchaseId: 'purchase-1', cardId: 'card-1', amountPaise: 40000 } });
      expect(prisma.transaction.create).toHaveBeenCalledWith({ data: { purchaseId: 'purchase-1', cardId: 'card-2', amountPaise: 20000 } });
      expect(result.id).toBe('purchase-1');
    });
  });

  describe('create -- locking order', () => {
    it('locks the cards (deduped) and the offer, before validating or writing anything', async () => {
      prisma.card.findMany.mockResolvedValue([card({ id: 'card-1' }), card({ id: 'card-2' })]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockImplementation((c: { id: string }) => ({
        ...emptyEvalInput(c.id),
        offers: [offer({ id: 'offer-1', productId: null, merchantId: null })],
      }));
      prisma.offer.findUnique.mockResolvedValue(offer({ id: 'offer-1', merchantId: null }));
      prisma.offer.findUniqueOrThrow.mockResolvedValue(offer({ id: 'offer-1', merchantId: null }));
      prisma.purchase.create.mockResolvedValue({ id: 'purchase-1' });
      prisma.purchase.findFirst.mockResolvedValue({
        id: 'purchase-1', merchantId: null, categoryId: 'cat-food', channel: 'ONLINE',
        date: new Date('2026-06-15T00:00:00.000Z'), totalAmountPaise: 60000, note: null,
        merchant: null, category: { name: 'Food Delivery' }, transactions: [], offerRedemption: null,
      });
      // Make card-2's productId match the offer so validateOffer passes.
      prisma.card.findMany.mockResolvedValue([card({ id: 'card-1' }), card({ id: 'card-2', productId: 'axis' })]);

      const callOrder: string[] = [];
      (transactions.lockCards as jest.Mock).mockImplementation(async (_tx, ids: string[]) => {
        callOrder.push(`lockCards:${ids.join(',')}`);
      });
      (transactions.lockOffer as jest.Mock).mockImplementation(async (_tx, id: string) => {
        callOrder.push(`lockOffer:${id}`);
      });
      prisma.card.findMany.mockImplementation(async () => {
        callOrder.push('card.findMany');
        return [card({ id: 'card-1' }), card({ id: 'card-2', productId: 'axis' })];
      });

      await service.create({
        ...basePurchaseDto,
        legs: [
          { cardId: 'card-2', amountPaise: 30000 },
          { cardId: 'card-1', amountPaise: 30000 },
        ],
        offerId: 'offer-1',
        orderValuePaise: 72000,
      });

      expect(transactions.lockCards).toHaveBeenCalledWith(expect.anything(), ['card-2', 'card-1'], USER_ID);
      expect(transactions.lockOffer).toHaveBeenCalledWith(expect.anything(), 'offer-1', USER_ID);
      expect(callOrder).toEqual(['lockCards:card-2,card-1', 'lockOffer:offer-1', 'card.findMany']);
    });

    it('does not lock an offer when none was chosen', async () => {
      prisma.card.findMany.mockResolvedValue([card()]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockResolvedValue(emptyEvalInput('card-1'));
      prisma.purchase.create.mockResolvedValue({ id: 'purchase-1' });
      prisma.purchase.findFirst.mockResolvedValue({
        id: 'purchase-1', merchantId: null, categoryId: 'cat-food', channel: 'ONLINE',
        date: new Date('2026-06-15T00:00:00.000Z'), totalAmountPaise: 60000, note: null,
        merchant: null, category: { name: 'Food Delivery' }, transactions: [], offerRedemption: null,
      });

      await service.create(basePurchaseDto);

      expect(transactions.lockCards).toHaveBeenCalledWith(expect.anything(), ['card-1'], USER_ID);
      expect(transactions.lockOffer).not.toHaveBeenCalled();
    });
  });

  describe('create -- date handling', () => {
    it('stores Purchase.date as a real Date built from the IsoDate string, and passes the same IsoDate string (not a Date) into the rules engine', async () => {
      prisma.card.findMany.mockResolvedValue([card({ productId: 'sbi' })]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockResolvedValue(emptyEvalInput('card-1'));
      prisma.purchase.create.mockResolvedValue({ id: 'purchase-1' });
      prisma.purchase.findFirst.mockResolvedValue({
        id: 'purchase-1', merchantId: null, categoryId: 'cat-food', channel: 'ONLINE',
        date: new Date('2026-06-15T00:00:00.000Z'), totalAmountPaise: 60000, note: null,
        merchant: null, category: { name: 'Food Delivery' }, transactions: [], offerRedemption: null,
      });

      await service.create(basePurchaseDto);

      expect(prisma.purchase.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ date: new Date('2026-06-15T00:00:00.000Z') }) }),
      );
      expect(transactions.buildCardEvaluationInput).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'card-1' }),
        '2026-06-15',
        undefined,
        expect.anything(), // the locked tx client
      );
    });
  });

  describe('create -- reward accrual', () => {
    it('records a RewardAccrual with the points the rules engine actually computed', async () => {
      prisma.card.findMany.mockResolvedValue([card({ productId: 'sbi' })]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockResolvedValue({
        ...emptyEvalInput('card-1'),
        rules: [rewardRule({ perAmountPaise: 10000, points: 10 })], // 10 pts per Rs 100
      });
      prisma.purchase.create.mockResolvedValue({ id: 'purchase-1' });
      prisma.purchase.findFirst.mockResolvedValue({
        id: 'purchase-1', merchantId: null, categoryId: 'cat-food', channel: 'ONLINE',
        date: new Date('2026-06-15T00:00:00.000Z'), totalAmountPaise: 60000, note: null,
        merchant: null, category: { name: 'Food Delivery' }, transactions: [], offerRedemption: null,
      });

      await service.create(basePurchaseDto); // Rs 600 -> 6 units * 10 pts = 60

      expect(prisma.rewardAccrual.create).toHaveBeenCalledWith({
        data: { transactionId: 'txn-1', ruleId: 'rule-1', rewardType: 'POINTS', pointsEarned: 60, cashbackPaise: null },
      });
    });

    it('does not record an accrual when the matching rule is an EXCLUDE', async () => {
      prisma.card.findMany.mockResolvedValue([card({ productId: 'sbi' })]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockResolvedValue({
        ...emptyEvalInput('card-1'),
        rules: [rewardRule({ kind: 'EXCLUDE', points: 0 })],
      });
      prisma.purchase.create.mockResolvedValue({ id: 'purchase-1' });
      prisma.purchase.findFirst.mockResolvedValue({
        id: 'purchase-1', merchantId: null, categoryId: 'cat-food', channel: 'ONLINE',
        date: new Date('2026-06-15T00:00:00.000Z'), totalAmountPaise: 60000, note: null,
        merchant: null, category: { name: 'Food Delivery' }, transactions: [], offerRedemption: null,
      });

      await service.create(basePurchaseDto);
      expect(prisma.rewardAccrual.create).not.toHaveBeenCalled();
    });
  });

  describe('create -- offers', () => {
    it('rejects an offer that is not eligible (expired)', async () => {
      prisma.card.findMany.mockResolvedValue([card({ productId: 'axis' })]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockResolvedValue({
        ...emptyEvalInput('card-1'),
        offers: [offer({ validTo: '2026-01-31' })],
      });
      prisma.offer.findUnique.mockResolvedValue(offer({ validTo: '2026-01-31' }));

      await expect(service.create({ ...basePurchaseDto, merchantId: 'swiggy', offerId: 'offer-1', orderValuePaise: 60000, totalAmountPaise: 48000, legs: [{ cardId: 'card-1', amountPaise: 48000 }] })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.purchase.create).not.toHaveBeenCalled();
    });

    it('needs the price before the discount whenever an offer is used', async () => {
      await expect(service.create({ ...basePurchaseDto, merchantId: 'swiggy', offerId: 'offer-1' })).rejects.toThrow('orderValuePaise');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('records an OfferRedemption with the computed discount for an eligible offer', async () => {
      prisma.card.findMany.mockResolvedValue([card({ productId: 'axis' })]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockResolvedValue({
        ...emptyEvalInput('card-1'),
        offers: [offer()],
      });
      prisma.offer.findUnique.mockResolvedValue(offer());
      prisma.offer.findUniqueOrThrow.mockResolvedValue(offer());
      prisma.purchase.create.mockResolvedValue({ id: 'purchase-1' });
      prisma.purchase.findFirst.mockResolvedValue({
        id: 'purchase-1', merchantId: 'swiggy', categoryId: 'cat-food', channel: 'ONLINE',
        date: new Date('2026-06-15T00:00:00.000Z'), totalAmountPaise: 60000, note: null,
        merchant: { name: 'Swiggy' }, category: { name: 'Food Delivery' }, transactions: [], offerRedemption: null,
      });

      await service.create({ ...basePurchaseDto, merchantId: 'swiggy', offerId: 'offer-1', orderValuePaise: 60000, totalAmountPaise: 48000, legs: [{ cardId: 'card-1', amountPaise: 48000 }] });

      expect(prisma.offerRedemption.create).toHaveBeenCalledWith({ data: { purchaseId: 'purchase-1', offerId: 'offer-1', discountPaise: 12000 } });
    });
  });

  describe('update', () => {
    it('refuses to edit a purchase that already has a refund recorded (refunds compatibility)', async () => {
      prisma.purchase.findFirst.mockResolvedValue({ id: 'purchase-1' });
      (transactions.purchaseHasRefunds as jest.Mock).mockResolvedValue(true);
      await expect(service.update('purchase-1', basePurchaseDto)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.transaction.deleteMany).not.toHaveBeenCalled();
      expect(prisma.purchase.update).not.toHaveBeenCalled();
    });

    it('throws NotFoundException for a purchase not owned by the current user', async () => {
      prisma.purchase.findFirst.mockResolvedValue(null);
      await expect(service.update('purchase-1', basePurchaseDto)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('replaces the whole leg set (delete-then-recreate), excluding this purchase from its own available-credit check', async () => {
      prisma.purchase.findFirst.mockResolvedValueOnce({ id: 'purchase-1' }); // ownership check
      prisma.card.findMany.mockResolvedValue([card()]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockResolvedValue(emptyEvalInput('card-1'));
      prisma.purchase.findFirst.mockResolvedValueOnce({
        id: 'purchase-1', merchantId: null, categoryId: 'cat-food', channel: 'ONLINE',
        date: new Date('2026-06-15T00:00:00.000Z'), totalAmountPaise: 60000, note: null,
        merchant: null, category: { name: 'Food Delivery' }, transactions: [], offerRedemption: null,
      });

      await service.update('purchase-1', basePurchaseDto);

      expect(prisma.transaction.deleteMany).toHaveBeenCalledWith({ where: { purchaseId: 'purchase-1' } });
      expect(transactions.computeAvailableCredit).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'card-1' }),
        { excludePurchaseId: 'purchase-1' },
        expect.anything(),
      );
    });

    it('locks the purchase first, then (after ownership/refund checks) the cards -- fixed global order', async () => {
      prisma.card.findMany.mockResolvedValue([card()]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockResolvedValue(emptyEvalInput('card-1'));
      prisma.purchase.findFirst
        .mockResolvedValueOnce({ id: 'purchase-1' }) // ownership check
        .mockResolvedValueOnce({
          id: 'purchase-1', merchantId: null, categoryId: 'cat-food', channel: 'ONLINE',
          date: new Date('2026-06-15T00:00:00.000Z'), totalAmountPaise: 60000, note: null,
          merchant: null, category: { name: 'Food Delivery' }, transactions: [], offerRedemption: null,
        });

      const callOrder: string[] = [];
      (transactions.lockPurchase as jest.Mock).mockImplementation(async () => callOrder.push('lockPurchase'));
      (transactions.purchaseHasRefunds as jest.Mock).mockImplementation(async () => {
        callOrder.push('purchaseHasRefunds');
        return false;
      });
      (transactions.lockCards as jest.Mock).mockImplementation(async () => callOrder.push('lockCards'));

      await service.update('purchase-1', basePurchaseDto);

      expect(callOrder).toEqual(['lockPurchase', 'purchaseHasRefunds', 'lockCards']);
    });

    // Audit finding H1: update must enforce the same openingDate rule as create.
    it('rejects an update that moves the purchase to a date before the card\'s openingDate', async () => {
      prisma.purchase.findFirst.mockResolvedValueOnce({ id: 'purchase-1' }); // ownership check
      prisma.card.findMany.mockResolvedValue([card({ openingDate: new Date('2026-07-01T00:00:00.000Z') })]);

      await expect(service.update('purchase-1', { ...basePurchaseDto, date: '2026-06-15' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.transaction.deleteMany).not.toHaveBeenCalled();
      expect(prisma.purchase.update).not.toHaveBeenCalled();
    });

    // Audit finding H2: update must reject moving a leg onto an archived card.
    it('rejects an update that uses an archived card', async () => {
      prisma.purchase.findFirst.mockResolvedValueOnce({ id: 'purchase-1' }); // ownership check
      prisma.card.findMany.mockResolvedValue([]); // archivedAt: null excludes the card

      await expect(service.update('purchase-1', basePurchaseDto)).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.purchase.update).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('refuses to delete a purchase with a recorded refund (refunds compatibility)', async () => {
      prisma.purchase.findFirst.mockResolvedValue({ id: 'purchase-1' });
      (transactions.purchaseHasRefunds as jest.Mock).mockResolvedValue(true);
      await expect(service.remove('purchase-1')).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.purchase.delete).not.toHaveBeenCalled();
    });

    it('deletes a purchase with no refund history', async () => {
      prisma.purchase.findFirst.mockResolvedValue({ id: 'purchase-1' });
      await service.remove('purchase-1');
      expect(prisma.purchase.delete).toHaveBeenCalledWith({ where: { id: 'purchase-1' } });
    });

    it('locks the purchase before checking ownership/refunds and deleting', async () => {
      prisma.purchase.findFirst.mockResolvedValue({ id: 'purchase-1' });
      const callOrder: string[] = [];
      (transactions.lockPurchase as jest.Mock).mockImplementation(async () => {
        callOrder.push('lockPurchase');
      });
      (transactions.purchaseHasRefunds as jest.Mock).mockImplementation(async () => {
        callOrder.push('purchaseHasRefunds');
        return false;
      });
      prisma.purchase.delete.mockImplementation(async () => {
        callOrder.push('delete');
      });

      await service.remove('purchase-1');

      expect(transactions.lockPurchase).toHaveBeenCalledWith(expect.anything(), 'purchase-1', USER_ID);
      expect(callOrder).toEqual(['lockPurchase', 'purchaseHasRefunds', 'delete']);
    });

    it('translates a concurrent FK-restrict failure (P2003) into ConflictException', async () => {
      prisma.purchase.findFirst.mockResolvedValue({ id: 'purchase-1' });
      prisma.purchase.delete.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('x', { code: 'P2003', clientVersion: '7.10.1' }));
      await expect(service.remove('purchase-1')).rejects.toBeInstanceOf(ConflictException);
    });

    it('throws NotFoundException for a purchase not owned by the current user', async () => {
      prisma.purchase.findFirst.mockResolvedValue(null);
      await expect(service.remove('purchase-1')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('recommend -- read-only recommendation calculations', () => {
    const recommendDto = { merchantId: 'swiggy', categoryId: 'cat-food', channel: 'ONLINE' as const, date: '2026-06-15', amountPaise: 60000 };

    it('never calls any write method', async () => {
      prisma.card.findMany.mockResolvedValue([card({ id: 'card-1' })]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockResolvedValue(emptyEvalInput('card-1'));

      await service.recommend(recommendDto);

      expect(prisma.purchase.create).not.toHaveBeenCalled();
      expect(prisma.transaction.create).not.toHaveBeenCalled();
      // One read snapshot, and none of the locks a write takes.
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: 'RepeatableRead' }));
      expect(transactions.lockCards).not.toHaveBeenCalled();
    });

    it('ranks a card earning more estimated value above one earning less', async () => {
      prisma.card.findMany.mockResolvedValue([
        card({ id: 'low', name: 'Low value', productId: 'low-product' }),
        card({ id: 'high', name: 'High value', productId: 'high-product' }),
      ]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockImplementation((c: { id: string }) =>
        c.id === 'high'
          ? { ...emptyEvalInput('high'), rules: [rewardRule({ id: 'r-high', productId: 'high-product', points: 20, perAmountPaise: 10000 })] }
          : { ...emptyEvalInput('low'), rules: [rewardRule({ id: 'r-low', productId: 'low-product', points: 2, perAmountPaise: 10000 })] },
      );
      (transactions.latestPointValuePaise as jest.Mock).mockResolvedValue(25);

      const result = await service.recommend(recommendDto);
      expect(result.recommendations[0].cardId).toBe('high');
      expect(result.recommendations[0].reason).toMatch(/\d+ unit/);
    });

    it('includes an eligible offer\'s discount and reason, and excludes an ineligible one', async () => {
      prisma.card.findMany.mockResolvedValue([card({ id: 'card-1', productId: 'axis' })]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockResolvedValue({ ...emptyEvalInput('card-1'), offers: [offer()] });

      const result = await service.recommend(recommendDto); // orderValue 60000 >= minSpend 50000
      expect(result.recommendations[0].discountPaise).toBe(12000);
      expect(result.recommendations[0].reason).toContain('Rs 120 off');
    });

    it('looks at other shops of the category only for online purchases', async () => {
      prisma.card.findMany.mockResolvedValue([card({ id: 'card-1', productId: 'axis' })]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockResolvedValue({ ...emptyEvalInput('card-1'), offers: [offer()] });
      prisma.merchant.findMany.mockResolvedValue([{ id: 'swiggy', name: 'Swiggy' }]);

      const result = await service.recommend({ ...recommendDto, merchantId: undefined });
      expect(result.otherShops).toMatchObject([{ merchantName: 'Swiggy', cardId: 'card-1', payablePaise: 48000 }]);
      expect(prisma.merchant.findMany.mock.calls[0][0].where.OR).toContainEqual({ defaultCategoryId: 'cat-food' });

      await service.recommend({ ...recommendDto, merchantId: undefined, channel: 'OFFLINE' });
      expect(prisma.merchant.findMany.mock.calls[1][0].where.OR).not.toContainEqual({ defaultCategoryId: 'cat-food' });
    });

    it('suggests a split when no single card can afford the full amount', async () => {
      prisma.card.findMany.mockResolvedValue([card({ id: 'a' }), card({ id: 'b' })]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockImplementation((c: { id: string }) => emptyEvalInput(c.id, 40000));

      const result = await service.recommend({ ...recommendDto, amountPaise: 70000 }); // neither card alone covers 70,000
      expect(result.recommendations.every((r) => !r.canAfford)).toBe(true);
      expect(result.splitSuggestion).toEqual(expect.arrayContaining([expect.objectContaining({ amountPaise: 40000 })]));
    });

    // Audit finding H1: recommend() must never suggest a card for a
    // purchase date earlier than that card's openingDate -- the same rule
    // create/update enforce as a hard rejection.
    it('excludes a card whose openingDate is after the purchase date, without querying its evaluation input', async () => {
      prisma.card.findMany.mockResolvedValue([
        card({ id: 'too-new', name: 'Too New', openingDate: new Date('2026-07-01T00:00:00.000Z') }), // opens after 2026-06-15
        card({ id: 'eligible', name: 'Eligible' }), // default openingDate 2026-01-01, before the purchase date
      ]);
      (transactions.buildCardEvaluationInput as jest.Mock).mockImplementation((c: { id: string }) => emptyEvalInput(c.id));

      const result = await service.recommend(recommendDto);

      const tooNew = result.recommendations.find((r) => r.cardId === 'too-new')!;
      expect(tooNew.canAfford).toBe(false);
      expect(tooNew.reason).toMatch(/opened on 2026-07-01/);
      expect(transactions.buildCardEvaluationInput).not.toHaveBeenCalledWith(
        expect.objectContaining({ id: 'too-new' }),
        expect.anything(),
      );

      const eligible = result.recommendations.find((r) => r.cardId === 'eligible')!;
      expect(eligible.canAfford).toBe(true);
    });

    describe('repayment days', () => {
      const today = '2027-01-08';
      beforeEach(() => void jest.useFakeTimers({ now: new Date(`${today}T06:00:00.000Z`) }));
      afterEach(() => void jest.useRealTimers());
      const input = { ...recommendDto, date: today };
      // Cards as [id, billingDay, dueDay, paise of cashback per Rs 100, credit]
      const given = (...cards: [string, number, number, number, number?][]) => {
        prisma.card.findMany.mockResolvedValue(cards.map(([id, billingDay, dueDay]) => card({ id, name: id, billingDay, dueDay })));
        (transactions.buildCardEvaluationInput as jest.Mock).mockImplementation((c: { id: string }) => {
          const [, , , cashbackBps, credit] = cards.find(([id]) => id === c.id)!;
          return { ...emptyEvalInput(c.id, credit), rules: [rewardRule({ rewardType: 'CASHBACK', points: 0, afterCapPoints: 0, cashbackBps })] };
        });
      };

      it('uses each card\'s own billing and due day, and keeps Best Card and Longest Repayment separate', async () => {
        given(['saves-most', 21, 10, 600], ['longest', 7, 27, 100]);
        const result = await service.recommend(input);
        expect(result.recommendations.map((r) => r.cardId)).toEqual(['saves-most', 'longest']);
        expect(result.bestCardIds).toEqual(['saves-most']);
        expect(result.repayments).toMatchObject({ 'saves-most': { dueDate: '2027-02-10', days: 33 }, longest: { dueDate: '2027-02-27', days: 50 } });
        expect(result.longestRepaymentCardIds).toEqual(['longest']);
      });

      it('lets one card be both', async () => {
        given(['other', 21, 10, 100], ['both', 7, 27, 600]);
        const result = await service.recommend(input);
        expect(result.bestCardIds).toEqual(['both']);
        expect(result.longestRepaymentCardIds).toEqual(['both']);
      });

      it('breaks an exact tie in savings by days, and marks every card tied for the longest', async () => {
        given(['short', 21, 10, 100], ['long-1', 7, 27, 100], ['long-2', 7, 27, 50]);
        const result = await service.recommend(input);
        expect(result.recommendations.map((r) => r.cardId)).toEqual(['long-1', 'short', 'long-2']);
        expect(result.bestCardIds).toEqual(['long-1']);
        expect(result.longestRepaymentCardIds).toEqual(['long-1', 'long-2']);
      });

      it('makes every card tied on savings and days the best, whatever order the database returns', async () => {
        const tied: Parameters<typeof given> = [['a', 21, 10, 600], ['b', 21, 10, 600], ['longest', 7, 27, 100]];
        for (const cards of [tied, [...tied].reverse()]) {
          given(...cards);
          const result = await service.recommend(input);
          expect([...result.bestCardIds].sort()).toEqual(['a', 'b']);
          expect(result.longestRepaymentCardIds).toEqual(['longest']);
          expect(result.recommendations.map((r) => r.estimatedValuePaise)).toEqual([3600, 3600, 600]); // 6%, 6% and 1% of Rs 600
        }
        expect(prisma.card.findMany.mock.calls[0][0].orderBy).toEqual([{ name: 'asc' }, { id: 'asc' }]);
      });

      it('leaves a card without enough credit out of the comparison', async () => {
        given(['broke', 7, 27, 600, 10], ['ok', 21, 10, 100]);
        expect((await service.recommend(input)).longestRepaymentCardIds).toEqual(['ok']);
      });

      it('gives each leg of a split its own days, and marks none when no card can pay it all', async () => {
        given(['a', 21, 10, 100, 40000], ['b', 7, 27, 100, 40000]);
        const result = await service.recommend(input);
        expect(result.splitSuggestion!.map((leg) => [leg.cardId, result.repayments[leg.cardId].days])).toEqual([['a', 33], ['b', 50]]);
        expect(result.longestRepaymentCardIds).toEqual([]);
        expect(result.bestCardIds).toEqual([]);
      });

      it('gives nothing for a past purchase, new or edited, and ranks it as before', async () => {
        given(['short', 21, 10, 100], ['long', 7, 27, 100]);
        for (const excludePurchaseId of [undefined, 'purchase-1']) {
          const result = await service.recommend({ ...input, date: '2027-01-07', excludePurchaseId });
          expect(result).toMatchObject({ repayments: {}, longestRepaymentCardIds: [], bestCardIds: ['short', 'long'] });
          expect(result.recommendations.map((r) => r.cardId)).toEqual(['short', 'long']);
        }
      });

      it('goes by the date in India, not the server\'s', async () => {
        given(['card', 7, 27, 100]);
        jest.setSystemTime(new Date('2027-01-07T19:00:00.000Z')); // 00:30 on the 8th in India
        expect((await service.recommend({ ...input, date: '2027-01-07' })).repayments).toEqual({});
        expect((await service.recommend(input)).repayments.card.days).toBe(50);
      });
    });
  });
});
