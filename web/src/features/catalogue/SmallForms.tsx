// The one- and two-field changes to a product: exclusions, caps, point value, ending and removing.
import { useState } from 'react';
import { AmountInput, Field, Input, SegmentedControl, Select } from '../../components/ui';
import { rupeesStringToPaise } from '../cards/money';
import { useListCategoriesQuery } from '../purchases/purchasesApi';
import { useChangeProductMutation } from './catalogueApi';
import { CategoryChecklist } from './MerchantPicker';
import { ReviewForm } from './ReviewForm';
import { capAmount, capSentence, dateText, listText, pointValueSentence } from './summary';
import type { Cap, CapPeriod, CapUnit, Product } from './types';
import { earliestStart, paiseToInput, parseCount, today } from './values';

interface FormProps {
  product: Product;
  onDone: () => void;
}

export function ExclusionsForm({ product, onDone }: FormProps) {
  const { data: categories } = useListCategoriesQuery();
  const [change] = useChangeProductMutation();
  const current = product.rules.filter((r) => r.kind === 'EXCLUDE' && r.categoryId && !r.channel && r.status !== 'ENDED').map((r) => r.categoryId!);
  const [selected, setSelected] = useState<string[]>([...new Set(current)]);
  const [effectiveFrom, setEffectiveFrom] = useState(earliestStart(product.lastRewardedDate));
  const names = (ids: readonly string[]) => (categories ?? []).filter((c) => ids.includes(c.id)).map((c) => c.name);

  return (
    <ReviewForm
      build={() => (effectiveFrom ? { categoryIds: selected, effectiveFrom } : 'Pick the date it starts.')}
      summarize={(input) => {
        const earnsAgain = names(current.filter((c) => !input.categoryIds.includes(c)));
        return [
          input.categoryIds.length > 0 ? `No rewards on ${listText(names(input.categoryIds))}.` : 'Every category earns rewards.',
          ...(earnsAgain.length > 0 ? [`${listText(earnsAgain)} will earn again.`] : []),
          `Applies from ${dateText(input.effectiveFrom)}. Earlier purchases stay as they are.`,
        ];
      }}
      save={(body) => change({ id: product.id, path: '/exclusions', method: 'PUT', body }).unwrap()}
      onDone={onDone}
    >
      <CategoryChecklist selected={selected} onChange={setSelected} />
      <Field label="Applies from" htmlFor="exclusions-from">
        <Input id="exclusions-from" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
      </Field>
    </ReviewForm>
  );
}

