import { useMemo, useState } from 'react';
import { Button, ErrorState, Field, Input, Select } from '../../components/ui';
import { useListCardProductsQuery } from './cardsApi';
import { paiseToRupeesString, rupeesStringToPaise } from './money';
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

export function CardForm({ initial, onSubmit, onCancel, submitting, serverError }: CardFormProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [bank, setBank] = useState(initial?.bank ?? '');
  const [productId, setProductId] = useState(initial?.productId ?? NO_PRODUCT);
  const [productSearch, setProductSearch] = useState('');
  const [creditLimit, setCreditLimit] = useState(initial ? paiseToRupeesString(initial.creditLimitPaise) : '');
  const [openingOutstanding, setOpeningOutstanding] = useState(
    initial ? paiseToRupeesString(initial.openingOutstandingPaise) : '0.00',
  );
  const [openingDate, setOpeningDate] = useState(initial?.openingDate ?? '');
  const [billingDay, setBillingDay] = useState(initial ? String(initial.billingDay) : '');
  const [dueDay, setDueDay] = useState(initial ? String(initial.dueDay) : '');
  const [errors, setErrors] = useState<FieldErrors>({});

  const { data: products, isLoading: productsLoading, isError: productsError, refetch: refetchProducts } = useListCardProductsQuery();

  const filteredProducts = useMemo(() => {
    if (!products) return [];
    const q = productSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => p.name.toLowerCase().includes(q) || p.bank.toLowerCase().includes(q));
  }, [products, productSearch]);

  function validate(): { input: CreateCardInput | UpdateCardInput } | { errors: FieldErrors } {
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

    // Editing: an explicit null unlinks the product; omitting the field
    // (not done here, since this form always controls productId) would
    // leave it unchanged. Creating: omit entirely when "no product" is
    // picked, matching CreateCardDto's optional (not nullable) field.
    const productIdValue = productId === NO_PRODUCT ? (initial ? null : undefined) : productId;

    return {
      input: {
        name: name.trim(),
        bank: bank.trim(),
        ...(productIdValue !== undefined && { productId: productIdValue }),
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
    <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      <Field label="Card name" htmlFor="name" error={errors.name}>
        <Input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. My SimplyCLICK" />
      </Field>

      <Field label="Bank" htmlFor="bank" error={errors.bank}>
        <Input id="bank" value={bank} onChange={(e) => setBank(e.target.value)} placeholder="e.g. SBI" />
      </Field>

      <Field label="Card product (optional)" htmlFor="productId">
        {productsLoading && <p className="text-sm text-slate-500">Loading card products…</p>}
        {productsError && <ErrorState message="Couldn't load card products." onRetry={refetchProducts} />}
        {!productsLoading && !productsError && products && (
          <div className="flex flex-col gap-2">
            {products.length > 5 && (
              <Input
                id="productSearch"
                type="search"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Search by bank or product name…"
              />
            )}
            <Select id="productId" value={productId} onChange={(e) => setProductId(e.target.value)}>
              <option value={NO_PRODUCT}>No product — don't track reward caps/offers for this card</option>
              {filteredProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.bank} — {p.name}
                </option>
              ))}
            </Select>
            {products.length === 0 && <p className="text-sm text-slate-500">No card products in the catalogue yet.</p>}
          </div>
        )}
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Credit limit (Rs)" htmlFor="creditLimit" error={errors.creditLimit}>
          <Input id="creditLimit" inputMode="decimal" value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} />
        </Field>
        <Field label="Opening outstanding (Rs)" htmlFor="openingOutstanding" error={errors.openingOutstanding}>
          <Input
            id="openingOutstanding"
            inputMode="decimal"
            value={openingOutstanding}
            onChange={(e) => setOpeningOutstanding(e.target.value)}
          />
        </Field>
      </div>

      <Field label="Opening date" htmlFor="openingDate" error={errors.openingDate}>
        <Input id="openingDate" type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Billing day" htmlFor="billingDay" error={errors.billingDay} hint="Day of month the statement generates">
          <Input id="billingDay" type="number" min={1} max={31} value={billingDay} onChange={(e) => setBillingDay(e.target.value)} />
        </Field>
        <Field label="Due day" htmlFor="dueDay" error={errors.dueDay} hint="Day of month payment is due">
          <Input id="dueDay" type="number" min={1} max={31} value={dueDay} onChange={(e) => setDueDay(e.target.value)} />
        </Field>
      </div>

      {serverError && <ErrorState message={serverError} />}

      <div className="flex gap-2 pt-1">
        <Button type="submit" variant="primary" disabled={submitting}>
          {submitting ? 'Saving…' : initial ? 'Save changes' : 'Add card'}
        </Button>
        <Button type="button" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
