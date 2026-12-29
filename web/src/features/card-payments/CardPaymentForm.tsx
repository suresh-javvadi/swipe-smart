import { useState } from 'react';
import { Button, Field, Input, InlineError, Select } from '../../components/ui';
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
    <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      {!initial && (
        <Field label="Card" htmlFor="paymentCard" error={errors.cardId}>
          {cards.length === 0 ? (
            <p className="text-sm text-slate-500">Add a card first before recording a payment.</p>
          ) : (
            <Select id="paymentCard" value={cardId} onChange={(e) => setCardId(e.target.value)}>
              {cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.bank})
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Payment amount (Rs)" htmlFor="paymentAmount" error={errors.amount}>
          <Input id="paymentAmount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Payment date" htmlFor="paymentDate" error={errors.date}>
          <Input id="paymentDate" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>

      {serverError && <InlineError message={serverError} />}

      <div className="flex gap-2 pt-1">
        <Button type="submit" variant="primary" disabled={submitting || (!initial && cards.length === 0)}>
          {submitting ? 'Saving…' : initial ? 'Save changes' : 'Record payment'}
        </Button>
        {onCancel && (
          <Button type="button" onClick={onCancel} disabled={submitting}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
