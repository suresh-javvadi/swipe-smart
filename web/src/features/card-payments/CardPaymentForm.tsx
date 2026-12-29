import { useState } from 'react';
import type { Card } from '../cards/types';
import { paiseToRupeesString, rupeesStringToPaise } from '../cards/money';
import type { CardPayment, CreateCardPaymentInput, UpdateCardPaymentInput } from './types';

interface CardPaymentFormProps {
  cards: readonly Card[];
  /** Present when editing an existing payment (cardId is then fixed, not editable); absent when creating. */
  initial?: CardPayment;
  onSubmit: (input: CreateCardPaymentInput | UpdateCardPaymentInput) => Promise<void>;
  onCancel?: () => void;
  submitting: boolean;
  serverError?: string | null;
}

export function CardPaymentForm({ cards, initial, onSubmit, onCancel, submitting, serverError }: CardPaymentFormProps) {
  const [cardId, setCardId] = useState(initial?.cardId ?? cards[0]?.id ?? '');
  const [amount, setAmount] = useState(initial ? paiseToRupeesString(initial.amountPaise) : '');
  const [date, setDate] = useState(initial?.date ?? '');
  const [errors, setErrors] = useState<{ cardId?: string; amount?: string; date?: string }>({});

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const nextErrors: typeof errors = {};
    const amountPaise = rupeesStringToPaise(amount);
    if (!initial && !cardId) nextErrors.cardId = 'Pick a card.';
    if (amountPaise === null || amountPaise <= 0) nextErrors.amount = 'Enter a payment amount greater than 0.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) nextErrors.date = 'Pick a payment date.';

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }
    setErrors({});
    await onSubmit(initial ? { amountPaise: amountPaise!, date } : { cardId, amountPaise: amountPaise!, date });
  }

  return (
    <form className="purchase-form" onSubmit={handleSubmit} noValidate>
      {!initial && (
        <div className="field">
          <label htmlFor="paymentCard">Card</label>
          {cards.length === 0 ? (
            <p className="status-message">Add a card first before recording a payment.</p>
          ) : (
            <select id="paymentCard" value={cardId} onChange={(e) => setCardId(e.target.value)}>
              {cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.bank})
                </option>
              ))}
            </select>
          )}
          {errors.cardId && <p className="field-error">{errors.cardId}</p>}
        </div>
      )}

      <div className="field-row">
        <div className="field">
          <label htmlFor="paymentAmount">Payment amount (Rs)</label>
          <input id="paymentAmount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          {errors.amount && <p className="field-error">{errors.amount}</p>}
        </div>
        <div className="field">
          <label htmlFor="paymentDate">Payment date</label>
          <input id="paymentDate" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          {errors.date && <p className="field-error">{errors.date}</p>}
        </div>
      </div>

      {serverError && <p className="form-error" role="alert">{serverError}</p>}

      <div className="form-actions">
        <button type="submit" disabled={submitting || (!initial && cards.length === 0)}>
          {submitting ? 'Saving…' : initial ? 'Save changes' : 'Record payment'}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} disabled={submitting}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
