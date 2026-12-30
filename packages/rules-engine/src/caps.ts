import { nextDueDate } from './billing';
import { assertIsoDate } from './dates';
import type { AccrualRecord, CapGroupInput, IsoDate, PurchaseContext, RewardRuleInput } from './types';

/** Ceiling division for non-negative integers, without a floating-point Math.ceil(a/b). */
function ceilDiv(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.floor((numerator + denominator - 1) / denominator);
}

/**
 * True if a rule's validity window and match conditions apply to this
 * purchase. Every date involved is asserted to be a real "YYYY-MM-DD"
 * string first -- see audit finding A1: a native Date leaking in here
 * would otherwise silently miscompare instead of throwing.
 */
export function ruleMatches(rule: RewardRuleInput, ctx: PurchaseContext): boolean {
  assertIsoDate(ctx.date, 'ruleMatches: ctx.date');
  assertIsoDate(rule.validFrom, 'ruleMatches: rule.validFrom');
  if (rule.validTo !== null) assertIsoDate(rule.validTo, 'ruleMatches: rule.validTo');
  if (rule.validFrom > ctx.date) return false;
  if (rule.validTo && rule.validTo < ctx.date) return false;
  if (rule.channel && rule.channel !== ctx.channel) return false;
  if (rule.merchantId) return rule.merchantId === ctx.merchantId;
  if (rule.categoryId) return rule.categoryId === ctx.categoryId;
  return true; // catch-all: no merchant, no category
}

/**
 * Picks the one rule that applies to a purchase on a given card product.
 * EXCLUDE always overrides EARN when both match, regardless of priority --
 * an exclusion is definitional ("this never earns"), not a competing rate.
 * Among same-kind matches, lower `priority` wins; a genuine tie (equal
 * priority) is a data-authoring error the seed/admin step should reject,
 * not something this function tries to resolve.
 */
export function selectRule(rules: readonly RewardRuleInput[], ctx: PurchaseContext): RewardRuleInput | null {
  const matching = rules.filter((r) => ruleMatches(r, ctx));
  if (matching.length === 0) return null;

  const excludes = matching.filter((r) => r.kind === 'EXCLUDE');
  if (excludes.length > 0) {
    return [...excludes].sort((a, b) => a.priority - b.priority)[0];
  }

  const earns = matching.filter((r) => r.kind === 'EARN');
  if (earns.length === 0) return null;
  return [...earns].sort((a, b) => a.priority - b.priority)[0];
}

export interface EarningResult {
  pointsEarned: number;
  cashbackPaise: number;
  /** Human-readable explanation for the "best card with reason" feature. Not persisted. */
  breakdown: string;
}

/**
 * Computes points or cashback earned for one transaction leg against a
 * rule (never both -- exactly one of pointsEarned/cashbackPaise is ever
 * non-zero, matching RewardAccrual's POINTS-xor-CASHBACK CHECK
 * constraint), splitting the amount across the capped rate and the
 * after-cap rate if the leg itself straddles the cap boundary.
 *
 * CASHBACK's after-cap rate (`rule.afterCapBps`) defaults to 0 (earns
 * nothing after the cap, this project's original behavior) but is
 * explicit per rule rather than hardcoded, since banks are not assumed to
 * share one cap interpretation -- see CLAUDE.md's cashback-cap note.
 */