function CapLimitField({ unit, value, onChange }: { unit: CapUnit; value: string; onChange: (value: string) => void }) {
  return (
    <Field label={unit === 'POINTS' ? 'Most points' : 'Most cashback'} htmlFor="cap-limit">
      {unit === 'POINTS' ? (
        <Input id="cap-limit" inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <AmountInput id="cap-limit" value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </Field>
  );
}

const parseLimit = (unit: CapUnit, value: string) => (unit === 'POINTS' ? parseCount(value) : rupeesStringToPaise(value));

export function CapForm({ product, onDone }: FormProps) {
  const [change] = useChangeProductMutation();
  const [name, setName] = useState('');
  const [unit, setUnit] = useState<CapUnit>(product.rewardType === 'POINTS' ? 'POINTS' : 'PAISE');
  const [limit, setLimit] = useState('');
  const [period, setPeriod] = useState<CapPeriod>('CALENDAR_MONTH');

  return (
    <ReviewForm
      build={() => {
        const parsed = parseLimit(unit, limit);
        if (!name.trim()) return 'Enter a name for the cap.';
        if (!parsed) return 'Enter the most that can be earned.';
        return { name: name.trim(), unit, limit: parsed, period };
      }}
      summarize={(input) => [capSentence(input), 'It has no effect until a reward rule uses it.']}
      save={(body) => change({ id: product.id, path: '/caps', method: 'POST', body }).unwrap()}
      onDone={onDone}
    >
      <Field label="Name" htmlFor="cap-name">
        <Input id="cap-name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Monthly bonus points" />
      </Field>
      <SegmentedControl
        options={[
          { value: 'POINTS', label: 'Points' },
          { value: 'PAISE', label: 'Cashback' },
        ]}
        value={unit}
        onChange={setUnit}
      />
      <div className="grid grid-cols-2 gap-3">
        <CapLimitField unit={unit} value={limit} onChange={setLimit} />
        <Field label="Every" htmlFor="cap-period">
          <Select id="cap-period" value={period} onChange={(e) => setPeriod(e.target.value as CapPeriod)}>
            <option value="CALENDAR_MONTH">Calendar month</option>
            <option value="STATEMENT_CYCLE">Statement cycle</option>
          </Select>
        </Field>
      </div>
    </ReviewForm>
  );
}

export function CapLimitForm({ product, cap, onDone }: FormProps & { cap: Cap }) {
  const [change] = useChangeProductMutation();
  const [limit, setLimit] = useState(cap.unit === 'POINTS' ? String(cap.limit) : paiseToInput(cap.limit));
  const [effectiveFrom, setEffectiveFrom] = useState(earliestStart(product.lastRewardedDate));
  return (
    <ReviewForm
      build={() => {
        const parsed = parseLimit(cap.unit, limit);
        if (!parsed) return 'Enter the most that can be earned.';
        return effectiveFrom ? { limit: parsed, effectiveFrom } : 'Pick the date it starts.';
      }}
      summarize={(input) => [
        `${cap.name} changes from ${capAmount(cap.unit, cap.limit)} to ${capAmount(cap.unit, input.limit)} on ${dateText(input.effectiveFrom)}.`,
        'What is already used still counts.',
      ]}
      save={(body) => change({ id: product.id, path: `/caps/${cap.id}/limit`, method: 'POST', body }).unwrap()}
      onDone={onDone}
    >
      <div className="grid grid-cols-2 gap-3">
        <CapLimitField unit={cap.unit} value={limit} onChange={setLimit} />
        <Field label="Applies from" htmlFor="cap-from">
          <Input id="cap-from" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
        </Field>
      </div>
    </ReviewForm>
  );
}

export function PointValueForm({ product, onDone }: FormProps) {
  const [change] = useChangeProductMutation();
  const [value, setValue] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(today());
  return (
    <ReviewForm
      build={() => {
        const paisePerPoint = rupeesStringToPaise(value);
        if (!paisePerPoint) return 'Enter what one point is worth, such as 0.25.';
        return effectiveFrom ? { paisePerPoint, effectiveFrom } : 'Pick the date it starts.';
      }}
      summarize={(input) => [pointValueSentence(input.paisePerPoint), `Used when comparing cards from ${dateText(input.effectiveFrom)}.`]}
      save={(body) => change({ id: product.id, path: '/point-values', method: 'POST', body }).unwrap()}
      onDone={onDone}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="1 point is worth" htmlFor="value-paise">
          <AmountInput id="value-paise" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0.25" />
        </Field>
        <Field label="Applies from" htmlFor="value-from">
          <Input id="value-from" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
        </Field>
      </div>
    </ReviewForm>
  );
}

/** `path` is the rule or offer, e.g. "/rules/123". */
export function EndForm({ product, path, sentence, onDone }: FormProps & { path: string; sentence: string }) {
  const [change] = useChangeProductMutation();
  const [lastDay, setLastDay] = useState(today());
  return (
    <ReviewForm
      build={() => (lastDay ? { lastDay } : 'Pick the last day.')}
      summarize={(input) => [sentence, `Last day: ${dateText(input.lastDay)}. Rewards already recorded stay as they are.`]}
      save={(body) => change({ id: product.id, path: `${path}/end`, method: 'POST', body }).unwrap()}
      onDone={onDone}
    >
      <p className="text-sm text-slate-700">{sentence}</p>
      <Field label="Last day" htmlFor="end-day">
        <Input id="end-day" type="date" value={lastDay} onChange={(e) => setLastDay(e.target.value)} />
      </Field>
    </ReviewForm>
  );
}
