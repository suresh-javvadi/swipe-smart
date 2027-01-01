import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  bestCardIds,
  betterOffersElsewhere,
  calculateDiscount,
  capRemaining,
  capUsed,
  computeEarning,
  estimatedValuePaise,
  evaluateCard,
  isOfferEligible,
  longestRepaymentCardIds,
  offerBlocker,
  rankCards,
  repaymentPeriod,
  selectRule,
  suggestSplit,
  toIsoDate,
  type CardEvaluationInput,
  type CardRecommendation,
  type OfferBlocker,
  type RepaymentPeriod,
  type ShopOffer,
} from '@swipe-smart/rules-engine';
import type { Card } from '../generated/prisma/client';
import { Prisma } from '../generated/prisma/client';
import { readSnapshot } from '../common/locked-transaction';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from '../transactions/transactions.service';
import { CurrentUserService } from '../users/current-user.service';
import { RecommendPurchaseDto } from './dto/recommend-purchase.dto';
import { UpsertPurchaseDto } from './dto/upsert-purchase.dto';

export interface RankedRecommendation extends CardRecommendation {
  cardName: string;
  bank: string;
  estimatedValuePaise: number;
}

export interface RecommendationResult {
  recommendations: RankedRecommendation[];
  splitSuggestion: { cardId: string; amountPaise: number }[] | null;
  /** Shops selling the same kind of thing where a card offer beats the best recommendation. */
  otherShops: (ShopOffer & { merchantName: string; cardName: string; bank: string })[];
  /** Offers running now that this purchase can't use, and why. */
  blockedOffers: BlockedOffer[];
  /** When each card's bill for this purchase is due, by card id. Empty for a past purchase. */
  repayments: Record<string, RepaymentPeriod>;
  /** Every card tied for the most savings and, among those, the most days to repay. */
  bestCardIds: string[];
  /** Informational only: the cards that can pay this and give the most days to repay it. */
  longestRepaymentCardIds: string[];
}

export interface BlockedOffer {
  offerId: string;
  title: string;
  merchantName: string;
  cardName: string;
  blocker: OfferBlocker;
}

const MAX_OTHER_SHOPS = 3;

