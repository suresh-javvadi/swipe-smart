import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { capRemaining, capUsed, daysUntilDue, nextDueDate, toIsoDate, usesThisMonth, type RewardRuleInput } from '@swipe-smart/rules-engine';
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
  nextBillDate: string;
  daysUntilBill: number;
  nextDueDate: string;
  daysUntilDue: number;
}

export interface CardCapUsage {
  capGroupId: string;
  name: string;
  unit: 'POINTS' | 'PAISE';
  period: 'CALENDAR_MONTH' | 'STATEMENT_CYCLE';
  limit: number;
  used: number;
  remaining: number;
}

export interface CardOfferUsage {
  offerId: string;
  title: string;
  merchantName: string;
  validFrom: string;
  validTo: string | null;
  isExpired: boolean;
  isUpcoming: boolean;
  usesPerMonth: number | null;
  usesThisMonth: number;
  usesRemaining: number | null;
}

export interface CardUsage {
  cardId: string;
  productName: string | null;
  pointsUnitName: string | null;
  asOfDate: string;
  caps: CardCapUsage[];
  offers: CardOfferUsage[];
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

  /**
   * Reward-cap and offer-use tracking for one card, as of today.
   * Deliberately recomputes everything from real rows via
   * TransactionsService.buildCardEvaluationInput -- the same data the
   * best-card recommendation (PurchasesService) already relies on -- and
   * caps.ts/offers.ts's own capUsed()/usesThisMonth(), per CLAUDE.md's
   * "do not store cap remaining" rule. A card with no linked CardProduct
   * has nothing to track and returns empty caps/offers, not an error.
   */
  async getUsage(id: string): Promise<CardUsage> {
    const userId = await this.currentUser.getCurrentUserId();
    const card = await this.prisma.card.findFirst({ where: { id, userId } });
    if (!card) throw new NotFoundException('Card not found');

    if (!card.productId) {
      return { cardId: card.id, productName: null, pointsUnitName: null, asOfDate: toIsoDate(new Date()), caps: [], offers: [] };
    }

    const product = await this.prisma.cardProduct.findUniqueOrThrow({ where: { id: card.productId } });
    const asOfDate = toIsoDate(new Date());
    const input = await this.transactions.buildCardEvaluationInput(card, asOfDate);

    const capGroupRows = await this.prisma.capGroup.findMany({ where: { productId: card.productId } });
    const capNameById = new Map(capGroupRows.map((g) => [g.id, g.name]));
    const rulesById = new Map<string, RewardRuleInput>(input.rules.map((r) => [r.id, r]));
    const caps: CardCapUsage[] = input.capGroups.map((group) => {
      const used = capUsed(input.accruals, rulesById, group, card.id, asOfDate);
      return {
        capGroupId: group.id,
        name: capNameById.get(group.id) ?? 'Reward cap',
        unit: group.unit,
        period: group.period,
        limit: group.limit,
        used,
        remaining: capRemaining(group, used),
      };
    });

    const merchantIds = [...new Set(input.offers.map((o) => o.merchantId))];
    const merchants = merchantIds.length ? await this.prisma.merchant.findMany({ where: { id: { in: merchantIds } } }) : [];
    const merchantNameById = new Map(merchants.map((m) => [m.id, m.name]));

    const offers: CardOfferUsage[] = input.offers.map((offer) => {
      const used = usesThisMonth(offer, input.redemptions, asOfDate);
      return {
        offerId: offer.id,
        title: offer.title,
        merchantName: merchantNameById.get(offer.merchantId) ?? 'Unknown merchant',
        validFrom: offer.validFrom,
        validTo: offer.validTo,
        isExpired: offer.validTo !== null && offer.validTo < asOfDate,
        isUpcoming: offer.validFrom > asOfDate,
        usesPerMonth: offer.usesPerMonth,
        usesThisMonth: used,
        usesRemaining: offer.usesPerMonth !== null ? Math.max(0, offer.usesPerMonth - used) : null,
      };
    });

    return { cardId: card.id, productName: product.name, pointsUnitName: product.pointsUnitName, asOfDate, caps, offers };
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
    const asOfDate = toIsoDate(new Date());

    // Shown as two separate milestones, not one: the bill for the
    // current cycle generates on billingDay, and the due date (dueDay)
    // is a property of that statement, not of "today" -- each computed
    // independently against asOfDate so a dueDay that falls earlier in
    // the calendar than billingDay (e.g. bill on the 21st, due on the
    // 10th of the following month) isn't misread as belonging to a bill
    // that hasn't generated yet.
    const billDate = nextDueDate(card.billingDay, asOfDate);
    const dueDate = nextDueDate(card.dueDay, asOfDate);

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
      nextBillDate: billDate,
      daysUntilBill: daysUntilDue(asOfDate, billDate),
      nextDueDate: dueDate,
      daysUntilDue: daysUntilDue(asOfDate, dueDate),
    };
  }
}
