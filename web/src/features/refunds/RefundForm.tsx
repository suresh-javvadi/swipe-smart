import { useState } from 'react';
import { paiseToRupeesString, rupeesStringToPaise, formatPaiseAsRupees } from '../cards/money';
import type { Purchase } from '../purchases/types';

export interface RefundableLeg {
  transactionId: string;
  purchaseId: string;
  merchantLabel: string;
  cardName: string;
  bank: string;
  date: string;
  legAmountPaise: number;
  remainingPaise: number;
}

/** Flattens purchases into their not-yet-fully-refunded legs, newest purchase first. */
export function buildRefundableLegs(purchases: readonly Purchase[], refundedByTransactionId: ReadonlyMap<string, number>): RefundableLeg[] {
  const legs: RefundableLeg[] = [];
  for (const purchase of purchases) {
    for (const leg of purchase.legs) {
      const refundedSoFar = refundedByTransactionId.get(leg.id) ?? 0;
      const remainingPaise = leg.amountPaise - refundedSoFar;
      if (remainingPaise <= 0) continue;
      legs.push({
        transactionId: leg.id,
        purchaseId: purchase.id,
        merchantLabel: purchase.merchantName ?? purchase.categoryName,
        cardName: leg.cardName,
        bank: leg.bank,
        date: purchase.date,
        legAmountPaise: leg.amountPaise,
        remainingPaise,
      });
    }
  }
  return legs;
}

interface RefundFormProps {
  legs: readonly RefundableLeg[];
  onSubmit: (input: { transactionId: string; amountPaise: number; date: string }) => Promise<void>;
  submitting: boolean;
  serverError?: string | null;
}

export function RefundForm({ legs, onSubmit, submitting, serverError }: RefundFormProps) {
  const [transactionId, setTransactionId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [errors, setErrors] = useState<{ transactionId?: string; amount?: string; date?: string }>({});

  const selectedLeg = legs.find((l) => l.transactionId === transactionId);

  function handleSelectLeg(id: string) {
    setTransactionId(id);
    const leg = legs.find((l) => l.transactionId === id);
    if (leg) setAmount(paiseToRupeesString(leg.remainingPaise));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const nextErrors: typeof errors = {};
    const amountPaise = rupeesStringToPaise(amount);
    if (!transactionId) nextErrors.transactionId = 'Pick a purchase to refund.';
    if (amountPaise === null || amountPaise <= 0) nextErrors.amount = 'Enter a refund amount greater than 0.';
    if (selectedLeg && amountPaise !== null && amountPaise > selectedLeg.remainingPaise) {
      nextErrors.amount = `Cannot exceed the remaining refundable amount (${formatPaiseAsRupees(selectedLeg.remainingPaise)}).`;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) nextErrors.date = 'Pick a refund date.';

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }
    setErrors({});
    await onSubmit({ transactionId, amountPaise: amountPaise!, date });
  }

  return (
    <form className="purchase-form" onSubmit={handleSubmit} noValidate>
      <div className="field">
        <label htmlFor="refundLeg">Purchase to refund</label>
        {legs.length === 0 ? (
          <p className="status-message">No refundable purchases -- every charge is either fully refunded already or you have none yet.</p>
        ) : (
          <select id="refundLeg" value={transactionId} onChange={(e) => handleSelectLeg(e.target.value)}>
            <option value="">Select a purchase…</option>
            {legs.map((leg) => (
              <option key={leg.transactionId} value={leg.transactionId}>
                {leg.date} · {leg.merchantLabel} · {leg.cardName} ({leg.bank}) · remaining {formatPaiseAsRupees(leg.remainingPaise)}
              </option>
            ))}
          </select>
        )}
        {errors.transactionId && <p className="field-error">{errors.transactionId}</p>}
      </div>

      <div className="field-row">
        <div className="field">
          <label htmlFor="refundAmount">Refund amount (Rs)</label>
          <input id="refundAmount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          {errors.amount && <p className="field-error">{errors.amount}</p>}
        </div>
        <div className="field">
          <label htmlFor="refundDate">Refund date</label>
          <input id="refundDate" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          {errors.date && <p className="field-error">{errors.date}</p>}
        </div>
      </div>

      {serverError && <p className="form-error" role="alert">{serverError}</p>}

      <div className="form-actions">
        <button type="submit" disabled={submitting || legs.length === 0}>
          {submitting ? 'Recording…' : 'Record refund'}
        </button>
      </div>
    </form>
  );
}