/** Today where the cards are used, whatever time zone the server runs in. */
function todayInIndia(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

// How long a write transaction will wait to acquire a Card/Offer/Purchase
// row lock before giving up (see CLAUDE.md's concurrency note). Kept well
// under the overall transaction timeout below so a losing request fails
// with a clear, retryable 409 instead of the whole transaction timing out
// first with a less specific error.
const LOCK_TIMEOUT_SQL = Prisma.sql`SET LOCAL lock_timeout = '5s'`;
const TRANSACTION_OPTIONS = { timeout: 10_000, maxWait: 5_000 };

@Injectable()
export class PurchasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly currentUser: CurrentUserService,
    private readonly transactions: TransactionsService,
  ) {}

  /**
   * Read-only: evaluates every one of the user's active cards against a
   * hypothetical purchase and ranks them via @swipe-smart/rules-engine.
   * Never creates a Purchase or Transaction -- this method contains no
   * write call at all, so it needs none of create/update's locking: two
   * concurrent recommendations can't corrupt anything because neither
   * one writes. It reads one snapshot so all cards are compared as of the
   * same moment.
   */
  async recommend(dto: RecommendPurchaseDto): Promise<RecommendationResult> {
    const userId = await this.currentUser.getCurrentUserId();
    await this.assertCategoryExists(dto.categoryId);
    if (dto.merchantId) await this.assertMerchantExists(dto.merchantId);

    return readSnapshot(this.prisma, (tx) => this.rankAllCards(tx, dto, userId));
  }

  private async rankAllCards(tx: Prisma.TransactionClient, dto: RecommendPurchaseDto, userId: string): Promise<RecommendationResult> {
    // By name, so equally good cards are listed in a predictable order.
    const cards = await tx.card.findMany({ where: { userId, archivedAt: null }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    const ctx = { merchantId: dto.merchantId ?? null, categoryId: dto.categoryId, channel: dto.channel, date: dto.date };

    const pointValuePaiseByCardId: Record<string, number> = {};
    const availableCreditByCardId: Record<string, number> = {};
    const recommendations: RankedRecommendation[] = [];
    const evalInputs: CardEvaluationInput[] = [];
    const isPastPurchase = dto.date < todayInIndia();
    const repayments: Record<string, RepaymentPeriod> = {};

    for (const card of cards) {
      // Audit finding H1: never recommend (or include in a split) a card
      // for a purchase date before it was opened -- same rule create/update
      // enforce in loadAndValidateCards.
      const cardOpeningDate = toIsoDate(card.openingDate);
      if (dto.date < cardOpeningDate) {
        availableCreditByCardId[card.id] = 0;
        recommendations.push({
          cardId: card.id,
          canAfford: false,
          pointsEarned: 0,
          cashbackPaise: 0,
          discountPaise: 0,
          offer: null,
          payablePaise: dto.amountPaise,
          reason: `skipped: this card was opened on ${cardOpeningDate}, after the purchase date ${dto.date}`,
          cardName: card.name,
          bank: card.bank,
          estimatedValuePaise: 0,
        });
        continue;
      }

      if (!isPastPurchase) repayments[card.id] = repaymentPeriod(card, dto.date);
      const evalInput = await this.transactions.buildCardEvaluationInput(card, dto.date, { excludePurchaseId: dto.excludePurchaseId }, tx);
      evalInputs.push(evalInput);
      availableCreditByCardId[card.id] = evalInput.availableCreditPaise;
      if (card.productId) {
        pointValuePaiseByCardId[card.id] = await this.transactions.latestPointValuePaise(card.productId, dto.date, tx);
      }
      const rec = evaluateCard(evalInput, ctx, dto.amountPaise);
      recommendations.push({
        ...rec,
        cardName: card.name,
        bank: card.bank,
        estimatedValuePaise: estimatedValuePaise(rec, pointValuePaiseByCardId[card.id]),
      });
    }

    const repaymentDays = Object.fromEntries(Object.entries(repayments).map(([cardId, { days }]) => [cardId, days]));
    const ranked = rankCards(recommendations, pointValuePaiseByCardId, repaymentDays) as RankedRecommendation[];

    let splitSuggestion: { cardId: string; amountPaise: number }[] | null = null;
    if (!ranked[0]?.canAfford) {
      splitSuggestion = suggestSplit(
        cards.map((c) => ({ cardId: c.id, availableCreditPaise: availableCreditByCardId[c.id], sharedLimitId: c.sharedLimitId })),
        dto.amountPaise,
      );
    }

    // Offers belong to one shop, so picking only "Mobile Recharge" or a
    // different shop would hide them: look at the shops of this category too.
    const offerShopIds = [...new Set(evalInputs.flatMap((input) => input.offers.map((o) => o.merchantId)))];
    const shops = offerShopIds.length
      ? await tx.merchant.findMany({
          where: { id: { in: offerShopIds }, OR: [{ id: ctx.merchantId ?? '' }, ...(dto.channel === 'ONLINE' ? [{ defaultCategoryId: dto.categoryId }] : [])] },
          select: { id: true, name: true },
        })
      : [];
    const shopNames = new Map(shops.map((shop) => [shop.id, shop.name]));
    const cardsById = new Map(cards.map((card) => [card.id, card]));

    const otherShops = betterOffersElsewhere(
      evalInputs,
      ctx,
      dto.amountPaise,
      shops.map((shop) => shop.id),
      ranked[0]?.estimatedValuePaise ?? 0,
      pointValuePaiseByCardId,
      repaymentDays,
    )
      .slice(0, MAX_OTHER_SHOPS)
      .map((option) => {
        const { name, bank } = cardsById.get(option.cardId)!;
        return { ...option, merchantName: shopNames.get(option.merchantId)!, cardName: name, bank };
      });

    const blockedOffers = evalInputs.flatMap((input) =>
      input.offers.flatMap((offer): BlockedOffer[] => {
        const merchantName = shopNames.get(offer.merchantId);
        if (!merchantName) return [];
        const blocker = offerBlocker(
          offer,
          { orderValuePaise: dto.amountPaise, pastSpendPaise: input.pastSpendByOfferId?.[offer.id] ?? 0, date: dto.date },
          input.redemptions,
        );
        return blocker ? [{ offerId: offer.id, title: offer.title, merchantName, cardName: cardsById.get(input.card.id)!.name, blocker }] : [];
      }),
    );

    return {
      recommendations: ranked,
      splitSuggestion,
      otherShops,
      blockedOffers,
      repayments,
      bestCardIds: bestCardIds(ranked, pointValuePaiseByCardId, repaymentDays),
      longestRepaymentCardIds: longestRepaymentCardIds(ranked, repaymentDays),
    };
  }

  async create(dto: UpsertPurchaseDto) {
    const userId = await this.currentUser.getCurrentUserId();
    this.validateShape(dto);
    await this.assertCategoryExists(dto.categoryId);
    if (dto.merchantId) await this.assertMerchantExists(dto.merchantId);

    return this.runLocked(async (tx) => {
      const cardIds = dto.legs.map((leg) => leg.cardId);
      await this.transactions.lockCards(tx, cardIds, userId);
      await this.transactions.lockCatalogue(tx, cardIds, userId);
      if (dto.offerId) await this.transactions.lockOffer(tx, dto.offerId, userId);

      const cardsById = await this.loadAndValidateCards(tx, dto, userId);

      const purchase = await tx.purchase.create({
        data: {
          merchantId: dto.merchantId ?? null,
          categoryId: dto.categoryId,
          channel: dto.channel,
          date: new Date(dto.date),
          totalAmountPaise: dto.totalAmountPaise,
          note: dto.note ?? null,
          source: 'MANUAL',
        },
      });

      await this.writeLegsAndRewards(tx, purchase.id, dto, cardsById);
      return this.findOneForUser(purchase.id, userId, tx);
    });
  }

  async findAll() {
    const userId = await this.currentUser.getCurrentUserId();
    const purchases = await this.prisma.purchase.findMany({
      where: { transactions: { some: { card: { userId } } } },
      orderBy: { date: 'desc' },
      include: this.detailInclude(),
    });
    return purchases.map((p) => this.toDetail(p));
  }

  async findOne(id: string) {
    const userId = await this.currentUser.getCurrentUserId();
    return this.findOneForUser(id, userId, this.prisma);
  }

  async update(id: string, dto: UpsertPurchaseDto) {
    const userId = await this.currentUser.getCurrentUserId();
    this.validateShape(dto);
    await this.assertCategoryExists(dto.categoryId);
    if (dto.merchantId) await this.assertMerchantExists(dto.merchantId);

    return this.runLocked(async (tx) => {
      // Lock the Purchase itself first (fixed global order: Purchase,
      // then Cards, then Offer) so a concurrent edit/delete of this same
      // purchase can never deadlock against this one.
      await this.transactions.lockPurchase(tx, id, userId);

      const existing = await tx.purchase.findFirst({ where: { id, transactions: { some: { card: { userId } } } } });
      if (!existing) throw new NotFoundException('Purchase not found');

      if (await this.transactions.purchaseHasRefunds(id, tx)) {
        throw new ConflictException('Cannot edit a purchase that already has a refund recorded against it');
      }

      const cardIds = dto.legs.map((leg) => leg.cardId);
      await this.transactions.lockCards(tx, cardIds, userId);
      await this.transactions.lockCatalogue(tx, cardIds, userId);
      if (dto.offerId) await this.transactions.lockOffer(tx, dto.offerId, userId);

      const cardsById = await this.loadAndValidateCards(tx, dto, userId, id);

      // Complete replacement set, never patched leg-by-leg (CLAUDE.md).
      // Deleting the old Transactions cascades their RewardAccrual rows;
      // any Refund would have blocked us above, so no history is lost.
      await tx.transaction.deleteMany({ where: { purchaseId: id } });
      await tx.offerRedemption.deleteMany({ where: { purchaseId: id } });
      await tx.purchase.update({
        where: { id },
        data: {
          merchantId: dto.merchantId ?? null,
          categoryId: dto.categoryId,
          channel: dto.channel,
          date: new Date(dto.date),
          totalAmountPaise: dto.totalAmountPaise,
          note: dto.note ?? null,
        },
      });

      await this.writeLegsAndRewards(tx, id, dto, cardsById, { excludePurchaseId: id });
      return this.findOneForUser(id, userId, tx);
    });
  }

  async remove(id: string): Promise<void> {
    const userId = await this.currentUser.getCurrentUserId();

    await this.runLocked(async (tx) => {
      await this.transactions.lockPurchase(tx, id, userId);

      const existing = await tx.purchase.findFirst({ where: { id, transactions: { some: { card: { userId } } } } });
      if (!existing) throw new NotFoundException('Purchase not found');

      if (await this.transactions.purchaseHasRefunds(id, tx)) {
        throw new ConflictException(
          'Cannot delete a purchase that already has a refund recorded against it; it preserves financial history',
        );
      }

      try {
        await tx.purchase.delete({ where: { id } });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
          throw new ConflictException(
            'Cannot delete a purchase that already has a refund recorded against it; it preserves financial history',
          );
        }
        throw err;
      }
    });
  }

  // ---------- concurrency ----------

  /**
   * Runs `fn` inside one interactive transaction, all of whose reads and
   * writes must go through the `tx` it is given -- never `this.prisma` --
   * so every financial read `fn` makes is consistent with the write it
   * guards. Before `fn` runs, the caller is expected to have acquired the
   * row locks (lockCards/lockOffer/lockPurchase) that make that
   * consistency meaningful under real concurrent requests; see CLAUDE.md
   * for why row locking was chosen over Serializable-with-retry.
   *
   * A lock that can't be acquired within LOCK_TIMEOUT_SQL surfaces here
   * as Postgres error 55P03, which Prisma wraps as P2010 -- translated to
   * a 409 so the client knows to retry, rather than hanging indefinitely
   * or crashing with a raw database error.
   */
  private async runLocked<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw(LOCK_TIMEOUT_SQL);
        return fn(tx);
      }, TRANSACTION_OPTIONS);
    } catch (err) {
      if (this.isLockTimeoutError(err)) {
        throw new ConflictException('One of these cards or this offer is busy with another request right now. Please try again.');
      }
      throw err;
    }
  }

  private isLockTimeoutError(err: unknown): boolean {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2010') return false;
    return JSON.stringify(err.meta ?? {}).includes('55P03');
  }

  // ---------- shared internals ----------

  private async assertCategoryExists(categoryId: string): Promise<void> {
    const category = await this.prisma.category.findUnique({ where: { id: categoryId } });
    if (!category) throw new BadRequestException(`No category with id "${categoryId}"`);
  }

  private async assertMerchantExists(merchantId: string): Promise<void> {
    const merchant = await this.prisma.merchant.findUnique({ where: { id: merchantId } });
    if (!merchant) throw new BadRequestException(`No merchant with id "${merchantId}"`);
  }

  /** Pure, DB-free checks: cheap enough to run before even opening a transaction or acquiring any lock. */
  private validateShape(dto: UpsertPurchaseDto): void {
    const legSum = dto.legs.reduce((sum, leg) => sum + leg.amountPaise, 0);
    if (legSum !== dto.totalAmountPaise) {
      throw new BadRequestException(`Sum of transaction legs (${legSum}) must equal totalAmountPaise (${dto.totalAmountPaise})`);
    }

    if (dto.offerId && dto.orderValuePaise === undefined) {
      throw new BadRequestException('orderValuePaise (the price before the discount) is required with offerId');
    }

    const cardIds = dto.legs.map((leg) => leg.cardId);
    if (new Set(cardIds).size !== cardIds.length) {
      throw new BadRequestException("Each card may only appear once in a purchase's legs; combine the amount into a single leg instead");
    }
  }

  /**
   * Validates every invariant that needs a (now row-locked) DB read:
   * every card belongs to the current user, every leg fits within its
   * card's available credit, and (if given) the chosen offer is actually
   * eligible. Nothing is written here. Returns the loaded cards, keyed by
   * id, for reuse by the write phase. Must run inside the same
   * transaction (and after the same locks) as the write that follows it
   * -- see runLocked's doc.
   */
  private async loadAndValidateCards(
    tx: Prisma.TransactionClient,
    dto: UpsertPurchaseDto,
    userId: string,
    excludePurchaseId?: string,
  ): Promise<Map<string, Card>> {
    const cardIds = dto.legs.map((leg) => leg.cardId);

    // Audit finding H2: excludes an archived card the same way recommend()
    // already does, so it falls into the same "not found or not owned"
    // rejection below rather than silently accepting new activity against
    // a card the user has retired. Archived cards remain visible to every
    // read path (history, refunds, card payments) -- only new Purchase
    // writes are blocked here.
    const cardRows = await tx.card.findMany({ where: { id: { in: cardIds }, archivedAt: null } });
    const cardsById = new Map(cardRows.map((c) => [c.id, c]));
    const notOwned = cardIds.filter((id) => cardsById.get(id)?.userId !== userId);
    if (notOwned.length > 0) {
      throw new BadRequestException(`Card(s) not found, not owned by the current user, or archived: ${notOwned.join(', ')}`);
    }

    // Audit finding H1: a purchase dated before a card's openingDate would
    // otherwise be silently excluded from that card's outstanding balance
    // (calculateOutstanding only counts activity on/after openingDate)
    // while still earning full rewards and consuming cap room -- a real
    // credit-limit bypass. Reject it outright instead.
    for (const leg of dto.legs) {
      const card = cardsById.get(leg.cardId)!;
      const cardOpeningDate = toIsoDate(card.openingDate);
      if (dto.date < cardOpeningDate) {
        throw new BadRequestException(
          `Purchase date ${dto.date} is before card "${card.name}"'s opening date ${cardOpeningDate}`,
        );
      }
    }

    // Legs on cards sharing one limit are checked together: each could fit
    // on its own while their sum overspends the limit.
    const legTotalByLimit = new Map<string, number>();
    for (const leg of dto.legs) {
      const card = cardsById.get(leg.cardId)!;
      const limitKey = card.sharedLimitId ?? card.id;
      const legTotal = (legTotalByLimit.get(limitKey) ?? 0) + leg.amountPaise;
      legTotalByLimit.set(limitKey, legTotal);
      const availableCreditPaise = await this.transactions.computeAvailableCredit(card, { excludePurchaseId }, tx);
      if (legTotal > availableCreditPaise) {
        throw new BadRequestException(
          `Card "${card.name}" has only ${availableCreditPaise} paise available credit, which is less than the ${legTotal} paise allocated to ${legTotal === leg.amountPaise ? 'it' : 'the cards sharing its limit'}`,
        );
      }
    }

    if (dto.offerId) {
      await this.validateOffer(tx, dto, dto.offerId, cardsById, excludePurchaseId);
    }

    return cardsById;
  }

  private async validateOffer(
    tx: Prisma.TransactionClient,
    dto: UpsertPurchaseDto,
    offerId: string,
    cardsById: Map<string, Card>,
    excludePurchaseId?: string,
  ): Promise<void> {
    const offer = await tx.offer.findUnique({ where: { id: offerId } });
    if (!offer) throw new BadRequestException(`No offer with id "${offerId}"`);

    const matchingCard = [...cardsById.values()].find((c) => c.productId === offer.productId);
    if (!matchingCard) {
      throw new BadRequestException(`Offer "${offer.title}" does not apply to any card product used in this purchase`);
    }

    const evalInput = await this.transactions.buildCardEvaluationInput(matchingCard, dto.date, { excludePurchaseId }, tx);
    const offerInput = evalInput.offers.find((o) => o.id === offerId);
    if (!offerInput) throw new BadRequestException(`Offer "${offer.title}" is not available for the chosen card`);

    const orderValuePaise = dto.orderValuePaise!; // validateShape requires it with offerId
    const pastSpend = evalInput.pastSpendByOfferId?.[offerId] ?? 0;
    const eligibility = isOfferEligible(
      offerInput,
      { merchantId: dto.merchantId ?? null, orderValuePaise, pastSpendPaise: pastSpend, date: dto.date },
      evalInput.redemptions,
    );
    if (!eligibility.eligible) {
      throw new BadRequestException(`Offer "${offer.title}" is not eligible: ${eligibility.reason}`);
    }

    // Rewards and credit use are calculated from the total, so it must be the discounted one.
    const paidPaise = orderValuePaise - calculateDiscount(offerInput, orderValuePaise);
    if (dto.totalAmountPaise !== paidPaise) {
      throw new BadRequestException(`With offer "${offer.title}" the amount paid should be ${paidPaise} paise, not ${dto.totalAmountPaise}`);
    }
  }

  /**
   * Writes Transaction legs, their RewardAccrual rows, and (if chosen)
   * the OfferRedemption. Runs inside the caller's locked transaction, so
   * a failure partway through rolls back everything already written here
   * too. Eligibility was already checked in loadAndValidateCards -- this
   * only (re-)computes the discount amount to store.
   */
  private async writeLegsAndRewards(
    tx: Prisma.TransactionClient,
    purchaseId: string,
    dto: UpsertPurchaseDto,
    cardsById: Map<string, Card>,
    opts?: { excludePurchaseId?: string },
  ): Promise<void> {
    const ctx = { merchantId: dto.merchantId ?? null, categoryId: dto.categoryId, channel: dto.channel, date: dto.date };

    for (const leg of dto.legs) {
      const transaction = await tx.transaction.create({ data: { purchaseId, cardId: leg.cardId, amountPaise: leg.amountPaise } });

      const card = cardsById.get(leg.cardId)!;
      if (!card.productId) continue; // no catalogue link -- nothing to earn

      const evalInput: CardEvaluationInput = await this.transactions.buildCardEvaluationInput(card, dto.date, opts, tx);
      const rule = selectRule(evalInput.rules, ctx);
      if (!rule || rule.kind === 'EXCLUDE') continue; // no matching rule, or an exclusion: no accrual row

      const capGroup = rule.capGroupId ? evalInput.capGroups.find((g) => g.id === rule.capGroupId) ?? null : null;
      const rulesById = new Map(evalInput.rules.map((r) => [r.id, r]));
      const capRemainingBefore = capGroup ? capRemaining(capGroup, capUsed(evalInput.accruals, rulesById, capGroup, card.id, dto.date, card.billingDay)) : null;
      const earning = computeEarning(rule, leg.amountPaise, capRemainingBefore);

      await tx.rewardAccrual.create({
        data: {
          transactionId: transaction.id,
          ruleId: rule.id,
          rewardType: rule.rewardType,
          pointsEarned: rule.rewardType === 'POINTS' ? earning.pointsEarned : null,
          cashbackPaise: rule.rewardType === 'CASHBACK' ? earning.cashbackPaise : null,
        },
      });
    }

    if (dto.offerId) {
      const offer = await tx.offer.findUniqueOrThrow({ where: { id: dto.offerId } });
      const discountPaise = calculateDiscount(
        {
          id: offer.id,
          productId: offer.productId,
          merchantId: offer.merchantId,
          title: offer.title,
          discountType: offer.discountType,
          discountValue: offer.discountValue,
          maxDiscountPaise: offer.maxDiscountPaise,
          minSpendPaise: offer.minSpendPaise,
          usesPerMonth: offer.usesPerMonth,
          requiredPastSpendPaise: offer.requiredPastSpendPaise,
          requiredPastMonths: offer.requiredPastMonths,
          validFrom: toIsoDate(offer.validFrom),
          validTo: offer.validTo ? toIsoDate(offer.validTo) : null,
        },
        dto.orderValuePaise!,
      );
      await tx.offerRedemption.create({ data: { purchaseId, offerId: dto.offerId, discountPaise } });
    }
  }

  private detailInclude() {
    return {
      transactions: { include: { card: { select: { id: true, name: true, bank: true } }, rewardAccrual: true } },
      offerRedemption: { include: { offer: { select: { id: true, title: true } } } },
      merchant: { select: { id: true, name: true } },
      category: { select: { id: true, name: true } },
    } satisfies Prisma.PurchaseInclude;
  }

  private toDetail(purchase: Prisma.PurchaseGetPayload<{ include: ReturnType<PurchasesService['detailInclude']> }>) {
    return {
      id: purchase.id,
      merchantId: purchase.merchantId,
      merchantName: purchase.merchant?.name ?? null,
      categoryId: purchase.categoryId,
      categoryName: purchase.category.name,
      channel: purchase.channel,
      date: toIsoDate(purchase.date),
      totalAmountPaise: purchase.totalAmountPaise,
      note: purchase.note,
      legs: purchase.transactions.map((t) => ({
        id: t.id,
        cardId: t.cardId,
        cardName: t.card.name,
        bank: t.card.bank,
        amountPaise: t.amountPaise,
        pointsEarned: t.rewardAccrual?.pointsEarned ?? null,
        cashbackPaise: t.rewardAccrual?.cashbackPaise ?? null,
      })),
      offer: purchase.offerRedemption
        ? {
            offerId: purchase.offerRedemption.offerId,
            title: purchase.offerRedemption.offer.title,
            discountPaise: purchase.offerRedemption.discountPaise,
          }
        : null,
    };
  }

  private async findOneForUser(id: string, userId: string, client: Prisma.TransactionClient | PrismaService) {
    const purchase = await client.purchase.findFirst({
      where: { id, transactions: { some: { card: { userId } } } },
      include: this.detailInclude(),
    });
    if (!purchase) throw new NotFoundException('Purchase not found');
    return this.toDetail(purchase);
  }
}
