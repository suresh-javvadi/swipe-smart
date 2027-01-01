import { today } from '../catalogue/values';
import type { RankedRecommendation, RepaymentPeriod } from './types';

function shortDate(date: string): string {
  return new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

const inDays = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`;

/** The cards of a split with the most days to repay; every tied card counts. */
export function longestInSplit(cardIds: string[], repayments: Record<string, RepaymentPeriod>): string[] {
  const longest = Math.max(...cardIds.map((id) => repayments[id]?.days ?? 0));
  return cardIds.filter((id) => repayments[id]?.days === longest);
}

/** Most days to repay first. Equal days keep their order (most savings first); cards that can't pay stay last. */
export function byMostDays(recommendations: RankedRecommendation[], repayments: Record<string, RepaymentPeriod>): RankedRecommendation[] {
  const daysOf = (r: RankedRecommendation) => (r.canAfford ? (repayments[r.cardId]?.days ?? 0) : -1);
  return [...recommendations].sort((a, b) => daysOf(b) - daysOf(a));
}

/** "Repay in 50 days (27 Feb)". On a billing day, also what waiting a day would give. */
export function RepaymentDays({ repayment }: { repayment: RepaymentPeriod | undefined }) {
  if (!repayment) return null;
  const { days, dueDate, statementDate, ifBoughtNextDay } = repayment;
  return (
    <p className="text-xs text-slate-600">
      Repay in about <strong className="font-semibold text-slate-900">{inDays(days)}</strong> ({shortDate(dueDate)})
      {ifBoughtNextDay && (
        <span className="block text-amber-800">
          {statementDate === today() ? 'Bill day today. Buy tomorrow' : 'Bill day. Buy a day later'} for {inDays(ifBoughtNextDay.days)} ({shortDate(ifBoughtNextDay.dueDate)}).
        </span>
      )}
    </p>
  );
}

export function RepaymentDisclaimer() {
  return (
    <p className="text-xs text-slate-500">
      Repayment days are estimates and count only if you pay your card bills in full. Otherwise the bank may charge interest from the day you buy.
    </p>
  );
}