export function computeEarning(rule: RewardRuleInput, amountPaise: number, capRemainingBefore: number | null): EarningResult {
  if (rule.kind === 'EXCLUDE') {
    return { pointsEarned: 0, cashbackPaise: 0, breakdown: 'excluded category/merchant: no reward' };
  }

  if (rule.rewardType === 'CASHBACK') {
    // Basis points of the amount itself -- cashback is a percentage of
    // spend, not a per-unit rate like POINTS' perAmountPaise/points pair.
    const fullCashbackPaise = Math.floor((amountPaise * rule.cashbackBps) / 10000);
    const bpsLabel = `${(rule.cashbackBps / 100).toFixed(2)}%`;

    if (!rule.capGroupId || capRemainingBefore === null) {
      return { pointsEarned: 0, cashbackPaise: fullCashbackPaise, breakdown: `${bpsLabel} cashback (no cap)` };
    }

    if (fullCashbackPaise <= capRemainingBefore) {
      return { pointsEarned: 0, cashbackPaise: fullCashbackPaise, breakdown: `${bpsLabel} cashback (within cap)` };
    }

    // The leg straddles the cap boundary. amountAtFullRatePaise is the
    // smallest spend that, at the full rate, earns at least
    // capRemainingBefore -- found by integer ceiling division of the
    // forward earning formula, never a floor-based inverse (audit finding
    // M1: a floor-based inverse can understate this threshold, which
    // overstates the after-cap remainder below and overcredits by a few
    // paise). cappedPortionPaise re-applies the forward formula and is
    // additionally clamped to capRemainingBefore as a safety net for an
    // out-of-range cashbackBps. The rest of amountPaise earns at
    // afterCapBps (0 unless the rule sets otherwise).
    const amountAtFullRatePaise = rule.cashbackBps > 0 ? ceilDiv(capRemainingBefore * 10000, rule.cashbackBps) : 0;
    const cappedPortionPaise = Math.min(capRemainingBefore, Math.floor((amountAtFullRatePaise * rule.cashbackBps) / 10000));
    const remainderPaise = Math.max(0, amountPaise - amountAtFullRatePaise);
    const afterCapPaise = Math.floor((remainderPaise * rule.afterCapBps) / 10000);
    const cashbackPaise = cappedPortionPaise + afterCapPaise;
    const afterCapLabel = `${(rule.afterCapBps / 100).toFixed(2)}%`;
    const breakdown =
      rule.afterCapBps > 0
        ? `${bpsLabel} cashback capped at ${cappedPortionPaise} paise (cap reached) + ${afterCapPaise} paise at ${afterCapLabel} (after cap)`
        : `${bpsLabel} cashback capped at ${cappedPortionPaise} paise of ${fullCashbackPaise} paise earned (cap reached, nothing after)`;
    return { pointsEarned: 0, cashbackPaise, breakdown };
  }

  const unitsAll = Math.floor(amountPaise / rule.perAmountPaise);

  if (!rule.capGroupId || capRemainingBefore === null) {
    const points = unitsAll * rule.points;
    return { pointsEarned: points, cashbackPaise: 0, breakdown: `${unitsAll} unit(s) at ${rule.points} pts (no cap)` };
  }

  const pointsAtFullRate = unitsAll * rule.points;
  if (pointsAtFullRate <= capRemainingBefore) {
    return { pointsEarned: pointsAtFullRate, cashbackPaise: 0, breakdown: `${unitsAll} unit(s) at ${rule.points} pts (within cap)` };
  }

  const unitsWithinCap = rule.points > 0 ? Math.floor(capRemainingBefore / rule.points) : 0;
  const remainderUnits = unitsAll - unitsWithinCap;
  const points = unitsWithinCap * rule.points + remainderUnits * rule.afterCapPoints;
  return {
    pointsEarned: points,
    cashbackPaise: 0,
    breakdown: `${unitsWithinCap} unit(s) at ${rule.points} pts (capped) + ${remainderUnits} unit(s) at ${rule.afterCapPoints} pts (after cap)`,
  };
}

/**
 * Identifies the cap period containing `date`. A statement cycle is named by
 * the bill it ends up on: spending on the billing day itself counts towards
 * that day's bill.
 */
function periodKey(date: IsoDate, period: 'CALENDAR_MONTH' | 'STATEMENT_CYCLE', billingDay: number | undefined): IsoDate {
  assertIsoDate(date, 'cap period: date');
  if (period === 'CALENDAR_MONTH') return date.slice(0, 7);
  if (billingDay === undefined) throw new Error('a STATEMENT_CYCLE cap needs the card\'s billing day');
  return nextDueDate(billingDay, date);
}

/**
 * Sum already used of one card's cap group in the period containing
 * `asOfDate`, in the cap group's own unit (POINTS sums pointsEarned,
 * PAISE sums cashbackPaise -- a cap group is only ever consulted by rules
 * that share its unit, since a rule's capGroupId is set by whoever
 * authors the catalogue data). Always keyed by each accrual's
 * purchaseDate (i.e. Purchase.date) -- never by when the entry was logged
 * -- so a backdated transaction consumes the correct month's cap. Nets
 * out any reversed-by-refund amount, so a refunded purchase frees up cap
 * room for the rest of the period, exactly like it frees up credit limit.
 */
export function capUsed(
  accruals: readonly AccrualRecord[],
  rulesById: ReadonlyMap<string, RewardRuleInput>,
  capGroup: CapGroupInput,
  cardId: string,
  asOfDate: IsoDate,
  billingDay?: number,
): number {
  const currentPeriod = periodKey(asOfDate, capGroup.period, billingDay);
  return accruals
    .filter((a) => {
      if (a.cardId !== cardId) return false;
      if (!a.ruleId) return false;
      const rule = rulesById.get(a.ruleId);
      if (!rule || rule.capGroupId !== capGroup.id) return false;
      return periodKey(a.purchaseDate, capGroup.period, billingDay) === currentPeriod;
    })
    .reduce((total, a) => {
      const net =
        capGroup.unit === 'PAISE'
          ? (a.cashbackPaise ?? 0) - a.reversedCashbackPaise
          : (a.pointsEarned ?? 0) - a.reversedPointsEarned;
      return total + Math.max(0, net);
    }, 0);
}

export function capRemaining(capGroup: CapGroupInput, used: number): number {
  return Math.max(0, capGroup.limit - used);
}
