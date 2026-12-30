import { capRemaining, capUsed, computeEarning, ruleMatches, selectRule } from '../caps';
import type { AccrualRecord, CapGroupInput, PurchaseContext, RewardRuleInput } from '../types';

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
    perAmountPaise: 10000, // Rs 100
    capGroupId: null,
    afterCapPoints: 1,
    afterCapBps: 0,
    validFrom: '2026-01-01',
    validTo: null,
    ...overrides,
  };
}

function accrual(overrides: Partial<AccrualRecord> = {}): AccrualRecord {
  return {
    cardId: 'card-1',
    ruleId: 'earn-rule',
    purchaseDate: '2026-12-01',
    pointsEarned: null,
    cashbackPaise: null,
    reversedPointsEarned: 0,
    reversedCashbackPaise: 0,
    ...overrides,
  };
}

const ctx: PurchaseContext = { merchantId: 'swiggy', categoryId: 'food-delivery', channel: 'ONLINE', date: '2026-06-15' };

describe('ruleMatches', () => {
  it('matches a catch-all rule (no merchant, no category)', () => {
    expect(ruleMatches(rule(), ctx)).toBe(true);
  });

  it('rejects a rule outside its validity window', () => {
    expect(ruleMatches(rule({ validFrom: '2026-07-01' }), ctx)).toBe(false);
    expect(ruleMatches(rule({ validTo: '2026-05-31' }), ctx)).toBe(false);
  });

  it('rejects a rule restricted to the other channel', () => {
    expect(ruleMatches(rule({ channel: 'OFFLINE' }), ctx)).toBe(false);
  });

  it('matches by merchant when set, ignoring category', () => {
    expect(ruleMatches(rule({ merchantId: 'swiggy', categoryId: 'something-else' }), ctx)).toBe(true);
    expect(ruleMatches(rule({ merchantId: 'dominos' }), ctx)).toBe(false);
  });

  it('matches by category when merchant is not set', () => {
    expect(ruleMatches(rule({ categoryId: 'food-delivery' }), ctx)).toBe(true);
    expect(ruleMatches(rule({ categoryId: 'fuel' }), ctx)).toBe(false);
  });

  // Audit finding A1: a native Date (what Prisma returns for every @db.Date
  // column) must be rejected loudly here, not silently misread via NaN
  // comparisons -- see packages/rules-engine/src/dates.ts.
  it('throws instead of silently misbehaving when ctx.date is a Date object, not a string', () => {
    const badCtx = { ...ctx, date: new Date('2026-06-15') as unknown as string };
    expect(() => ruleMatches(rule(), badCtx)).toThrow(/ctx\.date/);
  });

  it('throws when a rule\'s validFrom/validTo is a Date object, not a string', () => {
    const badRule = rule({ validFrom: new Date('2026-01-01') as unknown as string });
    expect(() => ruleMatches(badRule, ctx)).toThrow(/validFrom/);
    const badRule2 = rule({ validTo: new Date('2026-12-31') as unknown as string });
    expect(() => ruleMatches(badRule2, ctx)).toThrow(/validTo/);
  });
});

describe('selectRule -- exclusions and priority', () => {
  it('EXCLUDE always overrides a matching EARN rule, regardless of priority', () => {
    const exclude = rule({ id: 'ex', kind: 'EXCLUDE', priority: 999, categoryId: 'food-delivery' });
    const earn = rule({ id: 'earn', kind: 'EARN', priority: 0, categoryId: 'food-delivery' });
    expect(selectRule([earn, exclude], ctx)?.id).toBe('ex');
  });

  it('among matching EARN rules, lower priority wins', () => {
    const merchantRule = rule({ id: 'merchant-rule', priority: 0, merchantId: 'swiggy' });
    const categoryRule = rule({ id: 'category-rule', priority: 10, categoryId: 'food-delivery' });
    expect(selectRule([categoryRule, merchantRule], ctx)?.id).toBe('merchant-rule');
  });

  it('returns null when nothing matches', () => {
    expect(selectRule([rule({ merchantId: 'dominos' })], ctx)).toBeNull();
  });
});

