import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from '../transactions/transactions.service';
import { CurrentUserService } from '../users/current-user.service';
import { CardsService } from './cards.service';
import { AdjustOpeningBalanceDto } from './dto/adjust-opening-balance.dto';
import { CreateCardDto } from './dto/create-card.dto';
import { ChangeSharedLimitDto, LinkSharedLimitDto, UnlinkSharedLimitDto } from './dto/shared-limit.dto';
import { UpdateCardDto } from './dto/update-card.dto';

const USER_ID = 'user-1';
const WARN_PERCENT = 30;

function baseCardRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'card-1',
    userId: USER_ID,
    productId: null,
    name: 'My SimplyCLICK',
    bank: 'SBI',
    bankKey: 'sbi',
    network: null,
    sharedLimitId: null,
    creditLimitPaise: 100_000_00,
    openingOutstandingPaise: 0,
    openingDate: new Date('2026-01-01T00:00:00.000Z'),
    billingDay: 5,
    dueDay: 20,
    archivedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('CardsService', () => {
  let service: CardsService;
  let prisma: {
    card: Record<string, jest.Mock>;
    cardProduct: Record<string, jest.Mock>;
    transaction: Record<string, jest.Mock>;
    cardPayment: Record<string, jest.Mock>;
    openingBalanceAdjustment: Record<string, jest.Mock>;
    refund: Record<string, jest.Mock>;
    user: Record<string, jest.Mock>;
    capGroup: Record<string, jest.Mock>;
    rewardRule: Record<string, jest.Mock>;
    offer: Record<string, jest.Mock>;
    rewardAccrual: Record<string, jest.Mock>;
    offerRedemption: Record<string, jest.Mock>;
    merchant: Record<string, jest.Mock>;
    sharedLimit: Record<string, jest.Mock>;
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
    $queryRaw: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      card: { create: jest.fn(), update: jest.fn(), findMany: jest.fn(), updateMany: jest.fn(), findUniqueOrThrow: jest.fn(), findFirst: jest.fn().mockResolvedValue(baseCardRow()), deleteMany: jest.fn() },
      cardProduct: { findFirst: jest.fn(), findUniqueOrThrow: jest.fn() },
      transaction: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      cardPayment: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      openingBalanceAdjustment: { count: jest.fn().mockResolvedValue(0) },
      refund: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: USER_ID, utilisationWarnPercent: WARN_PERCENT }) },
      capGroup: { findMany: jest.fn().mockResolvedValue([]) },
      rewardRule: { findMany: jest.fn().mockResolvedValue([]) },
      offer: { findMany: jest.fn().mockResolvedValue([]) },
      rewardAccrual: { findMany: jest.fn().mockResolvedValue([]) },
      offerRedemption: { findMany: jest.fn().mockResolvedValue([]) },
      merchant: { findMany: jest.fn().mockResolvedValue([]) },
      sharedLimit: { create: jest.fn(), update: jest.fn(), deleteMany: jest.fn(), findUniqueOrThrow: jest.fn() },
      $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        CardsService,
        TransactionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: CurrentUserService, useValue: { getCurrentUserId: jest.fn().mockResolvedValue(USER_ID) } },
      ],
    }).compile();

    service = moduleRef.get(CardsService);
  });

  describe('create', () => {
    it('creates the card for the current user and computes financials from (empty) activity', async () => {
      const row = baseCardRow();
      prisma.card.create.mockResolvedValue(row);

      const result = await service.create({
        name: 'My SimplyCLICK',
        bank: 'SBI',
        creditLimitPaise: 100_000_00,
        openingDate: '2026-01-01',
        billingDay: 5,
        dueDay: 20,
      });

      expect(prisma.card.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ userId: USER_ID, productId: null, openingOutstandingPaise: 0 }),
      });
      expect(result.outstandingPaise).toBe(0);
      expect(result.availableCreditPaise).toBe(100_000_00);
      expect(result.utilisationPercent).toBe(0);
      expect(result.isOverWarning).toBe(false);
      expect(result.openingDate).toBe('2026-01-01');
    });

    it('rejects a productId that does not exist in the catalogue', async () => {
      prisma.cardProduct.findFirst.mockResolvedValue(null);
      await expect(
        service.create({ name: 'x', bank: 'x', creditLimitPaise: 1000, openingDate: '2026-01-01', billingDay: 1, dueDay: 1, productId: 'nope' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.card.create).not.toHaveBeenCalled();
    });

    it('creates the card linked to a valid productId', async () => {
      prisma.cardProduct.findFirst.mockResolvedValue({ id: 'product-1', bank: 'SBI', name: 'SBI SimplyCLICK' });
      prisma.card.create.mockResolvedValue(baseCardRow({ productId: 'product-1' }));

      const result = await service.create({
        name: 'My SimplyCLICK', bank: 'SBI', productId: 'product-1',
        creditLimitPaise: 100_000_00, openingDate: '2026-01-01', billingDay: 5, dueDay: 20,
      });

      expect(prisma.cardProduct.findFirst).toHaveBeenCalledWith({ where: expect.objectContaining({ id: 'product-1' }) });
      expect(prisma.card.create).toHaveBeenCalledWith({ data: expect.objectContaining({ productId: 'product-1' }) });
      expect(result.productId).toBe('product-1');
    });
  });

  describe('withFinancials (via create)', () => {
    it('reflects real transaction/payment/refund activity, keyed by Purchase.date for transactions', async () => {
      const row = baseCardRow();
      prisma.card.create.mockResolvedValue(row);
      prisma.transaction.findMany.mockResolvedValue([
        { amountPaise: 5_000_00, purchase: { date: new Date('2026-02-01T00:00:00.000Z') } },
      ]);
      prisma.cardPayment.findMany.mockResolvedValue([{ amountPaise: 2_000_00, date: new Date('2026-02-05T00:00:00.000Z') }]);
      prisma.refund.findMany.mockResolvedValue([
        {
          amountPaise: 1_000_00,
          date: new Date('2026-02-10T00:00:00.000Z'),
          transaction: { purchase: { date: new Date('2026-02-01T00:00:00.000Z') } },
        },
      ]);

      const result = await service.create({ name: 'x', bank: 'x', creditLimitPaise: 100_000_00, openingDate: '2026-01-01', billingDay: 1, dueDay: 1 });

      // 0 opening + 5,000 charge - 2,000 payment - 1,000 refund = 2,000
      expect(result.outstandingPaise).toBe(2_000_00);
      expect(result.availableCreditPaise).toBe(98_000_00);
    });

    it('warns once utilisation reaches the user\'s configured threshold', async () => {
      const row = baseCardRow({ creditLimitPaise: 100_000_00 });
      prisma.card.create.mockResolvedValue(row);
      prisma.transaction.findMany.mockResolvedValue([
        { amountPaise: 30_000_00, purchase: { date: new Date('2026-02-01T00:00:00.000Z') } },
      ]);

      const result = await service.create({ name: 'x', bank: 'x', creditLimitPaise: 100_000_00, openingDate: '2026-01-01', billingDay: 1, dueDay: 1 });
      expect(result.utilisationPercent).toBe(30);
      expect(result.isOverWarning).toBe(true); // WARN_PERCENT = 30, utilisation = 30%
    });
  });

  describe('findAll', () => {
    it('scopes the query to the current user and excludes archived cards by default', async () => {
      prisma.card.findMany.mockResolvedValue([baseCardRow()]);
      await service.findAll(false);
      expect(prisma.card.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: USER_ID, archivedAt: null } }),
      );
    });

    it('includes archived cards when asked', async () => {
      prisma.card.findMany.mockResolvedValue([]);
      await service.findAll(true);
      expect(prisma.card.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: USER_ID } }));
    });
  });

  describe('update', () => {
    it('scopes the update itself to the current user (not a separate ownership check)', async () => {
      prisma.card.updateMany.mockResolvedValue({ count: 1 });
      prisma.card.findUniqueOrThrow.mockResolvedValue(baseCardRow({ name: 'Renamed' }));

      const result = await service.update('card-1', { name: 'Renamed' });

      expect(prisma.card.updateMany).toHaveBeenCalledWith({
        where: { id: 'card-1', userId: USER_ID },
        data: { name: 'Renamed' },
      });
      expect(result.name).toBe('Renamed');
    });

    it('throws NotFoundException for a card that does not exist or belongs to another user', async () => {
      prisma.card.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.update('someone-elses-card', { name: 'x' })).rejects.toBeInstanceOf(NotFoundException);
    });

    it('links an existing card to a valid productId, validating only the product field', async () => {
      prisma.cardProduct.findFirst.mockResolvedValue({ id: 'product-1', bank: 'SBI', name: 'SBI SimplyCLICK' });
      prisma.card.updateMany.mockResolvedValue({ count: 1 });
      prisma.card.findUniqueOrThrow.mockResolvedValue(baseCardRow({ productId: 'product-1' }));

      const result = await service.update('card-1', { productId: 'product-1' });

      expect(prisma.cardProduct.findFirst).toHaveBeenCalledWith({ where: expect.objectContaining({ id: 'product-1' }) });
      expect(prisma.card.updateMany).toHaveBeenCalledWith({
        where: { id: 'card-1', userId: USER_ID },
        data: { productId: 'product-1' },
      });
      expect(result.productId).toBe('product-1');
    });

    it('rejects linking to a productId that does not exist, without touching the card', async () => {
      prisma.cardProduct.findFirst.mockResolvedValue(null);
      await expect(service.update('card-1', { productId: 'does-not-exist' })).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.card.updateMany).not.toHaveBeenCalled();
    });

    it('unlinks a card from its product when productId is explicitly set to null', async () => {
      prisma.card.updateMany.mockResolvedValue({ count: 1 });
      prisma.card.findUniqueOrThrow.mockResolvedValue(baseCardRow({ productId: null }));

      const result = await service.update('card-1', { productId: null });

      // null must not trigger assertProductExists (only a truthy id does).
      expect(prisma.cardProduct.findFirst).not.toHaveBeenCalled();
      expect(prisma.card.updateMany).toHaveBeenCalledWith({
        where: { id: 'card-1', userId: USER_ID },
        data: { productId: null },
      });
      expect(result.productId).toBeNull();
    });

    it('changes an already-linked card to a different valid product', async () => {
      prisma.cardProduct.findFirst.mockResolvedValue({ id: 'product-2', bank: 'HDFC', name: 'HDFC MoneyBack+' });
      prisma.card.updateMany.mockResolvedValue({ count: 1 });
      prisma.card.findUniqueOrThrow.mockResolvedValue(baseCardRow({ productId: 'product-2' }));

      const result = await service.update('card-1', { productId: 'product-2' });

      expect(result.productId).toBe('product-2');
    });

    it('leaves other fields untouched when only productId changes', async () => {
      prisma.cardProduct.findFirst.mockResolvedValue({ id: 'product-1' });
      prisma.card.updateMany.mockResolvedValue({ count: 1 });
      prisma.card.findUniqueOrThrow.mockResolvedValue(baseCardRow({ productId: 'product-1' }));

      await service.update('card-1', { productId: 'product-1' });

      // Only productId is in the data payload -- nothing else leaked in.
      expect(prisma.card.updateMany).toHaveBeenCalledWith({
        where: { id: 'card-1', userId: USER_ID },
        data: { productId: 'product-1' },
      });
    });
  });

  // The shared-limit operations are covered against real PostgreSQL in
  // shared-limit.concurrency.spec.ts.
  describe('credit limit input', () => {
    const input = { name: 'x', bank: 'SBI', openingDate: '2026-01-01', billingDay: 1, dueDay: 1 };

    it('requires a limit unless the card shares one, and refuses both', async () => {
      await expect(service.create(input)).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.create({ ...input, creditLimitPaise: 1, sharedLimitWithCardId: 'card-2' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.card.create).not.toHaveBeenCalled();
    });

    it('refuses a limit on an ordinary edit of a linked card, without writing', async () => {
      prisma.card.findFirst.mockResolvedValue(baseCardRow({ sharedLimitId: 'shared-1', creditLimitPaise: null }));
      await expect(service.update('card-1', { name: 'New', creditLimitPaise: 5 })).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.card.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      [CreateCardDto, { ...input, creditLimitPaise: 0 }],
      [CreateCardDto, { ...input, creditLimitPaise: null }],
      [CreateCardDto, { ...input, creditLimitPaise: 1, bank: '  ' }],
      [UpdateCardDto, { creditLimitPaise: null }],
      [UnlinkSharedLimitDto, { creditLimitPaise: 1 }],
      [UnlinkSharedLimitDto, { creditLimitPaise: 0, confirmCreditLimitPaise: 0 }],
      [UnlinkSharedLimitDto, { creditLimitPaise: 1.5, confirmCreditLimitPaise: 1 }],
      [UnlinkSharedLimitDto, { creditLimitPaise: 2_147_483_648, confirmCreditLimitPaise: 1 }],
      [UnlinkSharedLimitDto, { creditLimitPaise: 1, confirmCreditLimitPaise: 1, remainingSharedLimitPaise: 0 }],
      [UpdateCardDto, { openingOutstandingPaise: null }],
      [UpdateCardDto, { openingDate: null }],
      [AdjustOpeningBalanceDto, { openingOutstandingPaise: -1, openingDate: '2026-01-01', reason: 'x' }],
      [AdjustOpeningBalanceDto, { openingOutstandingPaise: 1, openingDate: '2026-01-01', reason: '  ' }],
      [ChangeSharedLimitDto, { limitPaise: -1 }],
      [LinkSharedLimitDto, { withCardId: '' }],
    ])('%p rejects %j', async (dto, body) => {
      expect(await validate(plainToInstance(dto as new () => object, body))).toHaveLength(1);
    });
  });

  describe('archive', () => {
    it('sets archivedAt for an owned, not-yet-archived card', async () => {
      prisma.card.updateMany.mockResolvedValue({ count: 1 });
      prisma.card.findUniqueOrThrow.mockResolvedValue(baseCardRow({ archivedAt: new Date('2026-06-01T00:00:00.000Z') }));

      const result = await service.archive('card-1');
      expect(prisma.card.updateMany).toHaveBeenCalledWith({
        where: { id: 'card-1', userId: USER_ID, archivedAt: null },
        data: { archivedAt: expect.any(Date) },
      });
      expect(result.archivedAt).toBe('2026-06-01T00:00:00.000Z');
    });

    it('throws ConflictException when the card is already archived', async () => {
      prisma.card.updateMany.mockResolvedValue({ count: 0 });
      prisma.card.findFirst.mockResolvedValue(baseCardRow({ archivedAt: new Date() }));
      await expect(service.archive('card-1')).rejects.toBeInstanceOf(ConflictException);
    });

    it('throws NotFoundException when the card does not exist or is not owned', async () => {
      prisma.card.updateMany.mockResolvedValue({ count: 0 });
      prisma.card.findFirst.mockResolvedValue(null);
      await expect(service.archive('card-1')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('remove', () => {
    it('hard-deletes a card with no transaction/payment history', async () => {
      prisma.card.findFirst.mockResolvedValue(baseCardRow());
      prisma.card.deleteMany.mockResolvedValue({ count: 1 });
      await expect(service.remove('card-1')).resolves.toBeUndefined();
      expect(prisma.card.deleteMany).toHaveBeenCalledWith({ where: { id: 'card-1', userId: USER_ID } });
    });

    it('refuses to delete a card with transaction history (ConflictException, not a raw DB error)', async () => {
      prisma.card.findFirst.mockResolvedValue(baseCardRow());
      prisma.transaction.count.mockResolvedValue(2);
      await expect(service.remove('card-1')).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.card.deleteMany).not.toHaveBeenCalled();
    });

    it('refuses to delete a card with an opening outstanding balance', async () => {
      prisma.card.findFirst.mockResolvedValue(baseCardRow({ openingOutstandingPaise: 1 }));
      await expect(service.remove('card-1')).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.card.deleteMany).not.toHaveBeenCalled();
    });

    it('refuses to delete a card with payment history', async () => {
      prisma.card.findFirst.mockResolvedValue(baseCardRow());
      prisma.cardPayment.count.mockResolvedValue(1);
      await expect(service.remove('card-1')).rejects.toBeInstanceOf(ConflictException);
    });

    it('throws NotFoundException for a card that does not exist or is not owned', async () => {
      prisma.card.findFirst.mockResolvedValue(null);
      await expect(service.remove('card-1')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('translates a concurrent FK-restrict failure (P2003) into ConflictException instead of a raw 500', async () => {
      prisma.card.findFirst.mockResolvedValue(baseCardRow());
      prisma.card.deleteMany.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('restricted', { code: 'P2003', clientVersion: '7.10.1' }),
      );
      await expect(service.remove('card-1')).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('due date (via create)', () => {
    afterEach(() => jest.useRealTimers());

    it('reports this month\'s bill and due dates, with days remaining, when both are still ahead', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-05T00:00:00.000Z'));
      prisma.card.create.mockResolvedValue(baseCardRow({ billingDay: 5, dueDay: 20 }));

      const result = await service.create({ name: 'x', bank: 'x', creditLimitPaise: 1000, openingDate: '2026-01-01', billingDay: 5, dueDay: 20 });

      expect(result.nextBillDate).toBe('2026-12-05');
      expect(result.daysUntilBill).toBe(0);
      expect(result.nextDueDate).toBe('2026-12-20');
      expect(result.daysUntilDue).toBe(15);
    });

    it('rolls over to next month once this month\'s due day has passed', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-21T00:00:00.000Z'));
      prisma.card.create.mockResolvedValue(baseCardRow({ billingDay: 1, dueDay: 20 }));

      const result = await service.create({ name: 'x', bank: 'x', creditLimitPaise: 1000, openingDate: '2026-01-01', billingDay: 1, dueDay: 20 });

      expect(result.nextDueDate).toBe('2027-01-20');
      expect(result.daysUntilDue).toBe(30);
    });

    it('computes the bill date and due date independently when dueDay falls earlier in the calendar than billingDay', async () => {
      // A real example from this app: bill generates on the 21st, due on
      // the 10th of the following month -- the due date must not be read
      // as belonging to a bill that hasn't generated yet this cycle.
      jest.useFakeTimers().setSystemTime(new Date('2026-12-29T00:00:00.000Z'));
      prisma.card.create.mockResolvedValue(baseCardRow({ billingDay: 21, dueDay: 10 }));

      const result = await service.create({ name: 'x', bank: 'x', creditLimitPaise: 1000, openingDate: '2026-01-01', billingDay: 21, dueDay: 10 });

      expect(result.nextBillDate).toBe('2027-01-21'); // the 21st already passed this month
      expect(result.nextDueDate).toBe('2027-01-10'); // the 10th already passed this month too
      expect(result.daysUntilDue).toBe(12);
    });
  });

  describe('getUsage', () => {
    afterEach(() => jest.useRealTimers());

    it('returns empty caps/offers for a card with no linked CardProduct', async () => {
      prisma.card.findFirst.mockResolvedValue(baseCardRow({ productId: null }));

      const result = await service.getUsage('card-1');

      expect(result.productName).toBeNull();
      expect(result.caps).toEqual([]);
      expect(result.offers).toEqual([]);
      expect(prisma.cardProduct.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it('throws NotFoundException for a card that does not exist or is not owned', async () => {
      prisma.card.findFirst.mockResolvedValue(null);
      await expect(service.getUsage('card-1')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('computes cap usage (net of reversals) and offer usage (uses this month, expiry, upcoming) against real rows', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-15T00:00:00.000Z'));

      prisma.card.findFirst.mockResolvedValue(baseCardRow({ productId: 'product-1' }));
      prisma.cardProduct.findUniqueOrThrow.mockResolvedValue({ id: 'product-1', name: 'SBI SimplyCLICK', pointsUnitName: 'Reward Points' });
      prisma.capGroup.findMany.mockResolvedValue([{ id: 'cap-1', productId: 'product-1', name: '10X monthly cap', limit: 10_000, unit: 'POINTS', period: 'CALENDAR_MONTH', limitChanges: [] }, { id: 'cap-old', productId: 'product-1', name: 'Replaced cap', limit: 1, unit: 'POINTS', period: 'CALENDAR_MONTH', limitChanges: [] }]);
      prisma.rewardRule.findMany.mockResolvedValue([
        {
          id: 'rule-1', productId: 'product-1', kind: 'EARN', rewardType: 'POINTS', priority: 0,
          merchantId: null, categoryId: null, channel: null, points: 10, cashbackBps: 0, perAmountPaise: 10000,
          capGroupId: 'cap-1', afterCapPoints: 1, afterCapBps: 0,
          validFrom: new Date('2026-01-01T00:00:00.000Z'), validTo: null,
        },
        {
          id: 'rule-old', productId: 'product-1', kind: 'EARN', rewardType: 'POINTS', priority: 0,
          merchantId: null, categoryId: null, channel: null, points: 1, cashbackBps: 0, perAmountPaise: 10000,
          capGroupId: 'cap-old', afterCapPoints: 0, afterCapBps: 0,
          validFrom: new Date('2025-01-01T00:00:00.000Z'), validTo: new Date('2025-12-31T00:00:00.000Z'),
        },
      ]);
      prisma.offer.findMany.mockResolvedValue([
        {
          id: 'offer-1', productId: 'product-1', merchantId: 'merchant-1', title: 'Swiggy ₹120 off', discountType: 'FLAT',
          discountValue: 12000, maxDiscountPaise: null, minSpendPaise: 50000, usesPerMonth: 2,
          requiredPastSpendPaise: null, requiredPastMonths: null,
          validFrom: new Date('2026-01-01T00:00:00.000Z'), validTo: new Date('2026-11-30T00:00:00.000Z'),
        },
      ]);
      prisma.rewardAccrual.findMany.mockResolvedValue([
        {
          ruleId: 'rule-1', pointsEarned: 9_500, cashbackPaise: 0, reversedPointsEarned: 500, reversedCashbackPaise: 0,
          transaction: { purchase: { date: new Date('2026-12-01T00:00:00.000Z') } },
        },
      ]);
      prisma.offerRedemption.findMany.mockResolvedValue([
        { offerId: 'offer-1', reversedAt: null, purchase: { date: new Date('2026-12-05T00:00:00.000Z') } },
      ]);
      prisma.merchant.findMany.mockResolvedValue([{ id: 'merchant-1', name: 'Swiggy' }]);

      const result = await service.getUsage('card-1');

      expect(result.productName).toBe('SBI SimplyCLICK');
      expect(result.caps).toEqual([
        { capGroupId: 'cap-1', name: '10X monthly cap', unit: 'POINTS', period: 'CALENDAR_MONTH', limit: 10_000, used: 9_000, remaining: 1_000 },
      ]);
      expect(result.offers).toEqual([
        {
          offerId: 'offer-1', title: 'Swiggy ₹120 off', merchantName: 'Swiggy',
          validFrom: '2026-01-01', validTo: '2026-11-30', isExpired: true, isUpcoming: false,
          usesPerMonth: 2, usesThisMonth: 1, usesRemaining: 1,
        },
      ]);
    });
  });
});
