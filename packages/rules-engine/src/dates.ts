import type { IsoDate } from './types';

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Converts a Prisma `Date` (what every `@db.Date` column returns) or an
 * already-correct "YYYY-MM-DD" string into this package's IsoDate format.
 *
 * Every NestJS service that reads a Prisma date value (Purchase.date,
 * Card.openingDate, RewardRule.validFrom/validTo, Offer.validFrom/validTo,
 * CardPayment.date, Refund.date, ...) and passes it into @swipe-smart/
 * rules-engine MUST call this first. See Phase 1 audit finding A1: mixing
 * a native Date with an IsoDate string silently produces wrong financial
 * answers rather than an error, because JS's relational operators compare
 * a Date's numeric timestamp against NaN (from ToNumber on a date
 * string), and any comparison with NaN is false.
 */
export function toIsoDate(value: string | Date): IsoDate {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new TypeError('toIsoDate: received an invalid Date (NaN timestamp)');
    }
    return value.toISOString().slice(0, 10);
  }
  assertIsoDate(value, 'toIsoDate');
  return value;
}

/**
 * Throws unless `value` is a valid "YYYY-MM-DD" string representing a
 * real calendar date. Every date-sensitive function in this package
 * calls this on its date inputs, so a caller that forgets to normalize a
 * Prisma Date (via toIsoDate above) fails immediately and loudly instead
 * of silently producing a wrong result -- see audit finding A1.
 */
export function assertIsoDate(value: unknown, context: string): asserts value is IsoDate {
  if (typeof value !== 'string') {
    const got = value instanceof Date ? 'a Date object' : value === null ? 'null' : value === undefined ? 'undefined' : typeof value;
    throw new TypeError(
      `${context}: expected an ISO "YYYY-MM-DD" date string but got ${got}. ` +
        'Call toIsoDate() on Prisma date values before passing them into the rules engine.',
    );
  }
  if (!ISO_DATE_PATTERN.test(value)) {
    throw new TypeError(`${context}: "${value}" is not in "YYYY-MM-DD" format`);
  }
  const [y, m, d] = value.split('-').map(Number);
  const roundTrip = new Date(Date.UTC(y, m - 1, d));
  if (roundTrip.getUTCFullYear() !== y || roundTrip.getUTCMonth() !== m - 1 || roundTrip.getUTCDate() !== d) {
    throw new TypeError(`${context}: "${value}" is not a real calendar date`);
  }
}
