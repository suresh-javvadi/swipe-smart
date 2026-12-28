import { calculateAvailableCredit, calculateOutstanding, calculateUtilisation, isOverWarningThreshold } from '../limit';
import type { CardInput, PaymentInput, RefundInput, TransactionChargeInput } from '../types';

const card: CardInput = {
  id: 'card-1',
  creditLimitPaise: 100_000_00, // Rs 1,00,000
  openingOutstandingPaise: 10_000_00, // Rs 10,000 already owed before tracking started
  openingDate: '2026-01-01',
};

describe('calculateOutstanding', () => {
  it('starts from the opening outstanding balance when there is no other activity', () => {
    expect(calculateOutstanding(card, [], [], [])).toBe(10_000_00);
  });

  it('adds transaction charges dated on/after the opening date', () => {
    const transactions: TransactionChargeInput[] = [{ cardId: 'card-1', amountPaise: 5_000_00, purchaseDate: '2026-02-01' }];
    expect(calculateOutstanding(card, transactions, [], [])).toBe(15_000_00);
  });

  it('ignores transactions on other cards', () => {
    const transactions: TransactionChargeInput[] = [{ cardId: 'card-2', amountPaise: 5_000_00, purchaseDate: '2026-02-01' }];
    expect(calculateOutstanding(card, transactions, [], [])).toBe(10_000_00);
  });

  it('ignores activity dated before the opening date (already folded into the opening balance)', () => {
    const transactions: TransactionChargeInput[] = [{ cardId: 'card-1', amountPaise: 5_000_00, purchaseDate: '2025-12-15' }];
    expect(calculateOutstanding(card, transactions, [], [])).toBe(10_000_00);
  });

  it('subtracts card payments', () => {
    const payments: PaymentInput[] = [{ cardId: 'card-1', amountPaise: 4_000_00, date: '2026-02-05' }];
    expect(calculateOutstanding(card, [], payments, [])).toBe(6_000_00);
  });

  it('subtracts refunds, attributed to the original transaction card', () => {
    const transactions: TransactionChargeInput[] = [{ cardId: 'card-1', amountPaise: 2_000_00, purchaseDate: '2026-02-01' }];
    const refunds: RefundInput[] = [{ cardId: 'card-1', amountPaise: 2_000_00, date: '2026-02-10', purchaseDate: '2026-02-01' }];
    // opening 10,000 + charge 2,000 - refund 2,000 = 10,000 net effect of the fully-refunded purchase is zero
    expect(calculateOutstanding(card, transactions, [], refunds)).toBe(10_000_00);
  });

  it('combines transactions, payments and refunds correctly', () => {
    const transactions: TransactionChargeInput[] = [
      { cardId: 'card-1', amountPaise: 8_000_00, purchaseDate: '2026-02-01' },
      { cardId: 'card-1', amountPaise: 2_000_00, purchaseDate: '2026-02-10' },
    ];
    const payments: PaymentInput[] = [{ cardId: 'card-1', amountPaise: 5_000_00, date: '2026-02-20' }];
    const refunds: RefundInput[] = [{ cardId: 'card-1', amountPaise: 1_000_00, date: '2026-02-25', purchaseDate: '2026-02-10' }];
    // 10,000 + 8,000 + 2,000 - 5,000 - 1,000 = 14,000
    expect(calculateOutstanding(card, transactions, payments, refunds)).toBe(14_000_00);
  });

  // Audit finding H1: a refund is gated by its underlying transaction's
  // Purchase.date, never by the refund's own date -- a refund against a
  // charge that was itself excluded from txSum (because its purchaseDate
  // is before openingDate) must never subtract from outstanding either,
  // or outstanding would go negative for a charge that was never added.
  it('does not subtract a refund whose underlying transaction predates openingDate, even if the refund itself is dated after', () => {
    // The original purchase (2025-12-15) predates the card's 2026-01-01
    // openingDate, so it was never added to txSum -- but the refund
    // against it is recorded on 2026-02-10, after openingDate.
    const refunds: RefundInput[] = [{ cardId: 'card-1', amountPaise: 2_000_00, date: '2026-02-10', purchaseDate: '2025-12-15' }];
    expect(calculateOutstanding(card, [], [], refunds)).toBe(10_000_00); // unchanged: no subtraction
  });

  it('does subtract a refund whose underlying transaction is on/after openingDate, regardless of the refund date', () => {
    const transactions: TransactionChargeInput[] = [{ cardId: 'card-1', amountPaise: 3_000_00, purchaseDate: '2026-02-01' }];
    const refunds: RefundInput[] = [{ cardId: 'card-1', amountPaise: 3_000_00, date: '2026-03-01', purchaseDate: '2026-02-01' }];
    expect(calculateOutstanding(card, transactions, [], refunds)).toBe(10_000_00);
  });
});

describe('date normalization (audit finding A1)', () => {
  it('throws instead of silently dropping a transaction when its purchaseDate is a Date object', () => {
    const transactions = [{ cardId: 'card-1', amountPaise: 5_000_00, purchaseDate: new Date('2026-02-01') as unknown as string }];
    expect(() => calculateOutstanding(card, transactions, [], [])).toThrow(/calculateOutstanding: date/);
  });

  it('throws instead of silently misreading the opening date when it is a Date object', () => {
    const badCard: CardInput = { ...card, openingDate: new Date('2026-01-01') as unknown as string };
    expect(() => calculateOutstanding(badCard, [], [], [])).toThrow(/openingDate/);
  });

  it('throws instead of silently misreading a refund\'s purchaseDate when it is a Date object', () => {
    const refunds = [{ cardId: 'card-1', amountPaise: 1_000_00, date: '2026-02-10', purchaseDate: new Date('2026-02-01') as unknown as string }];
    expect(() => calculateOutstanding(card, [], [], refunds)).toThrow(/calculateOutstanding: date/);
  });
});

describe('calculateAvailableCredit', () => {
  it('subtracts outstanding from the credit limit', () => {
    expect(calculateAvailableCredit(card, 30_000_00)).toBe(70_000_00);
  });

  it('can go negative when outstanding exceeds the limit (over-limit state, surfaced by the caller)', () => {
    expect(calculateAvailableCredit(card, 150_000_00)).toBe(-50_000_00);
  });
});

describe('calculateUtilisation / isOverWarningThreshold', () => {
  it('computes utilisation as a fraction of the credit limit', () => {
    expect(calculateUtilisation(card, 30_000_00)).toBeCloseTo(0.3);
  });

  it('flags utilisation at or above the configurable warning threshold', () => {
    expect(isOverWarningThreshold(0.3, 30)).toBe(true);
    expect(isOverWarningThreshold(0.29, 30)).toBe(false);
  });
});
