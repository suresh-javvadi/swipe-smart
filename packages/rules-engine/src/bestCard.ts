import { capRemaining, capUsed, computeEarning, selectRule } from './caps';
import { calculateDiscount, isOfferEligible } from './offers';
import type {
  AccrualRecord,
  CapGroupInput,
  CardInput,
  IsoDate,
  OfferInput,
  PurchaseContext,
  RedemptionRecord,
  RewardRuleInput,
} from './types';

export interface CardEvaluationInput {
  card: CardInput;
  /** Pre-computed by the caller via limit.ts against this card's full transaction history. */
  availableCreditPaise: number;
  rules: readonly RewardRuleInput[];
  capGroups: readonly CapGroupInput[];
  accruals: readonly AccrualRecord[];
  offers: readonly OfferInput[];
  redemptions: readonly RedemptionRecord[];
  /** Spend in each offer's required-past-spend window, keyed by offer id. Omit or 0 if not needed. */
  pastSpendByOfferId?: Readonly<Record<string, number>>;
}

export interface CardRecommendation {
  cardId: string;
  canAfford: boolean;
  pointsEarned: number;
  cashbackPaise: number;
  discountPaise: number;
  reason: string;
}

function formatRupees(paise: number): string {
  return `Rs ${(paise / 100).toFixed(2)}`;
}

export function evaluateCard(input: CardEvaluationInput, ctx: PurchaseContext, amountPaise: number): CardRecommendation {
  const { card, availableCreditPaise, rules, capGroups, accruals, offers, redemptions, pastSpendByOfferId } = input;

  if (amountPaise > availableCreditPaise) {
    return {
      cardId: card.id,
      canAfford: false,
      pointsEarned: 0,
      cashbackPaise: 0,
      discountPaise: 0,
      reason: `skipped: needs ${formatRupees(amountPaise)} but only ${formatRupees(availableCreditPaise)} available`,
    };
  }

  const rule = selectRule(rules, ctx);
  let pointsEarned = 0;
  let cashbackPaise = 0;
  let earnReason = 'no matching reward rule';
  if (rule) {
    const capGroup = rule.capGroupId ? (capGroups.find((g) => g.id === rule.capGroupId) ?? null) : null;
    const rulesById = new Map(rules.map((r) => [r.id, r]));
    const remaining = capGroup ? capRemaining(capGroup, capUsed(accruals, rulesById, capGroup, card.id, ctx.date, card.billingDay)) : null;
    const earning = computeEarning(rule, amountPaise, remaining);
    pointsEarned = earning.pointsEarned;
    cashbackPaise = earning.cashbackPaise;
    earnReason = earning.breakdown;
  }

  // Audit finding A3: evaluate every offer for this merchant, not just the
  // first one in the array -- a merchant can have several offers, and the
  // first found is not necessarily eligible (expired, min-spend not met,
  // uses exhausted) or the best of the eligible ones.
  let discountPaise = 0;
  let offerReason = '';
  const eligibleOffers = offers
    .filter((o) => o.merchantId === ctx.merchantId)
    .map((o) => {
      const pastSpend = pastSpendByOfferId?.[o.id] ?? 0;
      const elig = isOfferEligible(
        o,
        { merchantId: ctx.merchantId, orderValuePaise: amountPaise, pastSpendPaise: pastSpend, date: ctx.date },
        redemptions,
      );
      return elig.eligible ? { offer: o, discountPaise: calculateDiscount(o, amountPaise) } : null;
    })
    .filter((x): x is { offer: OfferInput; discountPaise: number } => x !== null);

  if (eligibleOffers.length > 0) {
    const best = eligibleOffers.reduce((a, b) => (b.discountPaise > a.discountPaise ? b : a));
    discountPaise = best.discountPaise;
    offerReason = ` + ${formatRupees(discountPaise)} off (${best.offer.title})`;
  }

  return { cardId: card.id, canAfford: true, pointsEarned, cashbackPaise, discountPaise, reason: `${earnReason}${offerReason}` };
}

/**
 * Ranks every affordable card by estimated value (points treated as equal
 * weight to paise saved -- callers that want point-value-aware ranking
 * should convert pointsEarned using PointValue before comparing). Cards
 * that can't afford the purchase are returned last, in their given order,
 * so the caller can still show why each was skipped.
 */
export function rankCards(
  evaluations: readonly CardRecommendation[],
  pointValuePaiseByCardId: Readonly<Record<string, number>> = {},
): CardRecommendation[] {
  const affordable = evaluations.filter((e) => e.canAfford);
  const unaffordable = evaluations.filter((e) => !e.canAfford);

  const valueOf = (e: CardRecommendation) => e.pointsEarned * (pointValuePaiseByCardId[e.cardId] ?? 0) + e.cashbackPaise + e.discountPaise;

  const sorted = [...affordable].sort((a, b) => valueOf(b) - valueOf(a));
  return [...sorted, ...unaffordable];
}

export interface SplitAllocation {
  cardId: string;
  amountPaise: number;
}

export interface SplitCandidate {
  cardId: string;
  availableCreditPaise: number;
  /** Cards with the same id draw on one shared credit limit, so its room is only counted once. */
  sharedLimitId?: string | null;
}

/**
 * Greedily fills a purchase across cards with the most available credit
 * first. Returns null if even the combined available credit across all
 * cards can't cover the purchase.
 */
export function suggestSplit(cards: readonly SplitCandidate[], amountPaise: number): SplitAllocation[] | null {
  const sorted = [...cards].sort((a, b) => b.availableCreditPaise - a.availableCreditPaise);
  const takenBySharedLimit = new Map<string, number>();
  const allocations: SplitAllocation[] = [];
  let remaining = amountPaise;

  for (const c of sorted) {
    if (remaining <= 0) break;
    const alreadyTaken = c.sharedLimitId ? (takenBySharedLimit.get(c.sharedLimitId) ?? 0) : 0;
    const take = Math.min(Math.max(0, c.availableCreditPaise - alreadyTaken), remaining);
    if (take > 0) {
      allocations.push({ cardId: c.cardId, amountPaise: take });
      remaining -= take;
      if (c.sharedLimitId) takenBySharedLimit.set(c.sharedLimitId, alreadyTaken + take);
    }
  }

  return remaining > 0 ? null : allocations;
}

// re-exported for convenience so callers don't need a second import line
export type { IsoDate };