describe('computeEarning', () => {
  it('earns nothing for an EXCLUDE rule', () => {
    const r = rule({ kind: 'EXCLUDE' });
    expect(computeEarning(r, 50000, null)).toEqual({
      pointsEarned: 0,
      cashbackPaise: 0,
      breakdown: expect.stringContaining('excluded'),
    });
  });

  it('earns at the full rate when there is no cap group', () => {
    const r = rule({ points: 10, perAmountPaise: 10000 }); // 10 pts per Rs 100
    expect(computeEarning(r, 35000, null).pointsEarned).toBe(30); // 3 whole units of Rs 100
  });

  it('earns at the full rate when well within the cap', () => {
    const r = rule({ capGroupId: 'cap-1', points: 10, perAmountPaise: 10000 });
    expect(computeEarning(r, 50000, 10000).pointsEarned).toBe(50); // 5 units * 10 pts = 50, cap room is 10,000
  });

  it('splits earning across the capped rate and the after-cap rate when a single leg straddles the boundary', () => {
    // Rs 100 per unit, 10 pts normally, 1 pt after cap. Only 25 points of cap room left.
    const r = rule({ capGroupId: 'cap-1', points: 10, afterCapPoints: 1, perAmountPaise: 10000 });
    // Rs 500 spend = 5 units. 2 units fit within the 25-pt room (20 pts), remaining 3 units earn 1 pt each.
    const result = computeEarning(r, 50000, 25);
    expect(result.pointsEarned).toBe(2 * 10 + 3 * 1);
    expect(result.breakdown).toContain('capped');
    expect(result.breakdown).toContain('after cap');
  });

  it('earns entirely at the after-cap rate once the cap is already exhausted', () => {
    const r = rule({ capGroupId: 'cap-1', points: 10, afterCapPoints: 1, perAmountPaise: 10000 });
    const result = computeEarning(r, 30000, 0);
    expect(result.pointsEarned).toBe(3 * 1);
  });
});

