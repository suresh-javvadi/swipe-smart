import { useState } from 'react';
import { AmountInput, Button, Field, Input, SegmentedControl, Select } from '../../components/ui';
import { rupeesStringToPaise } from '../cards/money';
import { useListCategoriesQuery, useListMerchantsQuery } from '../purchases/purchasesApi';
import type { Channel } from '../purchases/types';
import { useChangeProductMutation } from './catalogueApi';
import { CategoryPicker, MerchantPicker } from './MerchantPicker';
import { ReviewForm } from './ReviewForm';
import { capSentence, dateText, ruleSentence } from './summary';
import type { Product, RewardType, Rule, RuleInput } from './types';
import { bpsToPercentString, earliestStart, paiseToInput, parseCount, parseOptionalCount, parsePercent } from './values';

type Target = 'ALL' | 'MERCHANT' | 'CATEGORY';

/** Adds a rule, or replaces `rule` from a date on. */
export function RuleForm({ product, rule, onDone }: { product: Product; rule?: Rule; onDone: () => void }) {
  const { data: merchants } = useListMerchantsQuery();
  const { data: categories } = useListCategoriesQuery();
  const [change] = useChangeProductMutation();

  const [kind, setKind] = useState<Rule['kind']>(rule?.kind ?? 'EARN');
  const [target, setTarget] = useState<Target>(rule ? (rule.merchantId ? 'MERCHANT' : rule.categoryId ? 'CATEGORY' : 'ALL') : 'MERCHANT');
  const [merchantId, setMerchantId] = useState(rule?.merchantId ?? '');
  const [categoryId, setCategoryId] = useState(rule?.categoryId ?? '');
  const [channel, setChannel] = useState<Channel | 'ANY'>(rule?.channel ?? 'ANY');
  const [rewardType, setRewardType] = useState<RewardType>(rule?.rewardType ?? product.rewardType);
  const [points, setPoints] = useState(rule?.points ? String(rule.points) : '');
  const [per, setPer] = useState(rule && rule.kind === 'EARN' && rule.rewardType === 'POINTS' ? paiseToInput(rule.perAmountPaise) : '100');
  const [percent, setPercent] = useState(rule?.cashbackBps ? bpsToPercentString(rule.cashbackBps) : '');
  const [capGroupId, setCapGroupId] = useState(rule?.capGroupId ?? '');
  const [afterCap, setAfterCap] = useState(
    rule?.capGroupId ? (rule.rewardType === 'POINTS' ? String(rule.afterCapPoints) : bpsToPercentString(rule.afterCapBps)) : '0',
  );
  const [effectiveFrom, setEffectiveFrom] = useState(earliestStart(product.lastRewardedDate));
  const [validTo, setValidTo] = useState(rule?.validTo ?? '');
  const [priority, setPriority] = useState(rule && rule.kind === 'EARN' ? String(rule.priority) : '');
  const [showMore, setShowMore] = useState(false);

  const isPoints = rewardType === 'POINTS';
  const targets: { value: Target; label: string }[] = [
    { value: 'MERCHANT', label: 'A shop' },
    { value: 'CATEGORY', label: 'A category' },
    ...(kind === 'EARN' ? [{ value: 'ALL' as const, label: 'Everything else' }] : []),
  ];
  const caps = product.caps.filter((c) => (c.unit === 'POINTS') === isPoints);

  function build(): RuleInput | string {
    if (target === 'MERCHANT' && !merchantId) return 'Pick a shop.';
    if (target === 'CATEGORY' && !categoryId) return 'Pick a category.';
    if (!effectiveFrom) return 'Pick the date it starts.';
    if (validTo && validTo < effectiveFrom) return 'The last day cannot be before the start date.';
    const common = {
      kind,
      ...(target === 'MERCHANT' && { merchantId }),
      ...(target === 'CATEGORY' && { categoryId }),
      ...(channel !== 'ANY' && { channel }),
      effectiveFrom,
      ...(validTo && { validTo }),
    };
    if (kind === 'EXCLUDE') return common;

    const priorityNumber = parseOptionalCount(priority);
    if (priorityNumber === null || (priorityNumber ?? 0) > 1000) return 'Priority must be a whole number up to 1000.';
    const cap = caps.find((c) => c.id === capGroupId);
    const earning = { ...common, rewardType, ...(priorityNumber !== undefined && { priority: priorityNumber }), ...(cap && { capGroupId: cap.id }) };
    if (isPoints) {
      const pointCount = parseCount(points);
      const perAmountPaise = rupeesStringToPaise(per);
      const afterCapPoints = parseCount(afterCap || '0');
      if (!pointCount) return 'Enter how many points are earned, as a whole number.';
      if (!perAmountPaise) return 'Enter the amount those points are earned on.';
      if (afterCapPoints === null) return 'Enter the points earned after the cap, or 0.';
      return { ...earning, points: pointCount, perAmountPaise, ...(cap && { afterCapPoints }) };
    }
    const cashbackBps = parsePercent(percent);
    const afterCapBps = parsePercent(afterCap || '0');
    if (!cashbackBps) return 'Enter the cashback as a percentage, such as 5 or 1.5.';
    if (afterCapBps === null) return 'Enter the cashback after the cap, or 0.';
    return { ...earning, cashbackBps, ...(cap && { afterCapBps }) };
  }

  function summarize(input: RuleInput): string[] {
    const cap = product.caps.find((c) => c.id === input.capGroupId);
    const sentence = ruleSentence({
      kind: input.kind,
      rewardType: input.rewardType ?? product.rewardType,
      merchantName: merchants?.find((m) => m.id === input.merchantId)?.name ?? null,
      categoryName: categories?.find((c) => c.id === input.categoryId)?.name ?? null,
      channel: input.channel ?? null,
      points: input.points ?? 0,
      perAmountPaise: input.perAmountPaise ?? 0,
      cashbackBps: input.cashbackBps ?? 0,
      capName: cap?.name ?? null,
      afterCapPoints: input.afterCapPoints ?? 0,
      afterCapBps: input.afterCapBps ?? 0,
    });
    const starts = `Starts ${dateText(input.effectiveFrom)}${input.validTo ? ` and ends ${dateText(input.validTo)}` : ''}.`;
    return [sentence, ...(cap ? [capSentence(cap)] : []), starts, ...(rule ? ['Purchases before that keep the old rule.'] : [])];
  }

  return (
    <ReviewForm
      build={build}
      summarize={summarize}
      save={(body) => change({ id: product.id, path: rule ? `/rules/${rule.id}/replace` : '/rules', method: 'POST', body }).unwrap()}
      onDone={onDone}
    >
      <div className="flex flex-wrap gap-2">
        {!rule && (
          <SegmentedControl
            options={[
              { value: 'EARN', label: 'Earns' },
              { value: 'EXCLUDE', label: 'Earns nothing' },
            ]}
            value={kind}
            onChange={(next) => {
              setKind(next);
              if (next === 'EXCLUDE' && target === 'ALL') setTarget('MERCHANT');
            }}
          />
        )}
        <SegmentedControl options={targets} value={target} onChange={setTarget} />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {target === 'MERCHANT' && (
          <Field label="Shop" htmlFor="rule-merchant">
            <MerchantPicker id="rule-merchant" value={merchantId} onSelect={setMerchantId} />
          </Field>
        )}
        {target === 'CATEGORY' && (
          <Field label="Category" htmlFor="rule-category">
            <CategoryPicker id="rule-category" value={categoryId} onSelect={setCategoryId} />
          </Field>
        )}
        <Field label="Where" htmlFor="rule-channel">
          <Select id="rule-channel" value={channel} onChange={(e) => setChannel(e.target.value as Channel | 'ANY')}>
            <option value="ANY">Online and offline</option>
            <option value="ONLINE">Online only</option>
            <option value="OFFLINE">Offline only</option>
          </Select>
        </Field>
      </div>

      {kind === 'EARN' && (
        <>
          {isPoints ? (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Points" htmlFor="rule-points">
                <Input id="rule-points" inputMode="numeric" value={points} onChange={(e) => setPoints(e.target.value)} />
              </Field>
              <Field label="For every" htmlFor="rule-per">
                <AmountInput id="rule-per" value={per} onChange={(e) => setPer(e.target.value)} />
              </Field>
            </div>
          ) : (
            <Field label="Cashback (%)" htmlFor="rule-percent">
              <Input id="rule-percent" inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} />
            </Field>
          )}
          {caps.length > 0 && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Cap" htmlFor="rule-cap">
                <Select id="rule-cap" value={capGroupId} onChange={(e) => setCapGroupId(e.target.value)}>
                  <option value="">No cap</option>
                  {caps.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
              {capGroupId && (
                <Field label={isPoints ? 'Points after the cap' : 'After the cap (%)'} htmlFor="rule-after">
                  <Input id="rule-after" inputMode="decimal" value={afterCap} onChange={(e) => setAfterCap(e.target.value)} />
                </Field>
              )}
            </div>
          )}
        </>
      )}

      <Field label={rule ? 'Change applies from' : 'Starts on'} htmlFor="rule-from">
        <Input id="rule-from" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
      </Field>

      {showMore ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Last day (optional)" htmlFor="rule-to">
            <Input id="rule-to" type="date" value={validTo} onChange={(e) => setValidTo(e.target.value)} />
          </Field>
          {kind === 'EARN' && (
            <>
              <Field label="Reward" htmlFor="rule-type">
                <Select
                  id="rule-type"
                  value={rewardType}
                  onChange={(e) => {
                    setRewardType(e.target.value as RewardType);
                    setCapGroupId('');
                    setAfterCap('0');
                  }}
                >
                  <option value="POINTS">Points</option>
                  <option value="CASHBACK">Cashback</option>
                </Select>
              </Field>
              <Field label="Priority" htmlFor="rule-priority" hint="Lowest wins. Blank: most specific wins">
                <Input id="rule-priority" inputMode="numeric" value={priority} onChange={(e) => setPriority(e.target.value)} />
              </Field>
            </>
          )}
        </div>
      ) : (
        <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => setShowMore(true)}>
          More options
        </Button>
      )}
    </ReviewForm>
  );
}
