import { useState } from 'react';
import { paiseToRupeesString, rupeesStringToPaise } from './money';
import type { Card, CreateCardInput } from './types';

interface CardFormProps {
  /** Present when editing an existing card; absent when creating a new one. */
  initial?: Card;
  onSubmit: (input: CreateCardInput) => Promise<void>;
  onCancel: () => void;
  submitting: boolean;
  /** Server-side error from the last failed submit, if any. */
  serverError?: string | null;
}

interface FieldErrors {
  name?: string;
  bank?: string;
  creditLimit?: string;
  openingOutstanding?: string;
  openingDate?: string;
  billingDay?: string;
  dueDay?: string;
}

export function CardForm({ initial, onSubmit, onCancel, submitting, serverError }: CardFormProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [bank, setBank] = useState(initial?.bank ?? '');
  const [creditLimit, setCreditLimit] = useState(initial ? paiseToRupeesString(initial.creditLimitPaise) : '');
  const [openingOutstanding, setOpeningOutstanding] = useState(
    initial ? paiseToRupeesString(initial.openingOutstandingPaise) : '0.00',
  );
  const [openingDate, setOpeningDate] = useState(initial?.openingDate ?? '');
  const [billingDay, setBillingDay] = useState(initial ? String(initial.billingDay) : '');
  const [dueDay, setDueDay] = useState(initial ? String(initial.dueDay) : '');
  const [errors, setErrors] = useState<FieldErrors>({});

  function validate(): { input: CreateCardInput } | { errors: FieldErrors } {
    const nextErrors: FieldErrors = {};
    const creditLimitPaise = rupeesStringToPaise(creditLimit);
    const openingOutstandingPaise = rupeesStringToPaise(openingOutstanding || '0');
    const billingDayNum = Number(billingDay);
    const dueDayNum = Number(dueDay);

    if (!name.trim()) nextErrors.name = 'Name is required.';
    if (!bank.trim()) nextErrors.bank = 'Bank is required.';
    if (creditLimitPaise === null || creditLimitPaise <= 0) nextErrors.creditLimit = 'Enter a credit limit greater than 0.';
    if (openingOutstandingPaise === null) nextErrors.openingOutstanding = 'Enter a non-negative amount.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(openingDate)) nextErrors.openingDate = 'Pick an opening date.';
    if (!Number.isInteger(billingDayNum) || billingDayNum < 1 || billingDayNum > 31) nextErrors.billingDay = 'Billing day must be 1-31.';
    if (!Number.isInteger(dueDayNum) || dueDayNum < 1 || dueDayNum > 31) nextErrors.dueDay = 'Due day must be 1-31.';

    if (Object.keys(nextErrors).length > 0) return { errors: nextErrors };
    return {
      input: {
        name: name.trim(),
        bank: bank.trim(),
        creditLimitPaise: creditLimitPaise!,
        openingOutstandingPaise: openingOutstandingPaise!,
        openingDate,
        billingDay: billingDayNum,
        dueDay: dueDayNum,
      },
    };
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const result = validate();
    if ('errors' in result) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    await onSubmit(result.input);
  }

  return (
    <form className="card-form" onSubmit={handleSubmit} noValidate>
      <div className="field">
        <label htmlFor="name">Card name</label>
        <input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. My SimplyCLICK" />
        {errors.name && <p className="field-error">{errors.name}</p>}
      </div>

      <div className="field">
        <label htmlFor="bank">Bank</label>
        <input id="bank" value={bank} onChange={(e) => setBank(e.target.value)} placeholder="e.g. SBI" />
        {errors.bank && <p className="field-error">{errors.bank}</p>}
      </div>

      <div className="field-row">
        <div className="field">
          <label htmlFor="creditLimit">Credit limit (Rs)</label>
          <input id="creditLimit" inputMode="decimal" value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} />
          {errors.creditLimit && <p className="field-error">{errors.creditLimit}</p>}
        </div>
        <div className="field">
          <label htmlFor="openingOutstanding">Opening outstanding (Rs)</label>
          <input
            id="openingOutstanding"
            inputMode="decimal"
            value={openingOutstanding}
            onChange={(e) => setOpeningOutstanding(e.target.value)}
          />
          {errors.openingOutstanding && <p className="field-error">{errors.openingOutstanding}</p>}
        </div>
      </div>

      <div className="field">
        <label htmlFor="openingDate">Opening date</label>
        <input id="openingDate" type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
        {errors.openingDate && <p className="field-error">{errors.openingDate}</p>}
      </div>

      <div className="field-row">
        <div className="field">
          <label htmlFor="billingDay">Billing day</label>
          <input id="billingDay" type="number" min={1} max={31} value={billingDay} onChange={(e) => setBillingDay(e.target.value)} />
          {errors.billingDay && <p className="field-error">{errors.billingDay}</p>}
        </div>
        <div className="field">
          <label htmlFor="dueDay">Due day</label>
          <input id="dueDay" type="number" min={1} max={31} value={dueDay} onChange={(e) => setDueDay(e.target.value)} />
          {errors.dueDay && <p className="field-error">{errors.dueDay}</p>}
        </div>
      </div>

      {serverError && <p className="form-error" role="alert">{serverError}</p>}

      <div className="form-actions">
        <button type="submit" disabled={submitting}>
          {submitting ? 'Saving…' : initial ? 'Save changes' : 'Add card'}
        </button>
        <button type="button" onClick={onCancel} disabled={submitting}>
          Cancel
        </button>
      </div>
    </form>
  );
}