describe('computeEarning -- CASHBACK rules', () => {
  it('earns a flat percentage of the amount, independent of perAmountPaise/points', () => {
    const r = rule({ rewardType: 'CASHBACK', cashbackBps: 500, points: 0, perAmountPaise: 10000 }); // 5%
    const result = computeEarning(r, 123456, null);
    expect(result.pointsEarned).toBe(0);
    expect(result.cashbackPaise).toBe(Math.floor((123456 * 500) / 10000)); // 6172
    expect(result.breakdown).toContain('5.00%');
  });

  it('rounds down to the nearest paise rather than using floating point', () => {
    const r = rule({ rewardType: 'CASHBACK', cashbackBps: 333 }); // 3.33%
    // 100 paise * 333 bps / 10000 = 3.33 -> floors to 3, never 3.3299999...
    expect(computeEarning(r, 100, null).cashbackPaise).toBe(3);
  });

  it('earns the full cashback when well within the cap', () => {
    const r = rule({ rewardType: 'CASHBACK', cashbackBps: 1000, capGroupId: 'cap-1' }); // 10%
    expect(computeEarning(r, 10000, 5000).cashbackPaise).toBe(1000); // well under the 5000 paise of room
  });

  it('caps cashback at the remaining room and stops, when afterCapBps is 0 (the default)', () => {
    const r = rule({ rewardType: 'CASHBACK', cashbackBps: 1000, capGroupId: 'cap-1' }); // 10% of 10000 = 1000 paise earned
    const result = computeEarning(r, 10000, 400); // only 400 paise of cap room left
    expect(result.cashbackPaise).toBe(400);
    expect(result.breakdown).toContain('capped at 400 paise of 1000 paise earned');
    expect(result.breakdown).toContain('nothing after');
  });

  it('earns zero cashback once the cap is already exhausted, when afterCapBps is 0', () => {
    const r = rule({ rewardType: 'CASHBACK', cashbackBps: 1000, capGroupId: 'cap-1' });
    expect(computeEarning(r, 10000, 0).cashbackPaise).toBe(0);
  });

  it('splits earning across the capped rate and a nonzero afterCapBps when a leg straddles the boundary', () => {
    // 10% normally, 2% after cap. Only 400 paise of cap room left.
    const r = rule({ rewardType: 'CASHBACK', cashbackBps: 1000, afterCapBps: 200, capGroupId: 'cap-1' });
    // Rs 100 (10000 paise) spend: 4000 paise of it earns the full 10% to exactly use the 400 paise of room
    // (4000 * 1000 / 10000 = 400); the remaining 6000 paise earns 2% = 120 paise.
    const result = computeEarning(r, 10000, 400);
    expect(result.cashbackPaise).toBe(400 + 120);
    expect(result.breakdown).toContain('after cap');
  });

  it('earns entirely at the nonzero afterCapBps rate once the cap is already exhausted', () => {
    const r = rule({ rewardType: 'CASHBACK', cashbackBps: 1000, afterCapBps: 200, capGroupId: 'cap-1' });
    const result = computeEarning(r, 10000, 0); // 0 paise of room left
    expect(result.cashbackPaise).toBe(200); // 2% of 10000
  });

  it('rounds the after-cap portion down to the nearest paise', () => {
    const r = rule({ rewardType: 'CASHBACK', cashbackBps: 1000, afterCapBps: 333, capGroupId: 'cap-1' });
    // No room left, so the whole 101 paise earns at 3.33%: floor(101 * 333 / 10000) = 3, never 3.3633.
    expect(computeEarning(r, 101, 0).cashbackPaise).toBe(3);
  });

  // Audit finding M1: a floor-based inverse of the earning formula could
  // understate the spend needed to exactly reach capRemainingBefore,
  // overstating the after-cap remainder and overcrediting by a few paise.
  // The exact case the audit found: 3% cashback, 100% after cap, 10 paise
  // of cap room left, 1000 paise spent -- the correct split spends 334
  // paise to earn the 10 paise of room (not 333, which only earns 9), so
  // the after-cap remainder is 666 paise, not 667.
  it('does not overcredit at a non-exact-multiple cap boundary (regression for the audit-confirmed overcredit)', () => {
    const r = rule({ rewardType: 'CASHBACK', cashbackBps: 300, afterCapBps: 10000, capGroupId: 'cap-1' });
    const result = computeEarning(r, 1000, 10);
    expect(result.cashbackPaise).toBe(676); // 10 (capped) + 666 (after cap), never 677
  });

  it('never credits more than capRemainingBefore for the capped portion, at another non-exact-multiple boundary', () => {
    const r = rule({ rewardType: 'CASHBACK', cashbackBps: 750, afterCapBps: 100, capGroupId: 'cap-1' });
    const result = computeEarning(r, 5000, 37);
    // amountAtFullRatePaise = ceil(37 * 10000 / 750) = ceil(493.33) = 494;
    // cappedPortion = min(37, floor(494 * 750 / 10000)) = min(37, 37) = 37.
    // remainder = 5000 - 494 = 4506; afterCap = floor(4506 * 100 / 10000) = 45.
    expect(result.cashbackPaise).toBe(37 + 45);
  });

  it('still earns exactly the cap amount at a clean, exact-multiple boundary', () => {
    const r = rule({ rewardType: 'CASHBACK', cashbackBps: 1000, afterCapBps: 500, capGroupId: 'cap-1' });
    const result = computeEarning(r, 20000, 1000); // 1000 paise of room = exactly 10000 paise of spend at 10%
    // amountAtFullRatePaise = ceil(1000 * 10000 / 1000) = 1000 exactly; remainder = 10000 at 5% = 500.
    expect(result.cashbackPaise).toBe(1000 + 500);
  });

  it('earns nothing beyond the capped portion when capRemainingBefore is zero, at a non-exact-multiple rate', () => {
    const r = rule({ rewardType: 'CASHBACK', cashbackBps: 333, afterCapBps: 0, capGroupId: 'cap-1' });
    const result = computeEarning(r, 1000, 0);
    expect(result.cashbackPaise).toBe(0);
  });

  it('when afterCapBps equals the original rate, the split still never exceeds the single-rate total', () => {
    // Splitting a single floor-division earning formula into two separate
    // floor divisions (capped portion, after-cap portion) can lose a
    // little more to rounding than computing it in one shot -- this is
    // the same, deliberately conservative ("never overcredit") posture
    // POINTS already has at its own cap boundary, not a regression.
    const r = rule({ rewardType: 'CASHBACK', cashbackBps: 300, afterCapBps: 300, capGroupId: 'cap-1' });
    const result = computeEarning(r, 1000, 10);
    const singleShotTotal = Math.floor((1000 * 300) / 10000); // 30
    expect(result.cashbackPaise).toBe(29);
    expect(result.cashbackPaise).toBeLessThanOrEqual(singleShotTotal);
  });

  it('handles an out-of-range cashbackBps (above 100%) without ever exceeding capRemainingBefore for the capped portion', () => {
    const r = rule({ rewardType: 'CASHBACK', cashbackBps: 20000, afterCapBps: 0, capGroupId: 'cap-1' });
    const result = computeEarning(r, 1000, 5);
    expect(result.cashbackPaise).toBeLessThanOrEqual(5);
  });
});

