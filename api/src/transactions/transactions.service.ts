import { ConflictException, Injectable } from '@nestjs/common';
import {
  calculateAvailableCredit,
  calculateOutstanding,
  calculateUtilisation,
  isOverWarningThreshold,
  toIsoDate,
  type AccrualRecord,
  type CapGroupInput,
  type CardEvaluationInput,
  type CardInput,
  type IsoDate,
  type OfferInput,
  type PaymentInput,
  type RedemptionRecord,
  type RefundInput,
  type RewardRuleInput,
  type TransactionChargeInput,
} from '@swipe-smart/rules-engine';
import type { Card, RewardRule } from '../generated/prisma/client';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface SharedLimitInfo {
  /** Empty when every other card has left. The other cards drawing on the same limit (archived ones included: their debt still uses it). */
  otherCards: { id: string; name: string; bank: string }[];
  /** Outstanding across every card on the limit, this one included. */
  totalOutstandingPaise: number;
}

export interface CardFinancials {
  /** The limit that applies: the shared one when the card is linked to it, otherwise the card's own. */
  creditLimitPaise: number;
  /** This card's own outstanding; available credit and utilisation use the shared total when there is one. */
  outstandingPaise: number;
  availableCreditPaise: number;
  utilisationPercent: number;
  isOverWarning: boolean;
  sharedLimit: SharedLimitInfo | null;
}

/**
 * Every read method below takes an optional `client`. Pass the `tx` given
 * to a `prisma.$transaction(async (tx) => ...)` callback so these reads
 * run against *that* transaction's own view and locks, not a separate
 * connection -- see the concurrency note in CLAUDE.md. Omit it only for a
 * plain, no-write read (e.g. Cards' live display), where there is no
 * surrounding transaction to join.
 */
type DbClient = PrismaService | Prisma.TransactionClient;

export function toRuleInput(r: RewardRule): RewardRuleInput {
  return {
    id: r.id,
    productId: r.productId,
    kind: r.kind,
    rewardType: r.rewardType,
    priority: r.priority,
    merchantId: r.merchantId,
    categoryId: r.categoryId,
    channel: r.channel,
    points: r.points,
    cashbackBps: r.cashbackBps,
    perAmountPaise: r.perAmountPaise,
    capGroupId: r.capGroupId,
    afterCapPoints: r.afterCapPoints,
    afterCapBps: r.afterCapBps,
    validFrom: toIsoDate(r.validFrom),
    validTo: r.validTo ? toIsoDate(r.validTo) : null,
  };
}

/**
 * Shared, no-controller module: the single place that turns this card's
 * real Transaction/CardPayment/Refund/RewardRule/CapGroup/Offer rows into
 * @swipe-smart/rules-engine inputs. Used by CardsModule (limit display)
 * and PurchasesModule (recommendation + actual reward/offer computation
 * at purchase time) so both paths run the exact same arithmetic against
 * the exact same data shape -- there is deliberately no
 * TransactionsController: per CLAUDE.md, a transaction leg is never
 * created, edited or deleted on its own, only as part of its Purchase.
 */
