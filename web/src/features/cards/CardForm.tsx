import { useState } from 'react';
import { Button, Combobox, ErrorState, Field, Input, Select, StepHeading } from '../../components/ui';
import { NetworkSelect } from '../../components/cardNetwork';
import { useListCardProductsQuery, useListCardsQuery, useResolveBankQuery } from './cardsApi';
import { formatPaiseAsRupees, paiseToRupeesString, rupeesStringToPaise } from './money';
import type { Card, CreateCardInput, UpdateCardInput } from './types';

interface CardFormProps {
  /** Present when editing an existing card; absent when creating a new one. */
  initial?: Card;
  onSubmit: (input: CreateCardInput | UpdateCardInput) => Promise<void>;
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

const NO_PRODUCT = '';
const OWN_LIMIT = '';

export function CardForm({ initial, onSubmit, onCancel, submitting, serverError }: CardFormProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [bank, setBank] = useState(initial?.bank ?? '');
  const [committedBank, setCommittedBank] = useState(''); // the name to look up, set on leaving the field
  const [productId, setProductId] = useState(initial?.productId ?? NO_PRODUCT);
  const [network, setNetwork] = useState(initial?.network ?? null);
  const [networkChosen, setNetworkChosen] = useState(!!initial); // a product only suggests a network until then
  const [creditLimit, setCreditLimit] = useState(initial ? paiseToRupeesString(initial.creditLimitPaise) : '');
  const [sharedWith, setSharedWith] = useState(OWN_LIMIT);
  const [openingOutstanding, setOpeningOutstanding] = useState(
    initial ? paiseToRupeesString(initial.openingOutstandingPaise) : '0.00',
  );
  const [openingDate, setOpeningDate] = useState(initial?.openingDate ?? '');
  const [billingDay, setBillingDay] = useState(initial ? String(initial.billingDay) : '');
  const [dueDay, setDueDay] = useState(initial ? String(initial.dueDay) : '');
  const [errors, setErrors] = useState<FieldErrors>({});

  const { data: products, isLoading: productsLoading, isError: productsError, refetch: refetchProducts } = useListCardProductsQuery();
  const { data: allCards } = useListCardsQuery({ includeArchived: false });
  // Sharing can be chosen here only for a new card; an existing card has its own "Shared limit" dialog.
  const { currentData: resolvedBank } = useResolveBankQuery(committedBank, { skip: !!initial || !committedBank });
  const shareOptions =
    !initial && resolvedBank && committedBank === bank.trim() ? (allCards ?? []).filter((c) => c.bankKey === resolvedBank.bankKey) : [];
  const partner = shareOptions.find((c) => c.id === sharedWith);
  const sharedLimitPaise = initial?.sharedLimit ? initial.creditLimitPaise : partner?.creditLimitPaise;

  function selectProduct(id: string) {
    setProductId(id);
    if (!networkChosen) setNetwork(products?.find((p) => p.id === id)?.network ?? null);
  }

  function validate(): { input: CreateCardInput | UpdateCardInput } | { errors: FieldErrors } {
    const nextErrors: FieldErrors = {};
    const creditLimitPaise = rupeesStringToPaise(creditLimit);
    const openingOutstandingPaise = rupeesStringToPaise(openingOutstanding || '0');
    const billingDayNum = Number(billingDay);
    const dueDayNum = Number(dueDay);

    if (!name.trim()) nextErrors.name = 'Name is required.';
    if (!bank.trim()) nextErrors.bank = 'Bank is required.';
    if (sharedLimitPaise === undefined && (creditLimitPaise === null || creditLimitPaise <= 0)) nextErrors.creditLimit = 'Enter a credit limit greater than 0.';
    if (openingOutstandingPaise === null) nextErrors.openingOutstanding = 'Enter a non-negative amount.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(openingDate)) nextErrors.openingDate = 'Pick an opening date.';
    if (!Number.isInteger(billingDayNum) || billingDayNum < 1 || billingDayNum > 31) nextErrors.billingDay = 'Billing day must be 1-31.';
    if (!Number.isInteger(dueDayNum) || dueDayNum < 1 || dueDayNum > 31) nextErrors.dueDay = 'Due day must be 1-31.';

    if (Object.keys(nextErrors).length > 0) return { errors: nextErrors };

    // Editing: an explicit null unlinks the product; omitting the field
    // (not done here, since this form always controls productId) would
    // leave it unchanged. Creating: omit entirely when "no product" is
    // picked, matching CreateCardDto's optional (not nullable) field.
    const productIdValue = productId === NO_PRODUCT ? (initial ? null : undefined) : productId;

    const limitUnchanged = initial !== undefined && creditLimitPaise === initial.creditLimitPaise;

    return {
      input: {
        name: name.trim(),
        bank: bank.trim(),
        network,
        ...(productIdValue !== undefined && { productId: productIdValue }),
        ...(sharedLimitPaise === undefined && !limitUnchanged && { creditLimitPaise: creditLimitPaise! }),
        ...(partner && { sharedLimitWithCardId: partner.id }),
        ...(openingOutstandingPaise !== initial?.openingOutstandingPaise && { openingOutstandingPaise: openingOutstandingPaise! }),
        ...(openingDate !== initial?.openingDate && { openingDate }),
        billingDay: billingDayNum,
        dueDay: dueDayNum,
      } as CreateCardInput | UpdateCardInput,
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
    <form className="flex flex-col gap-2" onSubmit={handleSubmit} noValidate>
      <div className="flex flex-col gap-2.5 rounded-2xl border border-slate-100 bg-white p-3 sm:p-4">
        <StepHeading step={1} title="Which card is this?" />

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <Field label="Card name" htmlFor="name" error={errors.name}>
            <Input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. My SimplyCLICK" />
          </Field>
          <Field label="Bank" htmlFor="bank" error={errors.bank}>
            <Input id="bank" value={bank} onChange={(e) => setBank(e.target.value)} onBlur={() => setCommittedBank(bank.trim())} placeholder="e.g. SBI" />
          </Field>
        </div>

        <Field label="Card product (optional)" htmlFor="productId" hint="Links to the catalogue so reward caps and offers can be tracked">
          {productsError && <ErrorState message="Couldn't load card products." onRetry={refetchProducts} />}
          {!productsError && (
            <Combobox
              id="productId"
              items={(products ?? []).filter((p) => !p.archivedAt || p.id === initial?.productId).map((p) => ({ id: p.id, label: `${p.bank} ${p.name}` }))}
              value={productId}
              onSelect={selectProduct}
              placeholder="Search by bank or product name…"
              loading={productsLoading}
              emptyText="No card products in the catalogue yet."
            />
          )}
          {productId !== NO_PRODUCT && (
            <button
              type="button"
              onClick={() => selectProduct(NO_PRODUCT)}
              className="self-start text-xs font-medium text-slate-500 hover:text-slate-700 hover:underline"
            >
              Don't track reward caps/offers for this card
            </button>
          )}
        </Field>

        <Field label="Card network" htmlFor="network">
          <NetworkSelect
            id="network"
            value={network}
            onChange={(next) => {
              setNetwork(next);
              setNetworkChosen(true);
            }}
          />
        </Field>

        <div className="border-t border-slate-100 pt-2.5">
          <StepHeading step={2} title="Credit limit &amp; opening balance" />
          {shareOptions.length > 0 && (
            <div className="mt-2">
              <Field label="Shares its limit with" htmlFor="sharedWith">
                <Select id="sharedWith" value={partner ? sharedWith : OWN_LIMIT} onChange={(e) => setSharedWith(e.target.value)}>
                  <option value={OWN_LIMIT}>No other card (own limit)</option>
                  {shareOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.bank} {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          )}
          <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {sharedLimitPaise === undefined ? (
              <Field label="Credit limit (₹)" htmlFor="creditLimit" error={errors.creditLimit}>
                <Input id="creditLimit" inputMode="decimal" value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} />
              </Field>
            ) : (
              <Field
                label="Shared limit"
                htmlFor="creditLimit"
                hint={initial ? 'Change it with the Limit button on the card' : 'This card will use the existing limit'}
              >
                <Input id="creditLimit" value={formatPaiseAsRupees(sharedLimitPaise)} disabled />
              </Field>
            )}
            <Field label="Opening outstanding (₹)" htmlFor="openingOutstanding" error={errors.openingOutstanding}>
              <Input
                id="openingOutstanding"
                inputMode="decimal"
                disabled={initial?.openingBalanceLocked}
                value={openingOutstanding}
                onChange={(e) => setOpeningOutstanding(e.target.value)}
              />
            </Field>
          </div>
          <div className="mt-2">
            <Field
              label="Opening date"
              htmlFor="openingDate"
              error={errors.openingDate}
              hint={initial?.openingBalanceLocked ? 'To change the opening balance or date, use the Balance button on the card' : undefined}
            >
              <Input id="openingDate" type="date" disabled={initial?.openingBalanceLocked} value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
            </Field>
          </div>
        </div>

        <div className="border-t border-slate-100 pt-2.5">
          <StepHeading step={3} title="Billing cycle" />
          <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <Field label="Billing day" htmlFor="billingDay" error={errors.billingDay} hint="Day of month the statement generates">
              <Input id="billingDay" type="number" min={1} max={31} value={billingDay} onChange={(e) => setBillingDay(e.target.value)} />
            </Field>
            <Field label="Due day" htmlFor="dueDay" error={errors.dueDay} hint="Day of month payment is due">
              <Input id="dueDay" type="number" min={1} max={31} value={dueDay} onChange={(e) => setDueDay(e.target.value)} />
            </Field>
          </div>
        </div>
      </div>

      {serverError && <ErrorState message={serverError} />}

      <div className="flex flex-col gap-2 pt-1 sm:flex-row">
        <Button type="submit" variant="primary" size="md" disabled={submitting} className="flex-1 py-2.5 text-base shadow-sm sm:flex-none">
          {submitting ? 'Saving…' : initial ? 'Save changes' : 'Add card'}
        </Button>
        <Button type="button" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
