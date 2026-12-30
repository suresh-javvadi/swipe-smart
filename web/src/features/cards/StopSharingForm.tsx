import { useState } from 'react';
import { Button, Checkbox, CheckboxLabel, Field, Input } from '../../components/ui';
import { formatPaiseAsRupees, paiseToRupeesString, rupeesStringToPaise } from './money';
import type { Card, UnlinkSharedLimitInput } from './types';

interface StopSharingFormProps {
  card: Card;
  onUnlink: (input: UnlinkSharedLimitInput) => void;
  submitting: boolean;
}

export function StopSharingForm({ card, onUnlink, submitting }: StopSharingFormProps) {
  const [ownLimit, setOwnLimit] = useState('');
  const [remainingLimit, setRemainingLimit] = useState(paiseToRupeesString(card.creditLimitPaise));
  const [confirmedValues, setConfirmedValues] = useState<string | null>(null);

  const othersRemain = (card.sharedLimit?.otherCards.length ?? 0) > 0;
  const ownPaise = rupeesStringToPaise(ownLimit);
  const remainingPaise = othersRemain ? rupeesStringToPaise(remainingLimit) : 0;
  const valid = ownPaise !== null && ownPaise > 0 && remainingPaise !== null && (!othersRemain || remainingPaise > 0);
  const increasePaise = valid ? ownPaise + remainingPaise - card.creditLimitPaise : 0;
  // A tick covers only the figures shown when it was made.
  const values = JSON.stringify([ownPaise, remainingPaise]);
  const confirmed = valid && confirmedValues === values;

  return (
    <form
      className="flex flex-col gap-2.5 border-t border-slate-100 pt-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!confirmed) return;
        onUnlink({
          creditLimitPaise: ownPaise!,
          confirmCreditLimitPaise: ownPaise!,
          ...(othersRemain && { remainingSharedLimitPaise: remainingPaise! }),
          ...(increasePaise > 0 && { confirmIncreasePaise: increasePaise }),
        });
      }}
    >
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <Field
          label={`New limit for ${card.name} alone (₹)`}
          htmlFor="ownLimit"
          hint={`Its outstanding of ${formatPaiseAsRupees(card.outstandingPaise)} moves with it`}
        >
          <Input id="ownLimit" inputMode="decimal" value={ownLimit} onChange={(e) => setOwnLimit(e.target.value)} />
        </Field>
        {othersRemain && (
          <Field label="Shared limit left for the other cards (₹)" htmlFor="remainingLimit">
            <Input id="remainingLimit" inputMode="decimal" value={remainingLimit} onChange={(e) => setRemainingLimit(e.target.value)} />
          </Field>
        )}
      </div>
      {increasePaise > 0 && (
        <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Total credit would go from {formatPaiseAsRupees(card.creditLimitPaise)} to{' '}
          {formatPaiseAsRupees(card.creditLimitPaise + increasePaise)}, which is {formatPaiseAsRupees(increasePaise)} more than the shared
          limit. Continue only if the bank really increased it.
        </p>
      )}
      {valid && (
        <CheckboxLabel>
          <Checkbox checked={confirmed} onChange={(e) => setConfirmedValues(e.target.checked ? values : null)} />
          <span>
            I confirm a limit of {formatPaiseAsRupees(ownPaise)} for {card.name}
            {othersRemain && ` and ${formatPaiseAsRupees(remainingPaise)} for the other cards`}
            {increasePaise > 0 && ', including the increase'}
          </span>
        </CheckboxLabel>
      )}
      <Button type="submit" disabled={submitting || !confirmed} className="self-start">
        Stop sharing
      </Button>
    </form>
  );
}
