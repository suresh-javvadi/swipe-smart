import { useState } from 'react';
import { AmountInput, Field, Input, SegmentedControl } from '../../components/ui';
import { rupeesStringToPaise } from '../cards/money';
import { useListMerchantsQuery } from '../purchases/purchasesApi';
import { useChangeProductMutation } from './catalogueApi';
import { MerchantPicker } from './MerchantPicker';
import { ReviewForm } from './ReviewForm';
import { dateText, offerSentence } from './summary';
import type { Offer, OfferInput, Product } from './types';
import { paiseToInput, parseCount, parseOptionalCount, parseOptionalRupees, today } from './values';

/** Adds an offer, or replaces `offer` from a date on. */
export function OfferForm({ product, offer, onDone }: { product: Product; offer?: Offer; onDone: () => void }) {
  const { data: merchants } = useListMerchantsQuery();
  const [change] = useChangeProductMutation();
  const [merchantId, setMerchantId] = useState(offer?.merchantId ?? '');
  const [title, setTitle] = useState(offer?.title ?? '');
  const [discountType, setDiscountType] = useState<Offer['discountType']>(offer?.discountType ?? 'FLAT');
  const [value, setValue] = useState(offer ? (offer.discountType === 'FLAT' ? paiseToInput(offer.discountValue) : String(offer.discountValue)) : '');
  const [maxDiscount, setMaxDiscount] = useState(paiseToInput(offer?.maxDiscountPaise));
  const [minSpend, setMinSpend] = useState(paiseToInput(offer?.minSpendPaise));
  const [uses, setUses] = useState(offer?.usesPerMonth ? String(offer.usesPerMonth) : '');
  const [pastSpend, setPastSpend] = useState(paiseToInput(offer?.requiredPastSpendPaise));
  const [pastMonths, setPastMonths] = useState(offer?.requiredPastMonths ? String(offer.requiredPastMonths) : '');
  const [effectiveFrom, setEffectiveFrom] = useState(today());
  const [validTo, setValidTo] = useState(offer?.validTo ?? '');

  function build(): OfferInput | string {
    const isFlat = discountType === 'FLAT';
    const discountValue = isFlat ? rupeesStringToPaise(value) : parseCount(value);
    const maxDiscountPaise = isFlat ? undefined : parseOptionalRupees(maxDiscount);
    const minSpendPaise = parseOptionalRupees(minSpend);
    const usesPerMonth = parseOptionalCount(uses);
    const requiredPastSpendPaise = parseOptionalRupees(pastSpend);
    const requiredPastMonths = parseOptionalCount(pastMonths);

    if (!merchantId) return 'Pick a shop.';
    if (!title.trim()) return 'Enter a title.';
    if (!discountValue) return isFlat ? 'Enter the discount in rupees.' : 'Enter the discount as a whole percentage.';
    if (!isFlat && discountValue > 100) return 'The discount cannot be over 100%.';
    if (maxDiscountPaise === null || maxDiscountPaise === 0) return 'Enter the most it can take off, or leave it blank.';
    if (minSpendPaise === null) return 'Enter the minimum spend, or leave it blank.';
    if (usesPerMonth === null || usesPerMonth === 0) return 'Enter the uses per month, or leave it blank.';
    if (requiredPastSpendPaise === null || requiredPastSpendPaise === 0 || requiredPastMonths === null || requiredPastMonths === 0) {
      return 'Enter the previous spend and months, or leave both blank.';
    }
    if ((requiredPastSpendPaise === undefined) !== (requiredPastMonths === undefined)) return 'Previous spend needs both an amount and a number of months.';
    if (!effectiveFrom) return 'Pick the date it starts.';
    if (validTo && validTo < effectiveFrom) return 'The last day cannot be before the start date.';
    return {
      merchantId,
      title: title.trim(),
      discountType,
      discountValue,
      ...(maxDiscountPaise && { maxDiscountPaise }),
      ...(minSpendPaise && { minSpendPaise }),
      ...(usesPerMonth && { usesPerMonth }),
      ...(requiredPastSpendPaise && { requiredPastSpendPaise, requiredPastMonths }),
      effectiveFrom,
      ...(validTo && { validTo }),
    };
  }

  const summarize = (input: OfferInput) => [
    offerSentence({
      merchantName: merchants?.find((m) => m.id === input.merchantId)?.name ?? '',
      discountType: input.discountType,
      discountValue: input.discountValue,
      maxDiscountPaise: input.maxDiscountPaise ?? null,
      minSpendPaise: input.minSpendPaise ?? 0,
      usesPerMonth: input.usesPerMonth ?? null,
      requiredPastSpendPaise: input.requiredPastSpendPaise ?? null,
      requiredPastMonths: input.requiredPastMonths ?? null,
    }),
    `Starts ${dateText(input.effectiveFrom)}${input.validTo ? ` and ends ${dateText(input.validTo)}` : ''}.`,
    ...(offer ? ['Uses already recorded this month still count.'] : []),
  ];

  return (
    <ReviewForm
      build={build}
      summarize={summarize}
      save={(body) => change({ id: product.id, path: offer ? `/offers/${offer.id}/replace` : '/offers', method: 'POST', body }).unwrap()}
      onDone={onDone}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Shop" htmlFor="offer-merchant">
          <MerchantPicker id="offer-merchant" value={merchantId} onSelect={setMerchantId} />
        </Field>
        <Field label="Title" htmlFor="offer-title">
          <Input id="offer-title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. ₹120 off food orders" />
        </Field>
      </div>
      <SegmentedControl
        options={[
          { value: 'FLAT', label: 'Rupees off' },
          { value: 'PERCENT', label: 'Percent off' },
        ]}
        value={discountType}
        onChange={(next) => {
          setDiscountType(next);
          setValue('');
        }}
      />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label={discountType === 'FLAT' ? 'Discount' : 'Discount (%)'} htmlFor="offer-value">
          {discountType === 'FLAT' ? (
            <AmountInput id="offer-value" value={value} onChange={(e) => setValue(e.target.value)} />
          ) : (
            <Input id="offer-value" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} />
          )}
        </Field>
        {discountType === 'PERCENT' && (
          <Field label="Up to" htmlFor="offer-max">
            <AmountInput id="offer-max" value={maxDiscount} onChange={(e) => setMaxDiscount(e.target.value)} />
          </Field>
        )}
        <Field label="Minimum spend" htmlFor="offer-min">
          <AmountInput id="offer-min" value={minSpend} onChange={(e) => setMinSpend(e.target.value)} />
        </Field>
        <Field label="Uses a month" htmlFor="offer-uses">
          <Input id="offer-uses" inputMode="numeric" value={uses} onChange={(e) => setUses(e.target.value)} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Needs previous spend" htmlFor="offer-past">
          <AmountInput id="offer-past" value={pastSpend} onChange={(e) => setPastSpend(e.target.value)} placeholder="Optional" />
        </Field>
        <Field label="In the last (months)" htmlFor="offer-months">
          <Input id="offer-months" inputMode="numeric" value={pastMonths} onChange={(e) => setPastMonths(e.target.value)} placeholder="Optional" />
        </Field>
        <Field label={offer ? 'Change applies from' : 'Starts on'} htmlFor="offer-from">
          <Input id="offer-from" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
        </Field>
        <Field label="Last day (optional)" htmlFor="offer-to">
          <Input id="offer-to" type="date" value={validTo} onChange={(e) => setValidTo(e.target.value)} />
        </Field>
      </div>
    </ReviewForm>
  );
}
