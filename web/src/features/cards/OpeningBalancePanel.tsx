import { useState } from 'react';
import { Button, ErrorState, Field, Input } from '../../components/ui';
import { useListOpeningBalanceAdjustmentsQuery } from './cardsApi';
import { formatPaiseAsRupees, paiseToRupeesString, rupeesStringToPaise } from './money';
import type { AdjustOpeningBalanceInput, Card } from './types';

interface OpeningBalancePanelProps {
  card: Card;
  onSubmit: (input: AdjustOpeningBalanceInput) => void;
  submitting: boolean;
  serverError: string | null;
  /** The last attempt was refused only because it overspends the limit. */
  overLimit: boolean;
}

export function OpeningBalancePanel({ card, onSubmit, submitting, serverError, overLimit }: OpeningBalancePanelProps) {
  const [outstanding, setOutstanding] = useState(paiseToRupeesString(card.openingOutstandingPaise));
  const [openingDate, setOpeningDate] = useState(card.openingDate);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ outstanding?: string; openingDate?: string; reason?: string }>({});
  const [refusedValues, setRefusedValues] = useState<string | null>(null);
  const { data: history, isError: historyError, refetch } = useListOpeningBalanceAdjustmentsQuery(card.id);

  // Saving anyway is offered only for the exact values that were refused.
  const values = JSON.stringify([outstanding, openingDate]);
  const canConfirm = overLimit && refusedValues === values;

  function submit(confirmOverLimit: boolean) {
    const openingOutstandingPaise = rupeesStringToPaise(outstanding);
    const nextErrors: typeof errors = {};
    if (openingOutstandingPaise === null) nextErrors.outstanding = 'Enter a non-negative amount.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(openingDate)) nextErrors.openingDate = 'Pick an opening date.';
    if (!reason.trim()) nextErrors.reason = 'Say why the balance is being corrected.';
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    setRefusedValues(values);
    onSubmit({
      openingOutstandingPaise: openingOutstandingPaise!,
      openingDate,
      reason: reason.trim(),
      ...(confirmOverLimit && { confirmOverLimit }),
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col gap-2.5"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit(false);
        }}
      >
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <Field label="Opening outstanding (₹)" htmlFor="correctOutstanding" error={errors.outstanding}>
            <Input id="correctOutstanding" inputMode="decimal" value={outstanding} onChange={(e) => setOutstanding(e.target.value)} />
          </Field>
          <Field label="Opening date" htmlFor="correctDate" error={errors.openingDate}>
            <Input id="correctDate" type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
          </Field>
        </div>
        <Field label="Reason" htmlFor="correctReason" error={errors.reason} hint="Kept with the old and new values">
          <Input id="correctReason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {serverError && <ErrorState message={serverError} />}
        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={submitting}>
            Save correction
          </Button>
          {canConfirm && (
            <Button type="button" variant="danger" disabled={submitting} onClick={() => submit(true)}>
              Save anyway
            </Button>
          )}
        </div>
      </form>

      {historyError && <ErrorState message="Couldn't load earlier corrections." onRetry={refetch} />}
      {history && history.length > 0 && (
        <div className="border-t border-slate-100 pt-3 text-sm text-slate-600">
          <h3 className="font-medium text-slate-900">Earlier corrections</h3>
          <ul className="mt-1 flex flex-col gap-1">
            {history.map((entry) => (
              <li key={entry.id}>
                {entry.createdAt.slice(0, 10)}: {formatPaiseAsRupees(entry.previousOutstandingPaise)} to{' '}
                {formatPaiseAsRupees(entry.newOutstandingPaise)}
                {entry.previousOpeningDate !== entry.newOpeningDate && `, opening date ${entry.previousOpeningDate} to ${entry.newOpeningDate}`}.{' '}
                {entry.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
