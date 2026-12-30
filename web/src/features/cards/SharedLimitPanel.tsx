import { useState } from 'react';
import { Button, ErrorState, Field, Input, Select } from '../../components/ui';
import { formatPaiseAsRupees, paiseToRupeesString, rupeesStringToPaise } from './money';
import { StopSharingForm } from './StopSharingForm';
import type { Card, UnlinkSharedLimitInput } from './types';

interface SharedLimitPanelProps {
  card: Card;
  /** Active cards of the same bank that are not already on this card's limit. */
  partners: Card[];
  onLink: (withCardId: string) => void;
  onChangeLimit: (limitPaise: number) => void;
  onUnlink: (input: UnlinkSharedLimitInput) => void;
  submitting: boolean;
  serverError: string | null;
}

const INVALID_LIMIT = 'Enter a credit limit greater than 0.';

export function SharedLimitPanel({ card, partners, onLink, onChangeLimit, onUnlink, submitting, serverError }: SharedLimitPanelProps) {
  const [partnerId, setPartnerId] = useState('');
  const [sharedLimit, setSharedLimit] = useState(paiseToRupeesString(card.creditLimitPaise));
  const [limitError, setLimitError] = useState<string>();
  const partner = partners.find((c) => c.id === partnerId);

  function submitSharedLimit() {
    const paise = rupeesStringToPaise(sharedLimit);
    if (paise === null || paise <= 0) {
      setLimitError(INVALID_LIMIT);
      return;
    }
    setLimitError(undefined);
    onChangeLimit(paise);
  }

  return (
    <div className="flex flex-col gap-4">
      {card.sharedLimit && (
        <>
          <form
            className="flex flex-col gap-2"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              submitSharedLimit();
            }}
          >
            <Field label="Shared limit (₹)" htmlFor="sharedLimit" error={limitError} hint="Applies to every card sharing it">
              <Input id="sharedLimit" inputMode="decimal" value={sharedLimit} onChange={(e) => setSharedLimit(e.target.value)} />
            </Field>
            <Button type="submit" variant="primary" disabled={submitting} className="self-start">
              Change shared limit
            </Button>
          </form>

          <StopSharingForm card={card} onUnlink={onUnlink} submitting={submitting} />
        </>
      )}

      {partners.length > 0 && (
        <form
          className={card.sharedLimit ? 'flex flex-col gap-2 border-t border-slate-100 pt-4' : 'flex flex-col gap-2'}
          onSubmit={(e) => {
            e.preventDefault();
            if (partnerId) onLink(partnerId);
          }}
        >
          <Field
            label={card.sharedLimit ? 'Move to the limit of' : 'Share the limit of'}
            htmlFor="partnerId"
            hint={
              partner &&
              `Limit ${formatPaiseAsRupees(partner.creditLimitPaise)}. Combined outstanding will be ${formatPaiseAsRupees(
                (partner.sharedLimit?.totalOutstandingPaise ?? partner.outstandingPaise) + card.outstandingPaise,
              )}. If that counts the same balance twice, correct each card's opening outstanding first.`
            }
          >
            <Select id="partnerId" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
              <option value="">Choose a card</option>
              {partners.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.bank} {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" variant={card.sharedLimit ? undefined : 'primary'} disabled={submitting || !partnerId} className="self-start">
            {card.sharedLimit ? 'Move card' : 'Share limit'}
          </Button>
        </form>
      )}

      {serverError && <ErrorState message={serverError} />}
    </div>
  );
}
