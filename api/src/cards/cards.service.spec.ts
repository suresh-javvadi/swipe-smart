import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from '../transactions/transactions.service';
import { CurrentUserService } from '../users/current-user.service';
import { CardsService } from './cards.service';

const USER_ID = 'user-1';
const WARN_PERCENT = 30;

function baseCardRow(overrides: Partial<Record<string, unknown>> = {}) {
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
    refund: Record<string, jest.Mock>;
    user: Record<string, jest.Mock>;
  };

  beforeEach(async () => {
    prisma = {
      card: { create: jest.fn(), findMany: jest.fn(), updateMany: jest.fn(), findUniqueOrThrow: jest.fn(), findFirst: jest.fn(), deleteMany: jest.fn() },
      cardProduct: { findUnique: jest.fn() },
      transaction: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      cardPayment: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      refund: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: USER_ID, utilisationWarnPercent: WARN_PERCENT }) },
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
      prisma.cardProduct.findUnique.mockResolvedValue(null);
      await expect(
        service.create({ name: 'x', bank: 'x', creditLimitPaise: 1000, openingDate: '2026-01-01', billingDay: 1, dueDay: 1, productId: 'nope' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.card.create).not.toHaveBeenCalled();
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
});
