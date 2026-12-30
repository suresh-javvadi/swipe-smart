import { useState } from 'react';
import { AmountInput, Field, Input, SegmentedControl, Select } from '../../components/ui';
import { rupeesStringToPaise } from '../cards/money';
import { useListCategoriesQuery } from '../purchases/purchasesApi';
import { useChangeProductMutation, useCreateProductMutation } from './catalogueApi';
import { CategoryChecklist } from './MerchantPicker';
import { ReviewForm } from './ReviewForm';
import { dateText, listText, pointValueSentence, rateText } from './summary';
import type { CreateProductInput, Product, ProductDetailsInput, RewardType } from './types';
import { parseCount, parseOptionalRupees, parsePercent, today } from './values';

const NETWORKS = ['Visa', 'Mastercard', 'RuPay', 'American Express', 'Diners Club'];

function useDetails(initial?: Product) {
  const [bank, setBank] = useState(initial?.bank ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [network, setNetwork] = useState(initial?.network ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');

  const build = (): ProductDetailsInput | string => {
    if (!bank.trim()) return 'Enter the bank.';
    if (!name.trim()) return 'Enter the card name.';
    return { bank: bank.trim(), name: name.trim(), network: network || null, description: description.trim() || null };
  };
  const fields = (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Bank" htmlFor="product-bank">
          <Input id="product-bank" maxLength={60} value={bank} onChange={(e) => setBank(e.target.value)} placeholder="e.g. HDFC" />
        </Field>
        <Field label="Card name" htmlFor="product-name">
          <Input id="product-name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Millennia" />
        </Field>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Network (optional)" htmlFor="product-network">
          <Select id="product-network" value={network} onChange={(e) => setNetwork(e.target.value)}>
            <option value="">Not set</option>
            {NETWORKS.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </Select>
        </Field>
        <Field label="Description (optional)" htmlFor="product-description">
          <Input id="product-description" maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </div>
    </>
  );
  return { build, fields };
}

export function EditProductForm({ product, onDone }: { product: Product; onDone: () => void }) {
  const details = useDetails(product);
  const [change] = useChangeProductMutation();
  return (
    <ReviewForm
      build={details.build}
      summarize={(input) => [`${input.bank} ${input.name}`, `Network: ${input.network ?? 'not set'}`, ...(input.description ? [input.description] : [])]}
      save={(body) => change({ id: product.id, path: '', method: 'PATCH', body }).unwrap()}
      onDone={onDone}
    >
      {details.fields}
    </ReviewForm>
  );
}

export function CreateProductForm({ onDone, onCreated }: { onDone: () => void; onCreated: (id: string) => void }) {
  const details = useDetails();
  const { data: categories } = useListCategoriesQuery();
  const [create] = useCreateProductMutation();
  const [rewardType, setRewardType] = useState<RewardType>('POINTS');
  const [points, setPoints] = useState('');
  const [per, setPer] = useState('100');
  const [pointValue, setPointValue] = useState('');
  const [percent, setPercent] = useState('');
  const [excluded, setExcluded] = useState<string[]>([]);
  const [effectiveFrom, setEffectiveFrom] = useState(today());

  function build(): CreateProductInput | string {
    const base = details.build();
    if (typeof base === 'string') return base;
    if (!effectiveFrom) return 'Pick the date these rewards start.';
    const common = { ...base, rewardType, effectiveFrom, excludedCategoryIds: excluded };

    if (rewardType === 'CASHBACK') {
      const cashbackBps = parsePercent(percent);
      if (!cashbackBps) return 'Enter the basic cashback as a percentage, such as 1 or 1.5.';
      return { ...common, cashbackBps };
    }
    const pointCount = parseCount(points);
    const perAmountPaise = rupeesStringToPaise(per);
    const paisePerPoint = parseOptionalRupees(pointValue);
    if (!pointCount) return 'Enter how many points are earned, as a whole number.';
    if (!perAmountPaise) return 'Enter the amount those points are earned on.';
    if (paisePerPoint === null || paisePerPoint === 0) return 'Enter what one point is worth in rupees, or leave it blank.';
    return { ...common, points: pointCount, perAmountPaise, ...(paisePerPoint && { paisePerPoint }) };
  }

  function summarize(input: CreateProductInput): string[] {
    const names = (categories ?? []).filter((c) => input.excludedCategoryIds?.includes(c.id)).map((c) => c.name);
    const rate = rateText({ rewardType: input.rewardType, points: input.points ?? 0, perAmountPaise: input.perAmountPaise ?? 0, cashbackBps: input.cashbackBps ?? 0 });
    return [
      `${input.bank} ${input.name}${input.network ? ` (${input.network})` : ''}`,
      `${rate} spent on all eligible purchases, from ${dateText(input.effectiveFrom)}.`,
      names.length > 0 ? `No rewards on ${listText(names)}.` : 'No spending is excluded.',
      ...(input.rewardType === 'CASHBACK' ? [] : [input.paisePerPoint ? pointValueSentence(input.paisePerPoint) : 'Point value not set, so points will not count when cards are compared.']),
    ];
  }

  return (
    <ReviewForm build={build} summarize={summarize} save={async (input) => onCreated((await create(input).unwrap()).id)} onDone={onDone}>
      {details.fields}

      <div className="flex flex-col gap-3 border-t border-slate-100 pt-3">
        <SegmentedControl
          options={[
            { value: 'POINTS', label: 'Points' },
            { value: 'CASHBACK', label: 'Cashback' },
          ]}
          value={rewardType}
          onChange={setRewardType}
        />
        {rewardType === 'POINTS' ? (
          <div className="grid grid-cols-3 gap-3">
            <Field label="Points" htmlFor="product-points">
              <Input id="product-points" inputMode="numeric" value={points} onChange={(e) => setPoints(e.target.value)} />
            </Field>
            <Field label="For every" htmlFor="product-per">
              <AmountInput id="product-per" value={per} onChange={(e) => setPer(e.target.value)} />
            </Field>
            <Field label="1 point =" htmlFor="product-value">
              <AmountInput id="product-value" value={pointValue} onChange={(e) => setPointValue(e.target.value)} placeholder="0.25" />
            </Field>
          </div>
        ) : (
          <Field label="Basic cashback (%)" htmlFor="product-percent">
            <Input id="product-percent" inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="1.5" />
          </Field>
        )}
        <Field label="Starts on" htmlFor="product-from" hint="Purchases dated earlier earn nothing">
          <Input id="product-from" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-slate-700">Earns nothing on</span>
          <CategoryChecklist selected={excluded} onChange={setExcluded} />
        </div>
        <p className="text-xs text-slate-500">Bonus rates, caps and offers can be added after saving.</p>
      </div>
    </ReviewForm>
  );
}
