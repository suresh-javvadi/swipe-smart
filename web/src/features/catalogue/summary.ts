// Plain-language descriptions of catalogue data, used on the product page,
// in the history, and for the review step before anything is saved.
import { networkLabel, type CardNetwork } from '../../components/cardNetwork';
import type { Cap, CapPeriod, CapUnit, CatalogueChange, OfferFields, Product, RuleFields } from './types';
import { bpsToPercentString } from './values';

export function rupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function dateText(date: string): string {
  return new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function listText(names: readonly string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function pointsText(points: number): string {
  return `${points.toLocaleString('en-IN')} ${points === 1 ? 'point' : 'points'}`;
}

type RateFields = Pick<RuleFields, 'rewardType' | 'points' | 'perAmountPaise' | 'cashbackBps'>;

export function rateText(rule: RateFields): string {
  return rule.rewardType === 'POINTS'
    ? `${pointsText(rule.points)} for every ${rupees(rule.perAmountPaise)}`
    : `${bpsToPercentString(rule.cashbackBps)}% cashback`;
}

type WhereFields = Pick<RuleFields, 'merchantName' | 'categoryName' | 'channel'>;

function whereText(rule: WhereFields, names?: readonly string[]): string {
  const channel = rule.channel ? `${rule.channel.toLowerCase()} ` : '';
  if (rule.merchantName) return `at ${listText(names ?? [rule.merchantName])}${rule.channel ? ` (${channel.trim()})` : ''}`;
  if (rule.categoryName) return `on ${channel}${listText(names ?? [rule.categoryName])}`;
  return rule.channel ? `on other eligible ${channel}purchases` : 'on all other eligible purchases';
}

type DescribedRule = Omit<RuleFields, 'id' | 'priority' | 'merchantId' | 'categoryId' | 'capGroupId' | 'validFrom' | 'validTo'>;

export function ruleSentence(rule: DescribedRule, names?: readonly string[]): string {
  if (rule.kind === 'EXCLUDE') {
    const target = listText(names ?? [rule.merchantName ?? rule.categoryName ?? '']);
    return `No rewards on ${target}${rule.channel ? ` (${rule.channel.toLowerCase()})` : ''}.`;
  }
  const afterCap =
    rule.rewardType === 'POINTS'
      ? rule.afterCapPoints > 0 && rateText({ ...rule, points: rule.afterCapPoints })
      : rule.afterCapBps > 0 && rateText({ ...rule, cashbackBps: rule.afterCapBps });
  const cap = rule.capName ? ` Limited by "${rule.capName}", then ${afterCap || 'nothing'}.` : '';
  return `${rateText(rule)} ${whereText(rule, names)}.${cap}`;
}

/** One sentence per distinct rate, listing the shops or categories it covers. */
export function groupedRuleSentences(rules: readonly RuleFields[]): string[] {
  const groups = new Map<string, RuleFields[]>();
  for (const rule of rules) {
    const target = rule.merchantName ? 'shop' : rule.categoryName ? 'category' : 'rest';
    const key = [rule.kind, target, rule.channel, rateText(rule), rule.capName, rule.afterCapPoints, rule.afterCapBps].join('|');
    groups.set(key, [...(groups.get(key) ?? []), rule]);
  }
  return [...groups.values()].map((group) => ruleSentence(group[0], group.map((r) => r.merchantName ?? r.categoryName ?? '').sort()));
}

const periodText: Record<CapPeriod, string> = { CALENDAR_MONTH: 'calendar month', STATEMENT_CYCLE: 'statement cycle' };

export function capAmount(unit: CapUnit, limit: number): string {
  return unit === 'POINTS' ? pointsText(limit) : rupees(limit);
}

export function capSentence(cap: Pick<Cap, 'name' | 'unit' | 'period' | 'limit'>): string {
  return `${cap.name}: at most ${capAmount(cap.unit, cap.limit)} per ${periodText[cap.period]}, for each card.`;
}

export function offerSentence(offer: Omit<OfferFields, 'id' | 'merchantId' | 'title' | 'validFrom' | 'validTo'>): string {
  const discount =
    offer.discountType === 'FLAT'
      ? `${rupees(offer.discountValue)} off`
      : `${offer.discountValue}% off${offer.maxDiscountPaise ? `, up to ${rupees(offer.maxDiscountPaise)}` : ''}`;
  const parts = [`${discount} at ${offer.merchantName}`];
  if (offer.minSpendPaise > 0) parts.push(`minimum ${rupees(offer.minSpendPaise)}`);
  if (offer.usesPerMonth) parts.push(offer.usesPerMonth === 1 ? 'once a month' : `${offer.usesPerMonth} times a month`);
  if (offer.requiredPastSpendPaise) {
    parts.push(`needs ${rupees(offer.requiredPastSpendPaise)} spent in the previous ${offer.requiredPastMonths} months`);
  }
  return `${parts.join(', ')}.`;
}

export function datesText(version: { validFrom: string; validTo: string | null }): string {
  return version.validTo ? `${dateText(version.validFrom)} to ${dateText(version.validTo)}` : `From ${dateText(version.validFrom)}`;
}

export function pointValueSentence(paisePerPoint: number): string {
  return `1 point is worth ${rupees(paisePerPoint)}.`;
}

const entityText: Record<CatalogueChange['entity'], string> = {
  PRODUCT: 'Card product',
  RULE: 'Reward rule',
  CAP: 'Cap',
  OFFER: 'Offer',
  POINT_VALUE: 'Point value',
};

export function changeTitle(change: CatalogueChange): string {
  return `${entityText[change.entity]} ${change.action === 'REPLACED' ? 'changed' : change.action === 'CREATED' ? 'added' : change.action.toLowerCase()}`;
}

/** What one side of a recorded change said, or null when there was nothing. */
export function changeSide(change: CatalogueChange, side: 'before' | 'after'): string | null {
  const value = change[side];
  if (!value) return null;
  switch (change.entity) {
    case 'RULE': {
      const rule = value as unknown as RuleFields;
      return `${ruleSentence(rule)} ${datesText(rule)}`;
    }
    case 'OFFER': {
      const offer = value as unknown as OfferFields;
      return `${offerSentence(offer)} ${datesText(offer)}`;
    }
    case 'POINT_VALUE':
      return `${pointValueSentence(value.paisePerPoint as number)}${value.effectiveFrom ? ` From ${dateText(value.effectiveFrom as string)}` : ''}`;
    case 'CAP':
      return `${String(value.name)}: limit ${(value.limit as number).toLocaleString('en-IN')}${value.unit === 'PAISE' ? ' paise' : ''}${
        value.effectiveFrom ? ` from ${dateText(value.effectiveFrom as string)}` : ''
      }`;
    case 'PRODUCT':
      return [value.bank, value.name, value.network && networkLabel(value.network as CardNetwork), value.description].filter(Boolean).join(', ');
  }
}

export function isCurrent(version: { status: Product['rules'][number]['status'] }): boolean {
  return version.status !== 'ENDED';
}
