import { useMemo, useState } from 'react';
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

      <div className="field">
        <label htmlFor="productSearch">Card product (optional)</label>
        {productsLoading && <p className="status-message">Loading card products…</p>}
        {productsError && (
          <div className="status-message status-error" role="alert">
            <p>Couldn't load card products.</p>
            <button type="button" onClick={() => refetchProducts()}>
              Retry
            </button>
          </div>
        )}
        {!productsLoading && !productsError && products && (
          <>
            {products.length > 5 && (
              <input
                id="productSearch"
                type="search"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Search by bank or product name…"
              />
            )}
            <select id="productId" value={productId} onChange={(e) => setProductId(e.target.value)}>
              <option value={NO_PRODUCT}>No product — don't track reward caps/offers for this card</option>
              {filteredProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.bank} — {p.name}
                </option>
              ))}
            </select>
            {products.length === 0 && <p className="status-message">No card products in the catalogue yet.</p>}
          </>
        )}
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
