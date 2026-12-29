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
