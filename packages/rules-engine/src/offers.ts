import { assertIsoDate } from './dates';
import type { IsoDate, OfferInput, Paise, RedemptionRecord } from './types';

export interface OfferContext {
  merchantId: string | null;
  /** The price before the discount. A Purchase stores what was paid, so this is its total plus the discount. */
  orderValuePaise: Paise;
  /** Spend in the `requiredPastMonths` window before `date`, if the offer needs it. */
  pastSpendPaise: Paise;
  date: IsoDate;
}

export interface OfferEligibility {
  eligible: boolean;
  reason?: string;
}

function isOfferValidOn(offer: OfferInput, date: IsoDate): boolean {
  assertIsoDate(date, 'isOfferValidOn: date');
  assertIsoDate(offer.validFrom, 'isOfferValidOn: offer.validFrom');
  if (offer.validTo !== null) assertIsoDate(offer.validTo, 'isOfferValidOn: offer.validTo');
  if (offer.validFrom > date) return false;
  if (offer.validTo && offer.validTo < date) return false;
  return true;
}

function periodKey(date: IsoDate): string {
  assertIsoDate(date, 'periodKey: date');
  return date.slice(0, 7); // "YYYY-MM" -- Phase 1 counts offer uses by calendar month only
}

export function usesThisMonth(offer: OfferInput, redemptions: readonly RedemptionRecord[], asOfDate: IsoDate): number {
  return redemptions.filter(
    (r) => r.offerId === offer.id && !r.reversedAt && periodKey(r.purchaseDate) === periodKey(asOfDate),
  ).length;
}

/** Never suggest an expired or not-yet-valid offer, per CLAUDE.md. */
export function isOfferEligible(
  offer: OfferInput,
  ctx: OfferContext,
  redemptions: readonly RedemptionRecord[],
): OfferEligibility {
  if (!isOfferValidOn(offer, ctx.date)) {
    return { eligible: false, reason: 'offer is expired or not yet valid on this date' };
  }
  if (offer.merchantId !== ctx.merchantId) {
    return { eligible: false, reason: 'offer does not apply to this merchant' };
  }
  if (ctx.orderValuePaise < offer.minSpendPaise) {
    return { eligible: false, reason: 'order value is below the offer\'s minimum spend' };
  }
  if (offer.usesPerMonth !== null && usesThisMonth(offer, redemptions, ctx.date) >= offer.usesPerMonth) {
    return { eligible: false, reason: 'monthly uses for this offer are exhausted' };
  }
  if (offer.requiredPastSpendPaise !== null && ctx.pastSpendPaise < offer.requiredPastSpendPaise) {
    return { eligible: false, reason: 'required past spend has not been met' };
  }
  return { eligible: true };
}

export type OfferBlocker =
  | { kind: 'MIN_SPEND'; missingPaise: Paise }
  | { kind: 'USED_UP'; usesPerMonth: number }
  | { kind: 'PAST_SPEND'; missingPaise: Paise; months: number };

/**
 * What stands between the user and an offer that is running on this date, or
 * null if nothing does or the offer isn't running. The one the user can do
 * least about comes first.
 */
export function offerBlocker(offer: OfferInput, ctx: Omit<OfferContext, 'merchantId'>, redemptions: readonly RedemptionRecord[]): OfferBlocker | null {
  if (!isOfferValidOn(offer, ctx.date)) return null;
  if (offer.usesPerMonth !== null && usesThisMonth(offer, redemptions, ctx.date) >= offer.usesPerMonth) {
    return { kind: 'USED_UP', usesPerMonth: offer.usesPerMonth };
  }
  if (offer.requiredPastSpendPaise !== null && ctx.pastSpendPaise < offer.requiredPastSpendPaise) {
    return { kind: 'PAST_SPEND', missingPaise: offer.requiredPastSpendPaise - ctx.pastSpendPaise, months: offer.requiredPastMonths ?? 0 };
  }
  if (ctx.orderValuePaise < offer.minSpendPaise) return { kind: 'MIN_SPEND', missingPaise: offer.minSpendPaise - ctx.orderValuePaise };
  return null;
}

export function calculateDiscount(offer: OfferInput, orderValuePaise: Paise): Paise {
  let discount =
    offer.discountType === 'FLAT' ? offer.discountValue : Math.floor((orderValuePaise * offer.discountValue) / 100);
  if (offer.maxDiscountPaise !== null) discount = Math.min(discount, offer.maxDiscountPaise);
  return Math.min(discount, orderValuePaise);
}