@Injectable()
export class TransactionsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Row-locks these cards, inside the caller's transaction, before any
   * available-credit read -- so a second concurrent purchase against the
   * same card blocks until the first commits (or rolls back) instead of
   * reading a stale "available credit" figure. Cards are locked in a
   * fixed (sorted-id) order, in one statement, so two purchases that
   * share more than one card can never deadlock against each other.
   *
   * Any SharedLimit these cards use is locked next, so purchases on two
   * *different* cards of one shared limit serialize too. It must be a
   * second statement: it reads membership that the card locks made stable.
   *
   * Every lock here names the user, so a request that sends someone else's
   * ids cannot make that person wait.
   */
  async lockCards(tx: Prisma.TransactionClient, cardIds: readonly string[], userId: string): Promise<void> {
    const sorted = [...new Set(cardIds)].sort();
    if (sorted.length === 0) return;
    await tx.$queryRaw`SELECT id FROM "Card" WHERE id = ANY(${sorted}::text[]) AND "userId" = ${userId} ORDER BY id FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "SharedLimit" WHERE id IN (SELECT "sharedLimitId" FROM "Card" WHERE id = ANY(${sorted}::text[]) AND "userId" = ${userId}) ORDER BY id FOR UPDATE`;
  }

  /**
   * Share-locks the card products these cards are linked to, so rewards are
   * never computed from rules someone is changing at that moment. Purchases
   * don't block each other with it; only a catalogue change does. Taken
   * after lockCards and before lockOffer.
   */
  async lockCatalogue(tx: Prisma.TransactionClient, cardIds: readonly string[], userId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "CardProduct" WHERE id IN (SELECT "productId" FROM "Card" WHERE id = ANY(${[...cardIds]}::text[]) AND "userId" = ${userId}) ORDER BY id FOR SHARE`;
  }

  /**
   * Row-locks one offer, inside the caller's transaction, before counting
   * its uses this month -- so a second concurrent redemption of the same
   * offer blocks until the first commits, instead of both reading "uses
   * so far" as the same (stale) number and both proceeding past the limit.
   */
  async lockOffer(tx: Prisma.TransactionClient, offerId: string, userId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "Offer" WHERE id = ${offerId} AND "productId" IN (SELECT "productId" FROM "Card" WHERE "userId" = ${userId}) FOR UPDATE`;
  }

  /** Row-locks one purchase, so a concurrent edit/delete of the very same purchase serializes instead of racing. */
  async lockPurchase(tx: Prisma.TransactionClient, purchaseId: string, userId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "Purchase" WHERE id = ${purchaseId} AND id IN (SELECT t."purchaseId" FROM "Transaction" t JOIN "Card" c ON c.id = t."cardId" WHERE c."userId" = ${userId}) FOR UPDATE`;
  }

  /**
   * Row-locks one transaction leg, so two concurrent refunds against the
   * same leg serialize instead of both reading the same (stale)
   * "refunded so far" total and both passing the over-refund check.
   * Callers should lock the leg's Purchase first (see lockPurchase) --
   * same fixed global order Refunds uses as Purchases: Purchase, then
   * Transaction/Cards, then Offer.
   */
  async lockTransaction(tx: Prisma.TransactionClient, transactionId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${transactionId} FOR UPDATE`;
  }

  /**
   * Raw activity for one card, converted to rules-engine input shapes.
   * `excludePurchaseId` omits a purchase's own (about-to-be-replaced)
   * legs from the "before" picture -- used when editing a purchase.
   */
  async getCardActivity(
    cardId: string,
    opts?: { excludePurchaseId?: string },
    client: DbClient = this.prisma,
  ): Promise<{ transactions: TransactionChargeInput[]; payments: PaymentInput[]; refunds: RefundInput[] }> {
    const purchaseExclusion = opts?.excludePurchaseId ? { purchaseId: { not: opts.excludePurchaseId } } : {};

    const [transactions, payments, refunds] = await Promise.all([
      client.transaction.findMany({
        where: { cardId, ...purchaseExclusion },
        include: { purchase: { select: { date: true } } },
      }),
      client.cardPayment.findMany({ where: { cardId } }),
      client.refund.findMany({
        where: { transaction: { cardId, ...purchaseExclusion } },
        include: { transaction: { include: { purchase: { select: { date: true } } } } },
      }),
    ]);

    return {
      transactions: transactions.map((t) => ({ cardId, amountPaise: t.amountPaise, purchaseDate: toIsoDate(t.purchase.date) })),
      payments: payments.map((p) => ({ cardId, amountPaise: p.amountPaise, date: toIsoDate(p.date) })),
      refunds: refunds.map((r) => ({
        cardId,
        amountPaise: r.amountPaise,
        date: toIsoDate(r.date),
        purchaseDate: toIsoDate(r.transaction.purchase.date),
      })),
    };
  }

  private toCardInput(card: Card, limitPaise: number): CardInput {
    return {
      id: card.id,
      creditLimitPaise: limitPaise,
      openingOutstandingPaise: card.openingOutstandingPaise,
      openingDate: toIsoDate(card.openingDate),
      billingDay: card.billingDay,
    };
  }

  /**
   * Outstanding/available credit for a card, as of right now (no
   * hypothetical amount added). Pass `client: tx` (and lockCards(tx, ...)
   * beforehand) whenever this feeds a credit-limit decision that is about
   * to write -- see the class doc.
   */
  async computeAvailableCredit(card: Card, opts?: { excludePurchaseId?: string }, client: DbClient = this.prisma): Promise<number> {
    const usage = await this.getLimitUsage(card, opts, client);
    return calculateAvailableCredit(usage.limitCard, usage.limitOutstandingPaise);
  }

  /** Purchases, payments or balance corrections: anything the opening balance is already combined with. */
  async hasFinancialActivity(cardId: string, client: DbClient): Promise<boolean> {
    const transactions = await client.transaction.count({ where: { cardId } });
    const payments = await client.cardPayment.count({ where: { cardId } });
    const adjustments = await client.openingBalanceAdjustment.count({ where: { cardId } });
    return transactions + payments + adjustments > 0;
  }

  /**
   * Runs a correction that may raise what `cardId` owes. If it leaves the
   * card's limit (shared or own) overspent by more than before, it is
   * refused -- rolling back the caller's transaction -- unless the user
   * confirmed it: the record may be wrong and the correction right, but
   * that must never happen unnoticed. lockCards must have been called.
   */
  async guardLimit<T>(tx: Prisma.TransactionClient, cardId: string, confirmed: boolean | undefined, write: () => Promise<T>): Promise<T> {
    const available = async () => this.computeAvailableCredit(await tx.card.findUniqueOrThrow({ where: { id: cardId } }), undefined, tx);
    const before = await available();
    const result = await write();
    const after = await available();
    if (after < 0 && after < before && !confirmed) {
      throw new ConflictException({
        statusCode: 409,
        code: 'OVER_LIMIT',
        message: `This would leave the credit limit overspent by ₹${(-after / 100).toFixed(2)}, because that credit has already been used.`,
        availableCreditPaise: after,
      });
    }
    return result;
  }

  /** What this one card owes, whichever limit it uses. */
  async computeOutstanding(card: Card, opts: { excludePurchaseId?: string } | undefined, client: DbClient): Promise<number> {
    const activity = await this.getCardActivity(card.id, opts, client);
    return calculateOutstanding(this.toCardInput(card, 0), activity.transactions, activity.payments, activity.refunds);
  }

  /** The limit that applies to this card and everything charged against it, across all cards sharing it. */
  private async getLimitUsage(card: Card, opts: { excludePurchaseId?: string } | undefined, client: DbClient) {
    const outstandingPaise = await this.computeOutstanding(card, opts, client);
    if (!card.sharedLimitId) {
      if (card.creditLimitPaise === null) throw new Error(`Card ${card.id} has neither its own nor a shared limit`);
      return {
        limitCard: this.toCardInput(card, card.creditLimitPaise),
        outstandingPaise,
        limitOutstandingPaise: outstandingPaise,
        otherCards: null,
      };
    }

    const shared = await client.sharedLimit.findUniqueOrThrow({
      where: { id: card.sharedLimitId },
      include: { cards: { where: { id: { not: card.id } }, orderBy: { createdAt: 'asc' } } },
    });
    let limitOutstandingPaise = outstandingPaise;
    for (const other of shared.cards) {
      limitOutstandingPaise += await this.computeOutstanding(other, opts, client);
    }
    return {
      limitCard: this.toCardInput(card, shared.limitPaise),
      outstandingPaise,
      limitOutstandingPaise,
      otherCards: shared.cards,
    };
  }

  async computeCardFinancials(card: Card, utilisationWarnPercent: number, client: DbClient = this.prisma): Promise<CardFinancials> {
    const { limitCard, outstandingPaise, limitOutstandingPaise, otherCards } = await this.getLimitUsage(card, undefined, client);
    const utilisation = calculateUtilisation(limitCard, limitOutstandingPaise);
    return {
      creditLimitPaise: limitCard.creditLimitPaise,
      outstandingPaise,
      availableCreditPaise: calculateAvailableCredit(limitCard, limitOutstandingPaise),
      utilisationPercent: Math.round(utilisation * 1000) / 10,
      isOverWarning: isOverWarningThreshold(utilisation, utilisationWarnPercent),
      sharedLimit: otherCards
        ? {
            otherCards: otherCards.map((c) => ({ id: c.id, name: c.name, bank: c.bank })),
            totalOutstandingPaise: limitOutstandingPaise,
          }
        : null,
    };
  }

  /**
   * Everything @swipe-smart/rules-engine's evaluateCard() needs for this
   * card as of `asOfDate`: its reward rules, cap groups, past accruals
   * (for cap usage), offers, past redemptions (for monthly-use counting)
   * and required-past-spend figures. A card with no linked CardProduct
   * gets empty rules/capGroups/offers -- it simply earns nothing and has
   * no offers, which is correct, not an error. Pass `client: tx` (and
   * lockCards/lockOffer beforehand) whenever this feeds a write -- see
   * the class doc.
   */
  async buildCardEvaluationInput(
    card: Card,
    asOfDate: IsoDate,
    opts?: { excludePurchaseId?: string },
    client: DbClient = this.prisma,
  ): Promise<CardEvaluationInput> {
    const { limitCard: cardInput, limitOutstandingPaise } = await this.getLimitUsage(card, opts, client);
    const availableCreditPaise = calculateAvailableCredit(cardInput, limitOutstandingPaise);

    if (!card.productId) {
      return { card: cardInput, availableCreditPaise, rules: [], capGroups: [], accruals: [], offers: [], redemptions: [] };
    }

    const [ruleRows, capGroupRows, offerRows] = await Promise.all([
      client.rewardRule.findMany({ where: { productId: card.productId } }),
      client.capGroup.findMany({
        where: { productId: card.productId },
        include: { limitChanges: { where: { validFrom: { lte: new Date(asOfDate) } }, orderBy: { validFrom: 'desc' }, take: 1 } },
      }),
      client.offer.findMany({ where: { productId: card.productId } }),
    ]);

    const ruleIds = ruleRows.map((r) => r.id);
    const purchaseExclusion = opts?.excludePurchaseId ? { purchaseId: { not: opts.excludePurchaseId } } : {};
    const accrualRows = ruleIds.length
      ? await client.rewardAccrual.findMany({
          where: { ruleId: { in: ruleIds }, transaction: { cardId: card.id, ...purchaseExclusion } },
          include: { transaction: { include: { purchase: { select: { date: true } } } } },
        })
      : [];

    const offerIds = offerRows.map((o) => o.id);
    const redemptionRows = offerIds.length
      ? await client.offerRedemption.findMany({
          // Built-in products are shared, so only this user's own uses count.
          where: {
            offerId: { in: offerIds },
            purchase: { transactions: { some: { card: { userId: card.userId } } } },
            ...(opts?.excludePurchaseId && { purchaseId: { not: opts.excludePurchaseId } }),
          },
          include: { purchase: { select: { date: true } } },
        })
      : [];

    const pastSpendByOfferId: Record<string, number> = {};
    for (const offer of offerRows) {
      if (offer.requiredPastSpendPaise !== null && offer.requiredPastMonths !== null) {
        pastSpendByOfferId[offer.id] = await this.computePastSpend(
          card.id,
          asOfDate,
          offer.requiredPastMonths,
          opts?.excludePurchaseId,
          client,
        );
      }
    }

    const rules = ruleRows.map(toRuleInput);
    const capGroups: CapGroupInput[] = capGroupRows.map((g) => ({
      id: g.id,
      productId: g.productId,
      limit: g.limitChanges[0]?.limit ?? g.limit,
      unit: g.unit,
      period: g.period,
    }));
    const offers: OfferInput[] = offerRows.map((o) => ({
      id: o.id,
      productId: o.productId,
      merchantId: o.merchantId,
      title: o.title,
      discountType: o.discountType,
      discountValue: o.discountValue,
      maxDiscountPaise: o.maxDiscountPaise,
      minSpendPaise: o.minSpendPaise,
      usesPerMonth: o.usesPerMonth,
      requiredPastSpendPaise: o.requiredPastSpendPaise,
      requiredPastMonths: o.requiredPastMonths,
      validFrom: toIsoDate(o.validFrom),
      validTo: o.validTo ? toIsoDate(o.validTo) : null,
    }));
    const accruals: AccrualRecord[] = accrualRows.map((a) => ({
      cardId: card.id,
      ruleId: a.ruleId,
      purchaseDate: toIsoDate(a.transaction.purchase.date),
      pointsEarned: a.pointsEarned,
      cashbackPaise: a.cashbackPaise,
      reversedPointsEarned: a.reversedPointsEarned,
      reversedCashbackPaise: a.reversedCashbackPaise,
    }));
    // A use of any version of an offer counts for all of them, so changing an
    // offer mid-month never hands out its monthly uses again.
    const seriesOf = new Map(offerRows.map((o) => [o.id, o.seriesId ?? o.id]));
    const redemptions: RedemptionRecord[] = redemptionRows.flatMap((r) =>
      offerRows
        .filter((o) => seriesOf.get(o.id) === seriesOf.get(r.offerId))
        .map((o) => ({
          offerId: o.id,
          purchaseDate: toIsoDate(r.purchase.date),
          reversedAt: r.reversedAt ? toIsoDate(r.reversedAt) : null,
        })),
    );

    return { card: cardInput, availableCreditPaise, rules, capGroups, accruals, offers, redemptions, pastSpendByOfferId };
  }

  /** Most recent PointValue.paisePerPoint for a product as of a given date, or 0 if none exists yet. */
  async latestPointValuePaise(productId: string, asOfDate: IsoDate, client: DbClient = this.prisma): Promise<number> {
    const row = await client.pointValue.findFirst({
      where: { productId, validFrom: { lte: new Date(asOfDate) } },
      orderBy: { validFrom: 'desc' },
    });
    return row?.paisePerPoint ?? 0;
  }

  /** True if any transaction leg of this purchase already has a refund recorded. */
  async purchaseHasRefunds(purchaseId: string, client: DbClient = this.prisma): Promise<boolean> {
    const count = await client.refund.count({ where: { transaction: { purchaseId } } });
    return count > 0;
  }

  /** Sum of this card's spend (by Purchase.date) in the `months` before `asOfDate`, exclusive of asOfDate itself. */
  private async computePastSpend(
    cardId: string,
    asOfDate: IsoDate,
    months: number,
    excludePurchaseId: string | undefined,
    client: DbClient,
  ): Promise<number> {
    const end = new Date(`${asOfDate}T00:00:00.000Z`);
    const start = new Date(end);
    start.setUTCMonth(start.getUTCMonth() - months);

    const transactions = await client.transaction.findMany({
      where: {
        cardId,
        ...(excludePurchaseId && { purchaseId: { not: excludePurchaseId } }),
        purchase: { date: { gte: start, lt: end } },
      },
      select: { amountPaise: true },
    });
    return transactions.reduce((sum, t) => sum + t.amountPaise, 0);
  }
}
