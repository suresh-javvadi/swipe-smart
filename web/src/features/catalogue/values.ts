// Reads what people type into the integers the API stores (paise, basis points).
import { rupeesStringToPaise } from '../cards/money';

export function parseCount(value: string): number | null {
  return /^\d{1,9}$/.test(value.trim()) ? Number(value.trim()) : null;
}

/** "1.5" (percent) -> 150 basis points, without going through a float. */
export function parsePercent(value: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return bps <= 10_000 ? bps : null;
}

export function bpsToPercentString(bps: number): string {
  return String(bps / 100);
}

/** An optional rupee field: blank is undefined, anything unreadable is null. */
export function parseOptionalRupees(value: string): number | null | undefined {
  return value.trim() === '' ? undefined : rupeesStringToPaise(value);
}

export function parseOptionalCount(value: string): number | null | undefined {
  return value.trim() === '' ? undefined : parseCount(value);
}

export function paiseToInput(paise: number | null | undefined): string {
  return paise ? String(paise / 100) : '';
}

export function today(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export function dayAfter(date: string): string {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

/** The first date a change can start: today, or the day after the last rewarded purchase. */
export function earliestStart(lastRewardedDate: string | null): string {
  const now = today();
  return lastRewardedDate && lastRewardedDate >= now ? dayAfter(lastRewardedDate) : now;
}
