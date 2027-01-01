import { assertIsoDate } from './dates';
import type { IsoDate } from './types';

/** Last real day of the given UTC calendar month (1-indexed month args, like Date's constructor quirks avoided below). */
function lastDayOfMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

function toIsoDateFromParts(year: number, monthIndex0: number, day: number): IsoDate {
  return new Date(Date.UTC(year, monthIndex0, day)).toISOString().slice(0, 10);
}

/**
 * The next bill due date on or after `asOfDate`, for a card whose due day
 * of month is `dueDay` (1-31, as stored on Card.dueDay). "Due today"
 * counts as the next due date, not last month's -- a bill isn't overdue
 * until the day after it's due.
 *
 * A dueDay past the end of a short month (e.g. 31 in February) clamps to
 * that month's real last day, matching how real card due dates work.
 */
export function nextDueDate(dueDay: number, asOfDate: IsoDate): IsoDate {
  assertIsoDate(asOfDate, 'nextDueDate: asOfDate');
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
    throw new RangeError(`nextDueDate: dueDay must be an integer 1-31, got ${dueDay}`);
  }

  const [y, m] = asOfDate.split('-').map(Number);
  const monthIndex0 = m - 1;

  const thisMonthDueDay = Math.min(dueDay, lastDayOfMonth(y, monthIndex0));
  const thisMonthDue = toIsoDateFromParts(y, monthIndex0, thisMonthDueDay);
  if (thisMonthDue >= asOfDate) return thisMonthDue;

  const nextMonthIndex0 = monthIndex0 + 1;
  const nextYear = y + Math.floor(nextMonthIndex0 / 12);
  const normalizedNextMonthIndex0 = ((nextMonthIndex0 % 12) + 12) % 12;
  const nextMonthDueDay = Math.min(dueDay, lastDayOfMonth(nextYear, normalizedNextMonthIndex0));
  return toIsoDateFromParts(nextYear, normalizedNextMonthIndex0, nextMonthDueDay);
}

/** Whole days from `asOfDate` to `dueDate` (0 if due today, never negative for a date returned by nextDueDate). */
export function daysUntilDue(asOfDate: IsoDate, dueDate: IsoDate): number {
  assertIsoDate(asOfDate, 'daysUntilDue: asOfDate');
  assertIsoDate(dueDate, 'daysUntilDue: dueDate');
  const msPerDay = 24 * 60 * 60 * 1000;
  const diff = Date.UTC(...splitDate(dueDate)) - Date.UTC(...splitDate(asOfDate));
  return Math.round(diff / msPerDay);
}

function splitDate(date: IsoDate): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y, m - 1, d];
}

function dayAfter(date: IsoDate): IsoDate {
  const [y, monthIndex0, d] = splitDate(date);
  return toIsoDateFromParts(y, monthIndex0, d + 1);
}

/** The bill a purchase ends up on, and when that bill has to be paid. */
export interface RepaymentPeriod {
  statementDate: IsoDate;
  dueDate: IsoDate;
  /** From the purchase date to the due date. */
  days: number;
  /** Set on a billing day only, when one day later gives more time: what the next bill would allow. */
  ifBoughtNextDay: { dueDate: IsoDate; days: number } | null;
}

/**
 * How long a purchase can go unpaid: the next statement on or after the
 * purchase, then the first due date after that statement. Not the card's next
 * due date, which may belong to an earlier bill.
 *
 * A purchase on the billing day may be posted to either bill. It counts
 * towards that day's bill, the shorter of the two, which is also how
 * STATEMENT_CYCLE reward caps count it (see caps.ts).
 */
export function repaymentPeriod(card: { billingDay: number; dueDay: number }, purchaseDate: IsoDate): RepaymentPeriod {
  const statementDate = nextDueDate(card.billingDay, purchaseDate);
  const dueDate = nextDueDate(card.dueDay, dayAfter(statementDate));
  let ifBoughtNextDay: RepaymentPeriod['ifBoughtNextDay'] = null;
  if (statementDate === purchaseDate) {
    const later = repaymentPeriod(card, dayAfter(purchaseDate));
    if (later.dueDate > dueDate) ifBoughtNextDay = { dueDate: later.dueDate, days: later.days };
  }
  return { statementDate, dueDate, days: daysUntilDue(purchaseDate, dueDate), ifBoughtNextDay };
}