describe('capUsed / capRemaining -- keyed by Purchase.date, never createdAt', () => {
  const capGroup: CapGroupInput = { id: 'cap-1', productId: 'product-1', limit: 10000, unit: 'POINTS', period: 'CALENDAR_MONTH' };
  const earnRule = rule({ id: 'earn-rule', capGroupId: 'cap-1' });
  const rulesById = new Map([[earnRule.id, earnRule]]);

  it('only counts accruals whose purchaseDate falls in the same calendar month as asOfDate', () => {
    const accruals: AccrualRecord[] = [
      // Backdated: logged any time, but the purchase itself happened in November.
      accrual({ purchaseDate: '2026-11-15', pointsEarned: 300 }),
      // Genuinely a December purchase.
      accrual({ purchaseDate: '2026-12-20', pointsEarned: 400 }),
    ];
    expect(capUsed(accruals, rulesById, capGroup, 'card-1', '2026-12-27')).toBe(400);
  });

  it('ignores accruals on other cards and for rules outside this cap group', () => {
    const otherCardAccrual = accrual({ cardId: 'card-2', purchaseDate: '2026-12-01', pointsEarned: 1000 });
    const otherRuleAccrual = accrual({ ruleId: 'not-in-cap', purchaseDate: '2026-12-01', pointsEarned: 1000 });
    expect(capUsed([otherCardAccrual, otherRuleAccrual], rulesById, capGroup, 'card-1', '2026-12-27')).toBe(0);
  });

  it('capRemaining never goes below zero', () => {
    expect(capRemaining(capGroup, 12000)).toBe(0);
    expect(capRemaining(capGroup, 4000)).toBe(6000);
  });

  it('nets out a reversed (refunded) amount, never going below zero for that one accrual', () => {
    const accruals = [
      accrual({ purchaseDate: '2026-12-01', pointsEarned: 400, reversedPointsEarned: 150 }),
      accrual({ purchaseDate: '2026-12-02', pointsEarned: 100, reversedPointsEarned: 100 }), // fully reversed
    ];
    expect(capUsed(accruals, rulesById, capGroup, 'card-1', '2026-12-27')).toBe(250); // (400-150) + (100-100)
  });

  it('throws instead of silently miscounting when an accrual\'s purchaseDate is a Date object', () => {
    const badAccruals = [accrual({ purchaseDate: new Date('2026-12-01') as unknown as string, pointsEarned: 400 })];
    expect(() => capUsed(badAccruals, rulesById, capGroup, 'card-1', '2026-12-27')).toThrow(/cap period/);
  });

  it('throws instead of silently miscounting when asOfDate is a Date object', () => {
    const accruals = [accrual({ purchaseDate: '2026-12-01', pointsEarned: 400 })];
    expect(() => capUsed(accruals, rulesById, capGroup, 'card-1', new Date('2026-12-27') as unknown as string)).toThrow(/cap period/);
  });

  // Calendar-month boundary: a purchase one calendar day apart but in a
  // different month must never share a period with asOfDate, even though
  // the two dates are adjacent.
  it('does not count an accrual dated the last day of the previous month, even though it is only one day before asOfDate', () => {
    const accruals = [accrual({ purchaseDate: '2026-11-30', pointsEarned: 500 })];
    expect(capUsed(accruals, rulesById, capGroup, 'card-1', '2026-12-01')).toBe(0);
  });

  it('does count an accrual dated the first day of asOfDate\'s own month', () => {
    const accruals = [accrual({ purchaseDate: '2026-12-01', pointsEarned: 500 })];
    expect(capUsed(accruals, rulesById, capGroup, 'card-1', '2026-12-31')).toBe(500);
  });

  it('handles the February/leap-year boundary correctly (2028 is a leap year)', () => {
    const accruals = [accrual({ purchaseDate: '2028-02-29', pointsEarned: 500 })];
    expect(capUsed(accruals, rulesById, capGroup, 'card-1', '2028-03-01')).toBe(0); // different month
    expect(capUsed(accruals, rulesById, capGroup, 'card-1', '2028-02-01')).toBe(500); // same month
  });
});

