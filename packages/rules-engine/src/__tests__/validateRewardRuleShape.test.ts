import { validateRewardRuleShape } from '../validateRewardRuleShape';
import type { CapGroupInput, RewardRuleInput } from '../types';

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

const pointsCap: CapGroupInput = { id: 'cap-points', productId: 'product-1', limit: 1000, unit: 'POINTS', period: 'CALENDAR_MONTH' };
const paiseCap: CapGroupInput = { id: 'cap-paise', productId: 'product-1', limit: 1000, unit: 'PAISE', period: 'CALENDAR_MONTH' };
const capGroupsById = new Map([[pointsCap.id, pointsCap], [paiseCap.id, paiseCap]]);

describe('validateRewardRuleShape', () => {
  it('accepts a well-formed POINTS rule with a matching POINTS cap', () => {
    const r = rule({ capGroupId: 'cap-points' });
    expect(validateRewardRuleShape([r], capGroupsById)).toEqual([]);
  });

  it('accepts a well-formed CASHBACK rule with a matching PAISE cap', () => {
    const r = rule({ rewardType: 'CASHBACK', points: 0, afterCapPoints: 0, cashbackBps: 500, capGroupId: 'cap-paise' });
    expect(validateRewardRuleShape([r], capGroupsById)).toEqual([]);
  });

  it('accepts a CASHBACK rule with no cap at all', () => {
    const r = rule({ rewardType: 'CASHBACK', points: 0, afterCapPoints: 0, cashbackBps: 500, capGroupId: null });
    expect(validateRewardRuleShape([r], capGroupsById)).toEqual([]);
  });

  it('never flags an EXCLUDE rule, regardless of its other fields', () => {
    const r = rule({ kind: 'EXCLUDE', cashbackBps: 999, afterCapBps: 999 });
    expect(validateRewardRuleShape([r], capGroupsById)).toEqual([]);
  });

  it('rejects a CASHBACK rule pointed at a POINTS-unit cap -- the concrete silent-miscalculation bug this guards against', () => {
    const r = rule({ rewardType: 'CASHBACK', points: 0, afterCapPoints: 0, cashbackBps: 500, capGroupId: 'cap-points' });
    const problems = validateRewardRuleShape([r], capGroupsById);
    expect(problems).toHaveLength(1);
    expect(problems[0].reason).toContain('unit POINTS (expected PAISE)');
  });

  it('rejects a POINTS rule pointed at a PAISE-unit cap', () => {
    const r = rule({ capGroupId: 'cap-paise' });
    const problems = validateRewardRuleShape([r], capGroupsById);
    expect(problems[0].reason).toContain('unit PAISE (expected POINTS)');
  });

  it('rejects a POINTS rule with a non-zero cashbackBps (unused field must be inert)', () => {
    const r = rule({ cashbackBps: 100 });
    expect(validateRewardRuleShape([r], capGroupsById)[0].reason).toContain('cashbackBps is non-zero');
  });

  it('rejects a POINTS rule with a non-zero afterCapBps', () => {
    const r = rule({ afterCapBps: 100 });
    expect(validateRewardRuleShape([r], capGroupsById)[0].reason).toContain('afterCapBps is non-zero');
  });

  it('rejects a CASHBACK rule with a non-zero points', () => {
    const r = rule({ rewardType: 'CASHBACK', afterCapPoints: 0, cashbackBps: 500, points: 5 });
    expect(validateRewardRuleShape([r], capGroupsById)[0].reason).toContain('points is non-zero');
  });

  it('rejects a CASHBACK rule with a non-zero afterCapPoints', () => {
    const r = rule({ rewardType: 'CASHBACK', points: 0, cashbackBps: 500, afterCapPoints: 1 });
    expect(validateRewardRuleShape([r], capGroupsById)[0].reason).toContain('afterCapPoints is non-zero');
  });

  it('rejects cashbackBps outside 0..10000', () => {
    const r = rule({ rewardType: 'CASHBACK', points: 0, afterCapPoints: 0, cashbackBps: 10001 });
    expect(validateRewardRuleShape([r], capGroupsById)[0].reason).toContain('must be between 0 and 10000');
  });

  it('rejects afterCapBps set without a capGroupId', () => {
    const r = rule({ rewardType: 'CASHBACK', points: 0, afterCapPoints: 0, cashbackBps: 500, afterCapBps: 200, capGroupId: null });
    expect(validateRewardRuleShape([r], capGroupsById)[0].reason).toContain('meaningless without a cap');
  });

  it('rejects a capGroupId that does not exist', () => {
    const r = rule({ capGroupId: 'missing-cap' });
    expect(validateRewardRuleShape([r], capGroupsById)[0].reason).toContain('does not match any known CapGroup');
  });
});
