import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { toIsoDate } from '@swipe-smart/rules-engine';
import type { Card } from '../generated/prisma/client';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from '../transactions/transactions.service';
import { CurrentUserService } from '../users/current-user.service';
import { CreateCardDto } from './dto/create-card.dto';
import { UpdateCardDto } from './dto/update-card.dto';

export interface CardWithFinancials {
  id: string;
  userId: string;
  productId: string | null;
  name: string;
  bank: string;
  creditLimitPaise: number;
  openingOutstandingPaise: number;
  openingDate: string;
  billingDay: number;
  dueDay: number;
  archivedAt: string | null;
  outstandingPaise: number;
  availableCreditPaise: number;
  utilisationPercent: number;
  isOverWarning: boolean;
}

@Injectable()
export class CardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly currentUser: CurrentUserService,
    private readonly transactions: TransactionsService,
  ) {}

  async create(dto: CreateCardDto): Promise<CardWithFinancials> {
    const userId = await this.currentUser.getCurrentUserId();
    if (dto.productId) {
      await this.assertProductExists(dto.productId);
    }

    const card = await this.prisma.card.create({
      data: {
        userId,
        productId: dto.productId ?? null,
        name: dto.name,
        bank: dto.bank,
        creditLimitPaise: dto.creditLimitPaise,
        openingOutstandingPaise: dto.openingOutstandingPaise ?? 0,
        openingDate: new Date(dto.openingDate),
        billingDay: dto.billingDay,
        dueDay: dto.dueDay,
      },
    });

    return this.withFinancials(card, userId);
  }

  async findAll(includeArchived: boolean): Promise<CardWithFinancials[]> {
    const userId = await this.currentUser.getCurrentUserId();
    const cards = await this.prisma.card.findMany({
      where: { userId, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: { createdAt: 'asc' },
    });
    return Promise.all(cards.map((card) => this.withFinancials(card, userId)));
  }

  async update(id: string, dto: UpdateCardDto): Promise<CardWithFinancials> {
    const userId = await this.currentUser.getCurrentUserId();
    if (dto.productId) {
      await this.assertProductExists(dto.productId);
    }

    // The ownership check is the WHERE clause of the write itself, not a
    // separate read-then-write pair -- a card belonging to another user
    // (or one that doesn't exist) matches zero rows here, never leaking
    // whether it exists under someone else's account.
    const result = await this.prisma.card.updateMany({
      where: { id, userId },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.bank !== undefined && { bank: dto.bank }),
        ...(dto.productId !== undefined && { productId: dto.productId }),
        ...(dto.creditLimitPaise !== undefined && { creditLimitPaise: dto.creditLimitPaise }),
        ...(dto.openingOutstandingPaise !== undefined && { openingOutstandingPaise: dto.openingOutstandingPaise }),
        ...(dto.openingDate !== undefined && { openingDate: new Date(dto.openingDate) }),
        ...(dto.billingDay !== undefined && { billingDay: dto.billingDay }),
        ...(dto.dueDay !== undefined && { dueDay: dto.dueDay }),
      },
    });
    if (result.count === 0) throw new NotFoundException('Card not found');

    const card = await this.prisma.card.findUniqueOrThrow({ where: { id } });
    return this.withFinancials(card, userId);
  }

  async archive(id: string): Promise<CardWithFinancials> {
    const userId = await this.currentUser.getCurrentUserId();
    const result = await this.prisma.card.updateMany({
      where: { id, userId, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (result.count === 0) {
      const exists = await this.prisma.card.findFirst({ where: { id, userId } });
      if (!exists) throw new NotFoundException('Card not found');
      throw new ConflictException('Card is already archived');
    }

    const card = await this.prisma.card.findUniqueOrThrow({ where: { id } });
    return this.withFinancials(card, userId);
  }

  async remove(id: string): Promise<void> {
    const userId = await this.currentUser.getCurrentUserId();
    const card = await this.prisma.card.findFirst({ where: { id, userId } });
    if (!card) throw new NotFoundException('Card not found');

    const [transactionCount, paymentCount] = await Promise.all([
      this.prisma.transaction.count({ where: { cardId: id } }),
      this.prisma.cardPayment.count({ where: { cardId: id } }),
    ]);
    if (transactionCount > 0 || paymentCount > 0) {
      throw new ConflictException('Cannot delete a card with transaction or payment history; archive it instead');
    }

    try {
      const result = await this.prisma.card.deleteMany({ where: { id, userId } });
      if (result.count === 0) throw new NotFoundException('Card not found');
    } catch (err) {
      // Defense in depth: the DB's own onDelete: Restrict is the real
      // backstop if a transaction/payment was added between the count
      // check above and this delete (a genuine but narrow race).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
        throw new ConflictException('Cannot delete a card with transaction or payment history; archive it instead');
      }
      throw err;
    }
  }

  private async assertProductExists(productId: string): Promise<void> {
    const product = await this.prisma.cardProduct.findUnique({ where: { id: productId } });
    if (!product) throw new BadRequestException(`No card product with id "${productId}"`);
  }

  /**
   * Attaches outstanding/available-credit/utilisation, computed fresh
   * every time via TransactionsService (shared with PurchasesModule) from
   * this card's real Transaction/CardPayment/Refund rows -- never stored
   * (CLAUDE.md: "Do not store cap remaining. Calculate it from
   * transactions" applies just as much to available credit).
   */
  private async withFinancials(card: Card, userId: string): Promise<CardWithFinancials> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const financials = await this.transactions.computeCardFinancials(card, user.utilisationWarnPercent);

    return {
      id: card.id,
      userId: card.userId,
      productId: card.productId,
      name: card.name,
      bank: card.bank,
      creditLimitPaise: card.creditLimitPaise,
      openingOutstandingPaise: card.openingOutstandingPaise,
      openingDate: toIsoDate(card.openingDate),
      billingDay: card.billingDay,
      dueDay: card.dueDay,
      archivedAt: card.archivedAt ? card.archivedAt.toISOString() : null,
      ...financials,
    };
  }
}
