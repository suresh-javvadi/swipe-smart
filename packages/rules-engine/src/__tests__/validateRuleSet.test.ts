import { validateRuleSet } from '../validateRuleSet';
import type { RewardRuleInput } from '../types';

function rule(overrides: Partial<RewardRuleInput> = {}): RewardRuleInput {
  return {
    id: 'rule-1',
    productId: 'product-1',
    kind: 'EARN',
    rewardType: 'POINTS',
    priority: 0,
    merchantId: null,
    categoryId: null,
    channel: null,
    points: 10,
    cashbackBps: 0,
    perAmountPaise: 10000,
    capGroupId: null,
    afterCapPoints: 1,
    afterCapBps: 0,
    validFrom: '2026-01-01',
    validTo: null,
    ...overrides,
  };
}

describe('validateRuleSet', () => {
  it('flags two catch-all EARN rules on the same product sharing a priority (they always co-match)', () => {
    const a = rule({ id: 'a' });
    const b = rule({ id: 'b' });
    const problems = validateRuleSet([a, b]);
    expect(problems).toHaveLength(1);
    expect(problems[0].ruleIds.sort()).toEqual(['a', 'b']);
  });

  it('does not flag two merchant-specific EARN rules for different merchants, even at the same priority', () => {
    const a = rule({ id: 'a', merchantId: 'swiggy' });
    const b = rule({ id: 'b', merchantId: 'dominos' });
    expect(validateRuleSet([a, b])).toHaveLength(0);
  });

  it('flags two merchant-specific EARN rules for the SAME merchant at the same priority', () => {
    const a = rule({ id: 'a', merchantId: 'swiggy' });
    const b = rule({ id: 'b', merchantId: 'swiggy' });
    expect(validateRuleSet([a, b])).toHaveLength(1);
  });

  it('does not flag rules at different priorities', () => {
    const a = rule({ id: 'a', priority: 0 });
    const b = rule({ id: 'b', priority: 10 });
    expect(validateRuleSet([a, b])).toHaveLength(0);
  });

  it('does not flag rules whose validity windows never overlap, even if conditions could otherwise coincide', () => {
    const a = rule({ id: 'a', validFrom: '2026-01-01', validTo: '2026-06-30' });
    const b = rule({ id: 'b', validFrom: '2026-07-01', validTo: null });
    expect(validateRuleSet([a, b])).toHaveLength(0);
  });

  it('does not flag rules restricted to different, mutually exclusive channels', () => {
    const a = rule({ id: 'a', channel: 'ONLINE' });
    const b = rule({ id: 'b', channel: 'OFFLINE' });
    expect(validateRuleSet([a, b])).toHaveLength(0);
  });

  it('does not flag rules on different card products', () => {
    const a = rule({ id: 'a', productId: 'sbi' });
    const b = rule({ id: 'b', productId: 'hdfc' });
    expect(validateRuleSet([a, b])).toHaveLength(0);
  });

  it('never flags EXCLUDE rules, or an EXCLUDE/EARN pair, since EXCLUDE always overrides EARN', () => {
    const exclude1 = rule({ id: 'ex1', kind: 'EXCLUDE', categoryId: 'fuel' });
    const exclude2 = rule({ id: 'ex2', kind: 'EXCLUDE', categoryId: 'fuel' });
    const earn = rule({ id: 'earn', kind: 'EARN', categoryId: 'fuel' });
    expect(validateRuleSet([exclude1, exclude2, earn])).toHaveLength(0);
  });

  it('flags a category-specific rule overlapping a same-priority catch-all rule', () => {
    const categoryRule = rule({ id: 'cat', categoryId: 'food-delivery' });
    const catchAll = rule({ id: 'catch-all' });
    expect(validateRuleSet([categoryRule, catchAll])).toHaveLength(1);
  });

  it('does not flag two category-specific EARN rules for different categories', () => {
    const a = rule({ id: 'a', categoryId: 'food-delivery' });
    const b = rule({ id: 'b', categoryId: 'fuel' });
    expect(validateRuleSet([a, b])).toHaveLength(0);
  });
});
