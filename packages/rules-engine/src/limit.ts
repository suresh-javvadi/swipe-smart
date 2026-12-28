import { assertIsoDate } from './dates';
import type { CardInput, PaymentInput, Paise, RefundInput, TransactionChargeInput } from './types';

/**
 * outstanding = openingOutstandingPaise
 *             + sum(transaction charges on/after openingDate, dated by their Purchase)
 *             - sum(card payments on/after openingDate)
 *             - sum(refunds whose original transaction's Purchase.date is
 *               on/after openingDate, attributed to that transaction's card)
 */
export function calculateOutstanding(
  card: CardInput,
  transactions: readonly TransactionChargeInput[],
  payments: readonly PaymentInput[],
  refunds: readonly RefundInput[],
): Paise {
  assertIsoDate(card.openingDate, 'calculateOutstanding: card.openingDate');
  const onOrAfterOpening = (date: string) => {
    assertIsoDate(date, 'calculateOutstanding: date');
    return date >= card.openingDate;
  };

  const txSum = sumWhere(
    transactions,
    (t) => t.cardId === card.id && onOrAfterOpening(t.purchaseDate),
    (t) => t.amountPaise,
  );
  const paySum = sumWhere(
    payments,
    (p) => p.cardId === card.id && onOrAfterOpening(p.date),
    (p) => p.amountPaise,
  );
  const refundSum = sumWhere(
    refunds,
    // Gated by the underlying transaction's Purchase.date, not the
    // refund's own date -- see RefundInput.purchaseDate's doc. A refund
    // against a charge that was itself excluded from txSum (purchaseDate
    // before openingDate) must never subtract from outstanding either.
    (r) => r.cardId === card.id && onOrAfterOpening(r.purchaseDate),
    (r) => r.amountPaise,
  );

  return card.openingOutstandingPaise + txSum - paySum - refundSum;
}

export function calculateAvailableCredit(card: CardInput, outstandingPaise: Paise): Paise {
  return card.creditLimitPaise - outstandingPaise;
}

/** Utilisation as a fraction (0..1+); callers multiply by 100 for a percentage. */
export function calculateUtilisation(card: CardInput, outstandingPaise: Paise): number {
  if (card.creditLimitPaise <= 0) return 0;
  return outstandingPaise / card.creditLimitPaise;
}

export function isOverWarningThreshold(utilisation: number, warnPercent: number): boolean {
  return utilisation * 100 >= warnPercent;
}

function sumWhere<T>(items: readonly T[], predicate: (item: T) => boolean, value: (item: T) => number): number {
  return items.filter(predicate).reduce((total, item) => total + value(item), 0);
}
