import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { capRemaining, capUsed, daysUntilDue, nextDueDate, toIsoDate, usesThisMonth, type RewardRuleInput } from '@swipe-smart/rules-engine';
import type { Card, CardNetwork } from '../generated/prisma/client';
import { Prisma } from '../generated/prisma/client';
import { readSnapshot, runLocked } from '../common/locked-transaction';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService, type CardFinancials } from '../transactions/transactions.service';
import { CurrentUserService } from '../users/current-user.service';
import { AdjustOpeningBalanceDto } from './dto/adjust-opening-balance.dto';
import { CreateCardDto } from './dto/create-card.dto';
import { ChangeSharedLimitDto, LinkSharedLimitDto, UnlinkSharedLimitDto } from './dto/shared-limit.dto';
import { UpdateCardDto } from './dto/update-card.dto';

export interface CardWithFinancials extends CardFinancials {
  id: string;
  userId: string;
  productId: string | null;
  name: string;
  bank: string;
  /** Canonical bank id: cards can share a limit only when these match. */
  bankKey: string;
  /** The physical card's own network, independent of the linked product's default. */
  network: CardNetwork | null;
  openingOutstandingPaise: number;
  openingDate: string;
  /** True once the opening balance can only be changed through adjustOpeningBalance. */
  openingBalanceLocked: boolean;
  billingDay: number;
  dueDay: number;
  archivedAt: string | null;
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
      await this.assertProductUsable(dto.productId, userId);
    }

    const withCardId = dto.sharedLimitWithCardId;
    if (withCardId && dto.creditLimitPaise !== undefined) {
      throw new BadRequestException('A card that shares a limit uses the existing shared limit; do not send creditLimitPaise');
    }
    if (!withCardId && dto.creditLimitPaise === undefined) {
      throw new BadRequestException('creditLimitPaise is required for a card with its own limit');
    }

    return runLocked(this.prisma, async (tx) => {
      let sharedLimitId: string | null = null;
      if (withCardId) {
        await this.assertOwnedPartner(tx, withCardId, userId);
        await this.transactions.lockCards(tx, [withCardId], userId);
        sharedLimitId = await this.joinableSharedLimit(tx, withCardId, userId, await this.bankKeyOf(tx, dto.bank));
      }
      const created = await tx.card.create({
        data: {
          userId,
          productId: dto.productId ?? null,
          name: dto.name,
          bank: dto.bank,
          network: dto.network ?? null,
          creditLimitPaise: sharedLimitId ? null : dto.creditLimitPaise,
          sharedLimitId,
          openingOutstandingPaise: dto.openingOutstandingPaise ?? 0,
          openingDate: new Date(dto.openingDate),
          billingDay: dto.billingDay,
          dueDay: dto.dueDay,
        },
      });
      return this.withFinancials(created, userId, tx);
    });
  }

  async findAll(includeArchived: boolean): Promise<CardWithFinancials[]> {
    const userId = await this.currentUser.getCurrentUserId();
    return readSnapshot(this.prisma, async (tx) => {
      const cards = await tx.card.findMany({
        where: { userId, ...(includeArchived ? {} : { archivedAt: null }) },
        orderBy: { createdAt: 'asc' },
      });
      const result: CardWithFinancials[] = [];
      for (const card of cards) result.push(await this.withFinancials(card, userId, tx));
      return result;
    });
  }

  async update(id: string, dto: UpdateCardDto): Promise<CardWithFinancials> {
    const userId = await this.currentUser.getCurrentUserId();
    if (dto.productId) {
      await this.assertProductUsable(dto.productId, userId, id);
    }

    // The ownership check is the WHERE clause of the write itself, not a
    // separate read-then-write pair -- a card belonging to another user
    // (or one that doesn't exist) matches zero rows here, never leaking
    // whether it exists under someone else's account.
    return runLocked(this.prisma, async (tx) => {
      const current = await this.lockOwnedCard(tx, id, userId);
      if (current.sharedLimitId && dto.creditLimitPaise !== undefined) {
        throw new ConflictException('This card uses a shared limit; change that limit separately, or unlink the card first');
      }
      if (current.sharedLimitId && dto.bank !== undefined && (await this.bankKeyOf(tx, dto.bank)) !== current.bankKey) {
        throw new ConflictException('This card shares a limit with cards of its bank; unlink it before changing the bank');
      }
      const openingChanged =
        (dto.openingOutstandingPaise !== undefined && dto.openingOutstandingPaise !== current.openingOutstandingPaise) ||
        (dto.openingDate !== undefined && dto.openingDate !== toIsoDate(current.openingDate));
      if (openingChanged && (await this.isOpeningBalanceLocked(current, tx))) {
        throw new ConflictException(
          'The opening balance and date are fixed once a card has activity, shares a limit or is archived; record an opening balance correction instead',
        );
      }
      const result = await tx.card.updateMany({
        where: { id, userId },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.bank !== undefined && { bank: dto.bank }),
          ...(dto.network !== undefined && { network: dto.network }),
          ...(dto.productId !== undefined && { productId: dto.productId }),
          ...(dto.creditLimitPaise !== undefined && { creditLimitPaise: dto.creditLimitPaise }),
          ...(dto.openingOutstandingPaise !== undefined && { openingOutstandingPaise: dto.openingOutstandingPaise }),
          ...(dto.openingDate !== undefined && { openingDate: new Date(dto.openingDate) }),
          ...(dto.billingDay !== undefined && { billingDay: dto.billingDay }),
          ...(dto.dueDay !== undefined && { dueDay: dto.dueDay }),
        },
      });
      if (result.count === 0) throw new NotFoundException('Card not found');

      return this.withFinancials(await tx.card.findUniqueOrThrow({ where: { id } }), userId, tx);
    });
  }

  /** Puts the card on the limit another card of the same bank uses, moving it out of any group it is in. */
  async linkSharedLimit(id: string, dto: LinkSharedLimitDto): Promise<CardWithFinancials> {
    const userId = await this.currentUser.getCurrentUserId();
    if (dto.withCardId === id) throw new BadRequestException('A card cannot share a limit with itself');

    return runLocked(this.prisma, async (tx) => {
      await this.assertOwnedPartner(tx, dto.withCardId, userId);
      const current = await this.lockOwnedCard(tx, id, userId, dto.withCardId);
      if (current.archivedAt) throw new ConflictException('An archived card cannot be moved to a shared limit');

      const sharedLimitId = await this.joinableSharedLimit(tx, dto.withCardId, userId, current.bankKey);
      if (sharedLimitId === current.sharedLimitId) return this.withFinancials(current, userId, tx);

      const updated = await tx.card.update({ where: { id }, data: { sharedLimitId, creditLimitPaise: null } });
      if (current.sharedLimitId) await this.deleteSharedLimitIfUnused(tx, current.sharedLimitId);
      return this.withFinancials(updated, userId, tx);
    });
  }

  /** Changes the limit for every card in this card's group. */
  async changeSharedLimit(id: string, dto: ChangeSharedLimitDto): Promise<CardWithFinancials> {
    const userId = await this.currentUser.getCurrentUserId();
    return runLocked(this.prisma, async (tx) => {
      const current = await this.lockOwnedCard(tx, id, userId);
      if (!current.sharedLimitId) throw new ConflictException('This card does not use a shared limit');
      await tx.sharedLimit.update({ where: { id: current.sharedLimitId }, data: { limitPaise: dto.limitPaise } });
      return this.withFinancials(current, userId, tx);
    });
  }

  /**
   * The only way to change the opening balance or date of a card that
   * already has activity, shares a limit or is archived. Every change is
   * kept with its reason. The date may not move across recorded activity:
   * that would silently add or drop those charges and payments from what
   * the card owes.
   */
  async adjustOpeningBalance(id: string, dto: AdjustOpeningBalanceDto): Promise<CardWithFinancials> {
    const userId = await this.currentUser.getCurrentUserId();
    return runLocked(this.prisma, async (tx) => {
      const current = await this.lockOwnedCard(tx, id, userId);
      const previousDate = toIsoDate(current.openingDate);
      if (dto.openingOutstandingPaise === current.openingOutstandingPaise && dto.openingDate === previousDate) {
        throw new BadRequestException('The opening balance and date are already set to these values');
      }

      const [from, to] = [previousDate, dto.openingDate].sort().map((date) => new Date(date));
      const between = { gte: from, lt: to };
      const crossed =
        (await tx.transaction.count({ where: { cardId: id, purchase: { date: between } } })) +
        (await tx.cardPayment.count({ where: { cardId: id, date: between } }));
      if (crossed > 0) {
        throw new ConflictException('The opening date cannot move across recorded purchases or payments; correct the balance instead');
      }

      const updated = await this.transactions.guardLimit(tx, id, dto.confirmOverLimit, async () => {
        await tx.openingBalanceAdjustment.create({
          data: {
            cardId: id,
            previousOutstandingPaise: current.openingOutstandingPaise,
            newOutstandingPaise: dto.openingOutstandingPaise,
            previousOpeningDate: current.openingDate,
            newOpeningDate: new Date(dto.openingDate),
            reason: dto.reason.trim(),
          },
        });
        return tx.card.update({
          where: { id },
          data: { openingOutstandingPaise: dto.openingOutstandingPaise, openingDate: new Date(dto.openingDate) },
        });
      });
      return this.withFinancials(updated, userId, tx);
    });
  }

  async listOpeningBalanceAdjustments(id: string) {
    const userId = await this.currentUser.getCurrentUserId();
    if (!(await this.prisma.card.findFirst({ where: { id, userId } }))) throw new NotFoundException('Card not found');
    const rows = await this.prisma.openingBalanceAdjustment.findMany({ where: { cardId: id }, orderBy: { createdAt: 'desc' } });
    return rows.map((row) => ({
      id: row.id,
      previousOutstandingPaise: row.previousOutstandingPaise,
      newOutstandingPaise: row.newOutstandingPaise,
      previousOpeningDate: toIsoDate(row.previousOpeningDate),
      newOpeningDate: toIsoDate(row.newOpeningDate),
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  /**
   * Gives the card its own, explicitly entered limit. What it owes leaves
   * the group with it. Debt is only moved, so total available credit grows
   * by exactly as much as the limits do -- which has to be confirmed.
   */
  async unlinkSharedLimit(id: string, dto: UnlinkSharedLimitDto): Promise<CardWithFinancials> {
    const userId = await this.currentUser.getCurrentUserId();
    if (dto.confirmCreditLimitPaise !== dto.creditLimitPaise) {
      throw new BadRequestException('confirmCreditLimitPaise must repeat creditLimitPaise');
    }
    return runLocked(this.prisma, async (tx) => {
      const current = await this.lockOwnedCard(tx, id, userId);
      if (!current.sharedLimitId) throw new ConflictException('This card does not use a shared limit');
      if (current.archivedAt && (await this.transactions.computeOutstanding(current, undefined, tx)) !== 0) {
        throw new ConflictException('This archived card still has an outstanding balance, which must keep counting against the shared limit');
      }

      const shared = await tx.sharedLimit.findUniqueOrThrow({
        where: { id: current.sharedLimitId },
        include: { cards: { where: { id: { not: id } }, select: { id: true } } },
      });
      if (shared.cards.length === 0 && dto.remainingSharedLimitPaise !== undefined) {
        throw new BadRequestException('No other card is left on this shared limit, so it has no remaining limit to set');
      }
      const remainingPaise = shared.cards.length > 0 ? (dto.remainingSharedLimitPaise ?? shared.limitPaise) : 0;
      const increasePaise = dto.creditLimitPaise + remainingPaise - shared.limitPaise;
      if (increasePaise > 0 && dto.confirmIncreasePaise !== increasePaise) {
        throw new ConflictException({
          statusCode: 409,
          code: 'CREDIT_INCREASE',
          message: `The separate limits would add up to ₹${(increasePaise / 100).toFixed(2)} more credit than the shared limit had. Confirm only if the bank really increased it.`,
          increasePaise,
        });
      }

      if (shared.cards.length > 0 && remainingPaise !== shared.limitPaise) {
        await tx.sharedLimit.update({ where: { id: shared.id }, data: { limitPaise: remainingPaise } });
      }
      const updated = await tx.card.update({ where: { id }, data: { sharedLimitId: null, creditLimitPaise: dto.creditLimitPaise } });
      await this.deleteSharedLimitIfUnused(tx, current.sharedLimitId);
      return this.withFinancials(updated, userId, tx);
    });
  }

  async archive(id: string): Promise<CardWithFinancials> {
    const userId = await this.currentUser.getCurrentUserId();
    return runLocked(this.prisma, async (tx) => {
      const result = await tx.card.updateMany({
        where: { id, userId, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (result.count === 0) {
        const exists = await tx.card.findFirst({ where: { id, userId } });
        if (!exists) throw new NotFoundException('Card not found');
        throw new ConflictException('Card is already archived');
      }
      return this.withFinancials(await tx.card.findUniqueOrThrow({ where: { id } }), userId, tx);
    });
  }

  async remove(id: string): Promise<void> {
    const userId = await this.currentUser.getCurrentUserId();
    try {
      await runLocked(this.prisma, async (tx) => {
        const card = await this.lockOwnedCard(tx, id, userId);
        if (await this.transactions.hasFinancialActivity(id, tx)) {
          throw new ConflictException('Cannot delete a card with purchase, payment or balance-correction history; archive it instead');
        }
        if (card.openingOutstandingPaise !== 0) {
          throw new ConflictException('Cannot delete a card with an opening outstanding balance; archive it instead');
        }

        await tx.card.deleteMany({ where: { id, userId } });
        if (card.sharedLimitId) await this.deleteSharedLimitIfUnused(tx, card.sharedLimitId);
      });
    } catch (err) {
      // The database's own onDelete: Restrict is the backstop for history the counts missed.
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
    // A cap whose rules have all ended was replaced by a newer one.
    const isCurrent = (capGroupId: string) => input.rules.some((r) => r.capGroupId === capGroupId && (r.validTo === null || r.validTo >= asOfDate));
    const caps: CardCapUsage[] = input.capGroups.filter((group) => isCurrent(group.id)).map((group) => {
      const used = capUsed(input.accruals, rulesById, group, card.id, asOfDate, card.billingDay);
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

  /**
   * Row-locks the user's card (plus `alsoLockId`) and returns it as it is
   * under the lock. Ownership is checked first, so nobody can hold locks on
   * another user's cards.
   */
  private async lockOwnedCard(tx: Prisma.TransactionClient, id: string, userId: string, alsoLockId?: string): Promise<Card> {
    if (!(await tx.card.findFirst({ where: { id, userId } }))) throw new NotFoundException('Card not found');
    await this.transactions.lockCards(tx, alsoLockId ? [id, alsoLockId] : [id], userId);
    const card = await tx.card.findFirst({ where: { id, userId } });
    if (!card) throw new NotFoundException('Card not found');
    return card;
  }

  private async assertOwnedPartner(tx: Prisma.TransactionClient, partnerId: string, userId: string): Promise<Card> {
    const partner = await tx.card.findFirst({ where: { id: partnerId, userId, archivedAt: null } });
    if (!partner) throw new BadRequestException('The card to share a limit with was not found or is archived');
    return partner;
  }

  /**
   * The shared limit to join in order to share with `partnerId` (already
   * locked). A partner still on its own limit starts the group with it.
   */
  private async joinableSharedLimit(tx: Prisma.TransactionClient, partnerId: string, userId: string, bankKey: string): Promise<string> {
    const partner = await this.assertOwnedPartner(tx, partnerId, userId);
    if (partner.bankKey !== bankKey) throw new BadRequestException('Only cards from the same bank can share a limit');
    if (partner.sharedLimitId) return partner.sharedLimitId;

    const created = await tx.sharedLimit.create({ data: { userId, bankKey, limitPaise: partner.creditLimitPaise! } });
    await tx.card.update({ where: { id: partnerId }, data: { sharedLimitId: created.id, creditLimitPaise: null } });
    return created.id;
  }

  private async isOpeningBalanceLocked(card: Card, client: Prisma.TransactionClient): Promise<boolean> {
    return !!card.archivedAt || !!card.sharedLimitId || (await this.transactions.hasFinancialActivity(card.id, client));
  }

  /** The database owns bank identity (it also fills Card.bankKey), so ask it instead of repeating the rule. */
  private async bankKeyOf(tx: Prisma.TransactionClient, bank: string): Promise<string> {
    const [row] = await tx.$queryRaw<{ key: string }[]>`SELECT resolve_bank_key(${bank}) AS key`;
    return row.key;
  }

  private async deleteSharedLimitIfUnused(tx: Prisma.TransactionClient, sharedLimitId: string): Promise<void> {
    await tx.sharedLimit.deleteMany({ where: { id: sharedLimitId, cards: { none: {} } } });
  }

  /** A system product or the user's own; an archived one only stays on a card that already has it (`cardId`). */
  private async assertProductUsable(productId: string, userId: string, cardId?: string): Promise<void> {
    const product = await this.prisma.cardProduct.findFirst({
      where: {
        id: productId,
        AND: [
          { OR: [{ ownerId: null }, { ownerId: userId }] },
          { OR: [{ archivedAt: null }, ...(cardId ? [{ cards: { some: { id: cardId } } }] : [])] },
        ],
      },
    });
    if (!product) throw new BadRequestException(`No card product with id "${productId}"`);
  }

  /**
   * Attaches outstanding/available-credit/utilisation, computed fresh
   * every time via TransactionsService (shared with PurchasesModule) from
   * this card's real Transaction/CardPayment/Refund rows -- never stored
   * (CLAUDE.md: "Do not store cap remaining. Calculate it from
   * transactions" applies just as much to available credit).
   */
  private async withFinancials(card: Card, userId: string, client: Prisma.TransactionClient): Promise<CardWithFinancials> {
    const user = await client.user.findUniqueOrThrow({ where: { id: userId } });
    const financials = await this.transactions.computeCardFinancials(card, user.utilisationWarnPercent, client);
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
      bankKey: card.bankKey,
      network: card.network,
      openingOutstandingPaise: card.openingOutstandingPaise,
      openingDate: toIsoDate(card.openingDate),
      openingBalanceLocked: await this.isOpeningBalanceLocked(card, client),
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
