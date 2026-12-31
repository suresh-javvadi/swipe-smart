import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from '../transactions/transactions.service';
import { CurrentUserService } from '../users/current-user.service';
import { CardPaymentsService } from './card-payments.service';

const USER_ID = 'user-1';
const CARD_ID = 'card-1';

describe('CardPaymentsService', () => {
  let service: CardPaymentsService;
  let prisma: any;
  let transactions: { lockCards: jest.Mock; guardLimit: jest.Mock };

  beforeEach(async () => {
    prisma = {
      card: { findFirst: jest.fn() },
      cardPayment: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn(),
      $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
    };

    transactions = { lockCards: jest.fn(), guardLimit: jest.fn((_tx, _cardId, _confirmed, write) => write()) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        CardPaymentsService,
        { provide: PrismaService, useValue: prisma },
        { provide: TransactionsService, useValue: transactions },
        { provide: CurrentUserService, useValue: { getCurrentUserId: jest.fn().mockResolvedValue(USER_ID) } },
      ],
    }).compile();

    service = moduleRef.get(CardPaymentsService);
  });

  describe('create', () => {
    it('rejects a card not owned by the current user (or that does not exist)', async () => {
      prisma.card.findFirst.mockResolvedValue(null);
      await expect(service.create({ cardId: CARD_ID, amountPaise: 1000, date: '2026-06-15' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.cardPayment.create).not.toHaveBeenCalled();
    });

    it('creates a payment for an owned card, storing the date as a real Date built from the IsoDate string', async () => {
      prisma.card.findFirst.mockResolvedValue({ id: CARD_ID, userId: USER_ID });
      prisma.cardPayment.create.mockResolvedValue({ id: 'payment-1', cardId: CARD_ID, amountPaise: 5000, date: new Date('2026-06-15T00:00:00.000Z') });

      const result = await service.create({ cardId: CARD_ID, amountPaise: 5000, date: '2026-06-15' });

      expect(prisma.cardPayment.create).toHaveBeenCalledWith({
        data: { cardId: CARD_ID, amountPaise: 5000, date: new Date('2026-06-15') },
      });
      expect(result).toEqual({ id: 'payment-1', cardId: CARD_ID, amountPaise: 5000, date: '2026-06-15' });
    });
  });

  describe('findAll', () => {
    it('scopes to the current user\'s own cards', async () => {
      prisma.cardPayment.findMany.mockResolvedValue([]);
      await service.findAll();
      expect(prisma.cardPayment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { card: { userId: USER_ID } } }),
      );
    });

    it('filters to one card when given', async () => {
      prisma.cardPayment.findMany.mockResolvedValue([]);
      await service.findAll(CARD_ID);
      expect(prisma.cardPayment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { card: { userId: USER_ID }, cardId: CARD_ID } }),
      );
    });
  });

  describe('update', () => {
    it('throws NotFoundException for a payment not owned by the current user', async () => {
      prisma.cardPayment.findFirst.mockResolvedValue(null);
      await expect(service.update('payment-1', { amountPaise: 1000, date: '2026-06-15' })).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.cardPayment.update).not.toHaveBeenCalled();
    });

    it('updates amount and date for an owned payment', async () => {
      prisma.cardPayment.findFirst.mockResolvedValue({ id: 'payment-1', cardId: CARD_ID });
      prisma.cardPayment.update.mockResolvedValue({ id: 'payment-1', cardId: CARD_ID, amountPaise: 2000, date: new Date('2026-06-20T00:00:00.000Z') });

      const result = await service.update('payment-1', { amountPaise: 2000, date: '2026-06-20' });

      expect(prisma.cardPayment.update).toHaveBeenCalledWith({
        where: { id: 'payment-1' },
        data: { amountPaise: 2000, date: new Date('2026-06-20') },
      });
      expect(result.amountPaise).toBe(2000);
    });

    it('locks the card and its shared limit, then the payment, and checks the limit', async () => {
      prisma.cardPayment.findFirst.mockResolvedValue({ id: 'payment-1', cardId: CARD_ID });
      prisma.cardPayment.update.mockResolvedValue({ id: 'payment-1', cardId: CARD_ID, amountPaise: 2000, date: new Date('2026-06-20T00:00:00.000Z') });

      await service.update('payment-1', { amountPaise: 2000, date: '2026-06-20' });

      expect(prisma.$queryRaw).toHaveBeenCalled();
      const [strings] = prisma.$queryRaw.mock.calls[0];
      expect(strings.join('?')).toContain('FOR UPDATE');
      expect(transactions.lockCards).toHaveBeenCalledWith(prisma, [CARD_ID], USER_ID);
      expect(transactions.lockCards.mock.invocationCallOrder[0]).toBeLessThan(prisma.$queryRaw.mock.invocationCallOrder[0]);
      expect(transactions.guardLimit).toHaveBeenCalledWith(prisma, CARD_ID, undefined, expect.any(Function));
    });
  });

  describe('remove', () => {
    it('throws NotFoundException for a payment not owned by the current user', async () => {
      prisma.cardPayment.findFirst.mockResolvedValue(null);
      await expect(service.remove('payment-1')).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.cardPayment.delete).not.toHaveBeenCalled();
    });

    it('deletes an owned payment', async () => {
      prisma.cardPayment.findFirst.mockResolvedValue({ id: 'payment-1', cardId: CARD_ID });
      await service.remove('payment-1');
      expect(transactions.lockCards).toHaveBeenCalledWith(prisma, [CARD_ID], USER_ID);
      expect(transactions.guardLimit).toHaveBeenCalledWith(prisma, CARD_ID, false, expect.any(Function));
      expect(prisma.cardPayment.delete).toHaveBeenCalledWith({ where: { id: 'payment-1' } });
    });
  });
});
