import { Injectable } from '@nestjs/common';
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
import type { Card } from '../generated/prisma/client';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface CardFinancials {
  outstandingPaise: number;
  availableCreditPaise: number;
  utilisationPercent: number;
  isOverWarning: boolean;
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
   */
  async lockCards(tx: Prisma.TransactionClient, cardIds: readonly string[]): Promise<void> {
    const sorted = [...new Set(cardIds)].sort();
    if (sorted.length === 0) return;
    await tx.$queryRaw`SELECT id FROM "Card" WHERE id = ANY(${sorted}::text[]) ORDER BY id FOR UPDATE`;
  }

  /**
   * Row-locks one offer, inside the caller's transaction, before counting
   * its uses this month -- so a second concurrent redemption of the same
   * offer blocks until the first commits, instead of both reading "uses
   * so far" as the same (stale) number and both proceeding past the limit.
   */
  async lockOffer(tx: Prisma.TransactionClient, offerId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "Offer" WHERE id = ${offerId} FOR UPDATE`;
  }

  /** Row-locks one purchase, so a concurrent edit/delete of the very same purchase serializes instead of racing. */
  async lockPurchase(tx: Prisma.TransactionClient, purchaseId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "Purchase" WHERE id = ${purchaseId} FOR UPDATE`;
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

  toCardInput(card: Card): CardInput {
    return {
      id: card.id,
      creditLimitPaise: card.creditLimitPaise,
      openingOutstandingPaise: card.openingOutstandingPaise,
      openingDate: toIsoDate(card.openingDate),
    };
  }

  /**
   * Outstanding/available credit for a card, as of right now (no
   * hypothetical amount added). Pass `client: tx` (and lockCards(tx, ...)
   * beforehand) whenever this feeds a credit-limit decision that is about
   * to write -- see the class doc.
   */
  async computeAvailableCredit(card: Card, opts?: { excludePurchaseId?: string }, client: DbClient = this.prisma): Promise<number> {
    const cardInput = this.toCardInput(card);
    const activity = await this.getCardActivity(card.id, opts, client);
    const outstandingPaise = calculateOutstanding(cardInput, activity.transactions, activity.payments, activity.refunds);
    return calculateAvailableCredit(cardInput, outstandingPaise);
  }

  async computeCardFinancials(card: Card, utilisationWarnPercent: number, client: DbClient = this.prisma): Promise<CardFinancials> {
    const cardInput = this.toCardInput(card);
    const activity = await this.getCardActivity(card.id, undefined, client);
    const outstandingPaise = calculateOutstanding(cardInput, activity.transactions, activity.payments, activity.refunds);
    const availableCreditPaise = calculateAvailableCredit(cardInput, outstandingPaise);
    const utilisation = calculateUtilisation(cardInput, outstandingPaise);
    return {
      outstandingPaise,
      availableCreditPaise,
      utilisationPercent: Math.round(utilisation * 1000) / 10,
      isOverWarning: isOverWarningThreshold(utilisation, utilisationWarnPercent),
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
    const cardInput = this.toCardInput(card);
    const activity = await this.getCardActivity(card.id, opts, client);
    const outstandingPaise = calculateOutstanding(cardInput, activity.transactions, activity.payments, activity.refunds);
    const availableCreditPaise = calculateAvailableCredit(cardInput, outstandingPaise);

    if (!card.productId) {
      return { card: cardInput, availableCreditPaise, rules: [], capGroups: [], accruals: [], offers: [], redemptions: [] };
    }

    const [ruleRows, capGroupRows, offerRows] = await Promise.all([
      client.rewardRule.findMany({ where: { productId: card.productId } }),
      client.capGroup.findMany({ where: { productId: card.productId } }),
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
          where: { offerId: { in: offerIds }, ...(opts?.excludePurchaseId && { purchaseId: { not: opts.excludePurchaseId } }) },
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

    const rules: RewardRuleInput[] = ruleRows.map((r) => ({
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
    }));
    const capGroups: CapGroupInput[] = capGroupRows.map((g) => ({
      id: g.id,
      productId: g.productId,
      limit: g.limit,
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
    const redemptions: RedemptionRecord[] = redemptionRows.map((r) => ({
      offerId: r.offerId,
      purchaseDate: toIsoDate(r.purchase.date),
      reversedAt: r.reversedAt ? toIsoDate(r.reversedAt) : null,
    }));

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