describe('capUsed -- a PAISE-unit cap group sums cashbackPaise, never pointsEarned', () => {
  const cashbackRule = rule({ id: 'cashback-rule', rewardType: 'CASHBACK', capGroupId: 'cap-cashback' });
  const rulesById = new Map([[cashbackRule.id, cashbackRule]]);
  const paiseCapGroup: CapGroupInput = { id: 'cap-cashback', productId: 'product-1', limit: 1000, unit: 'PAISE', period: 'CALENDAR_MONTH' };

  it('sums cashbackPaise for a PAISE cap, ignoring pointsEarned entirely', () => {
    const accruals: AccrualRecord[] = [
      accrual({ ruleId: 'cashback-rule', purchaseDate: '2026-12-05', cashbackPaise: 300 }),
      accrual({ ruleId: 'cashback-rule', purchaseDate: '2026-12-10', cashbackPaise: 200 }),
    ];
    expect(capUsed(accruals, rulesById, paiseCapGroup, 'card-1', '2026-12-27')).toBe(500);
    expect(capRemaining(paiseCapGroup, 500)).toBe(500);
  });
});

describe('capUsed -- STATEMENT_CYCLE periods follow the card\'s own billing day', () => {
  const cycleCap: CapGroupInput = { id: 'cap-1', productId: 'product-1', limit: 1000, unit: 'POINTS', period: 'STATEMENT_CYCLE' };
  const earnRule = rule({ id: 'earn-rule', capGroupId: 'cap-1' });
  const rulesById = new Map([[earnRule.id, earnRule]]);
  const used = (asOfDate: string, billingDay: number | undefined, ...dates: string[]) =>
    capUsed(dates.map((purchaseDate) => accrual({ purchaseDate, pointsEarned: 100 })), rulesById, cycleCap, 'card-1', asOfDate, billingDay);

  it('runs from the day after one bill up to and including the next billing day, across months', () => {
    expect(used('2026-12-15', 15, '2026-11-15', '2026-11-16', '2026-12-01', '2026-12-15', '2026-12-16')).toBe(300);
    expect(used('2026-12-16', 15, '2026-12-15', '2026-12-16', '2027-01-15', '2027-01-16')).toBe(200);
  });

  it('gives cards with different billing days different cycles', () => {
    expect(used('2026-12-10', 5, '2026-12-05', '2026-12-06')).toBe(100);
    expect(used('2026-12-10', 20, '2026-12-05', '2026-12-06')).toBe(200);
  });

  it('uses the last day of a month too short for the billing day', () => {
    expect(used('2027-02-28', 31, '2027-01-31', '2027-02-01', '2027-02-28', '2027-03-01')).toBe(200);
  });

  it('throws without a billing day instead of guessing a cycle', () => {
    expect(() => used('2026-12-15', undefined, '2026-12-01')).toThrow(/billing day/);
  });
});
