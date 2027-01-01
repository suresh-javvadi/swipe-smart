import { bestCardIds, betterOffersElsewhere, evaluateCard, longestRepaymentCardIds, rankCards, suggestSplit } from '../bestCard';
import type { CardEvaluationInput } from '../bestCard';
import type { CapGroupInput, CardInput, OfferInput, PurchaseContext, RewardRuleInput } from '../types';

const ctx: PurchaseContext = { merchantId: 'swiggy', categoryId: 'food-delivery', channel: 'ONLINE', date: '2026-06-15' };

function card(id: string): CardInput {
  return { id, creditLimitPaise: 100_000_00, openingOutstandingPaise: 0, openingDate: '2026-01-01' };
}

function rule(overrides: Partial<RewardRuleInput> = {}): RewardRuleInput {
  return {
    id: 'rule-1', productId: 'p1', kind: 'EARN', rewardType: 'POINTS', priority: 0,
    merchantId: null, categoryId: null, channel: null, points: 10, cashbackBps: 0,
    perAmountPaise: 10000, capGroupId: null, afterCapPoints: 1, afterCapBps: 0,
    validFrom: '2026-01-01', validTo: null, ...overrides,
  };
}

describe('evaluateCard', () => {
  it('skips a card that cannot afford the purchase', () => {
    const result = evaluateCard(
      { card: card('c1'), availableCreditPaise: 10000, rules: [], capGroups: [], accruals: [], offers: [], redemptions: [] },
      ctx,
      50000,
    );
    expect(result.canAfford).toBe(false);
    expect(result.pointsEarned).toBe(0);
    expect(result.reason).toMatch(/insufficient|available/i);
  });

  it('earns points via the matching rule and reports the offer discount in the reason', () => {
    const earnRule = rule({ categoryId: 'food-delivery', points: 10 });
    const offer: OfferInput = {
      id: 'o1', productId: 'p1', merchantId: 'swiggy', title: 'Rs 120 off', discountType: 'FLAT',
      discountValue: 12000, maxDiscountPaise: null, minSpendPaise: 50000, usesPerMonth: 2,
      requiredPastSpendPaise: null, requiredPastMonths: null, validFrom: '2026-01-01', validTo: null,
    };
    const result = evaluateCard(
      {
        card: card('c1'),
        availableCreditPaise: 100000,
        rules: [earnRule],
        capGroups: [],
        accruals: [],
        offers: [offer],
        redemptions: [],
      },
      ctx,
      60000,
    );
    expect(result.canAfford).toBe(true);
    expect(result.pointsEarned).toBe(40); // Rs 600 - Rs 120 = Rs 480 paid: 4 units of Rs 100 * 10 pts
    expect(result).toMatchObject({ payablePaise: 48000, offer: { id: 'o1', title: 'Rs 120 off' } });
    expect(result.discountPaise).toBe(12000);
    expect(result.reason).toContain('120');
  });

  it('earns cashback (not points) for a CASHBACK rule, and includes it alongside any offer discount', () => {
    const cashbackRule = rule({ rewardType: 'CASHBACK', cashbackBps: 500, points: 0 }); // 5% flat
    const result = evaluateCard(
      { card: card('c1'), availableCreditPaise: 100000, rules: [cashbackRule], capGroups: [], accruals: [], offers: [], redemptions: [] },
      ctx,
      60000,
    );
    expect(result.pointsEarned).toBe(0);
    expect(result.cashbackPaise).toBe(3000); // 5% of 60000
    expect(result.reason).toContain('5.00%');
  });

  it('earns nothing for an excluded category, regardless of a catch-all EARN rule', () => {
    const excludeRule = rule({ id: 'ex', kind: 'EXCLUDE', categoryId: 'fuel', priority: 999 });
    const catchAll = rule({ id: 'catch-all', priority: 100 });
    const fuelCtx: PurchaseContext = { ...ctx, categoryId: 'fuel', merchantId: null };
    const result = evaluateCard(
      { card: card('c1'), availableCreditPaise: 100000, rules: [excludeRule, catchAll], capGroups: [], accruals: [], offers: [], redemptions: [] },
      fuelCtx,
      30000,
    );
    expect(result.pointsEarned).toBe(0);
  });
});

describe('evaluateCard offer selection (audit finding A3)', () => {
  function offerFor(overrides: Partial<OfferInput> = {}): OfferInput {
    return {
      id: 'o1', productId: 'p1', merchantId: 'swiggy', title: 'offer', discountType: 'FLAT',
      discountValue: 5000, maxDiscountPaise: null, minSpendPaise: 0, usesPerMonth: null,
      requiredPastSpendPaise: null, requiredPastMonths: null, validFrom: '2026-01-01', validTo: null,
      ...overrides,
    };
  }

  it('skips an expired offer and falls through to a later eligible one for the same merchant', () => {
    const expired = offerFor({ id: 'expired', validTo: '2026-01-31', discountValue: 99999, title: 'expired offer' });
    const eligible = offerFor({ id: 'eligible', validFrom: '2026-02-01', discountValue: 7000, title: 'the good offer' });
    const result = evaluateCard(
      { card: card('c1'), availableCreditPaise: 100000, rules: [], capGroups: [], accruals: [], offers: [expired, eligible], redemptions: [] },
      ctx,
      60000,
    );
    expect(result.discountPaise).toBe(7000);
    expect(result.reason).toContain('the good offer');
  });

  it('picks the best of several eligible offers for the same merchant, not just the first in the array', () => {
    const small = offerFor({ id: 'small', discountValue: 3000 });
    const big = offerFor({ id: 'big', discountValue: 9000 });
    const result = evaluateCard(
      { card: card('c1'), availableCreditPaise: 100000, rules: [], capGroups: [], accruals: [], offers: [small, big], redemptions: [] },
      ctx,
      60000,
    );
    expect(result.discountPaise).toBe(9000);
  });

  it('skips an ineligible first offer (uses exhausted) and still applies a later eligible one', () => {
    const exhausted = offerFor({ id: 'exhausted', usesPerMonth: 1, discountValue: 99999 });
    const stillGood = offerFor({ id: 'still-good', discountValue: 4000 });
    const redemptions = [{ offerId: 'exhausted', purchaseDate: '2026-06-10', reversedAt: null }];
    const result = evaluateCard(
      { card: card('c1'), availableCreditPaise: 100000, rules: [], capGroups: [], accruals: [], offers: [exhausted, stillGood], redemptions },
      ctx,
      60000,
    );
    expect(result.discountPaise).toBe(4000);
  });

  it('applies no discount when no offer for the merchant is eligible', () => {
    const expired = offerFor({ id: 'expired', validTo: '2026-01-31' });
    const result = evaluateCard(
      { card: card('c1'), availableCreditPaise: 100000, rules: [], capGroups: [], accruals: [], offers: [expired], redemptions: [] },
      ctx,
      60000,
    );
    expect(result.discountPaise).toBe(0);
  });
});

describe('offers and the amount actually paid', () => {
  const offer = (overrides: Partial<OfferInput> = {}): OfferInput => ({
    id: 'o1', productId: 'p1', merchantId: 'paytm', title: '5% off', discountType: 'PERCENT', discountValue: 5,
    maxDiscountPaise: 15000, minSpendPaise: 29900, usesPerMonth: 1, requiredPastSpendPaise: null, requiredPastMonths: null,
    validFrom: '2026-01-01', validTo: null, ...overrides,
  });
  const input = (id: string, overrides: Partial<CardEvaluationInput> = {}): CardEvaluationInput => ({
    card: card(id), availableCreditPaise: 1_000_000, rules: [], capGroups: [], accruals: [], offers: [], redemptions: [], ...overrides,
  });
  const recharge: PurchaseContext = { merchantId: 'paytm', categoryId: 'recharge', channel: 'ONLINE', date: '2026-06-15' };

  it('earns cashback on the discounted price', () => {
    const result = evaluateCard(input('c', { offers: [offer()], rules: [rule({ rewardType: 'CASHBACK', cashbackBps: 500, points: 0 })] }), recharge, 100_000);
    expect(result).toMatchObject({ discountPaise: 5000, payablePaise: 95_000, cashbackPaise: 4750 });
  });

  it('only needs credit for the discounted price', () => {
    const withCredit = (availableCreditPaise: number) => evaluateCard(input('c', { offers: [offer()], availableCreditPaise }), recharge, 100_000);
    expect(withCredit(95_000).canAfford).toBe(true);
    expect(withCredit(94_999)).toMatchObject({ canAfford: false, discountPaise: 0, offer: null });
  });

  it('finds a better offer at another shop, with the best card for it', () => {
    const inputs = [input('plain', { offers: [offer({ id: 'small', discountValue: 2 })] }), input('neo', { offers: [offer()] })];
    const noShop = { ...recharge, merchantId: null };
    expect(betterOffersElsewhere(inputs, noShop, 100_000, ['paytm', 'no-offers'], 4999)).toMatchObject([
      { merchantId: 'paytm', cardId: 'neo', payablePaise: 95_000, estimatedValuePaise: 5000 },
    ]);
    expect(betterOffersElsewhere(inputs, noShop, 100_000, ['paytm'], 5000)).toEqual([]); // no better than here
    expect(betterOffersElsewhere(inputs, recharge, 100_000, ['paytm'], 0)).toEqual([]); // already buying there
    expect(betterOffersElsewhere(inputs, noShop, 29_899, ['paytm'], 0)).toEqual([]); // below the minimum
  });

  it('suggests no shop for a better reward rate alone', () => {
    const inputs = [input('c', { rules: [rule({ merchantId: 'paytm', rewardType: 'CASHBACK', cashbackBps: 1000, points: 0 })] })];
    expect(betterOffersElsewhere(inputs, { ...recharge, merchantId: null }, 100_000, ['paytm'], 0)).toEqual([]);
  });
});

describe('rankCards', () => {
  it('ranks affordable cards by estimated value and puts unaffordable ones last', () => {
    const recs = [
      { cardId: 'low-value', canAfford: true, pointsEarned: 10, cashbackPaise: 0, discountPaise: 0, offer: null, payablePaise: 0, reason: '' },
      { cardId: 'cannot-afford', canAfford: false, pointsEarned: 0, cashbackPaise: 0, discountPaise: 0, offer: null, payablePaise: 0, reason: '' },
      { cardId: 'high-value', canAfford: true, pointsEarned: 100, cashbackPaise: 0, discountPaise: 0, offer: null, payablePaise: 0, reason: '' },
    ];
    const ranked = rankCards(recs, { 'low-value': 25, 'high-value': 25 }); // same point value, so pure points comparison
    expect(ranked.map((r) => r.cardId)).toEqual(['high-value', 'low-value', 'cannot-afford']);
  });

  it('accounts for discountPaise alongside point value', () => {
    const recs = [
      { cardId: 'points-only', canAfford: true, pointsEarned: 100, cashbackPaise: 0, discountPaise: 0, offer: null, payablePaise: 0, reason: '' },
      { cardId: 'discount-only', canAfford: true, pointsEarned: 0, cashbackPaise: 0, discountPaise: 5000, offer: null, payablePaise: 0, reason: '' },
    ];
    // points-only: 100 * 20 paise/pt = 2000 paise of value; discount-only: 5000 paise flat -- discount wins
    const ranked = rankCards(recs, { 'points-only': 20 });
    expect(ranked[0].cardId).toBe('discount-only');
  });

  it('accounts for cashbackPaise (already in paise, no point-value conversion needed)', () => {
    const recs = [
      { cardId: 'points-card', canAfford: true, pointsEarned: 80, cashbackPaise: 0, discountPaise: 0, offer: null, payablePaise: 0, reason: '' }, // 80 * 20 = 1600 paise
      { cardId: 'cashback-card', canAfford: true, pointsEarned: 0, cashbackPaise: 2000, discountPaise: 0, offer: null, payablePaise: 0, reason: '' },
    ];
    const ranked = rankCards(recs, { 'points-card': 20 });
    expect(ranked[0].cardId).toBe('cashback-card');
  });
});

describe('suggestSplit', () => {
  it('returns null when combined available credit cannot cover the purchase', () => {
    const result = suggestSplit([{ cardId: 'c1', availableCreditPaise: 1000 }, { cardId: 'c2', availableCreditPaise: 2000 }], 5000);
    expect(result).toBeNull();
  });

  it('fills from the card with the most available credit first', () => {
    const result = suggestSplit(
      [
        { cardId: 'small', availableCreditPaise: 20000 },
        { cardId: 'big', availableCreditPaise: 60000 },
      ],
      70000,
    );
    expect(result).toEqual([
      { cardId: 'big', amountPaise: 60000 },
      { cardId: 'small', amountPaise: 10000 },
    ]);
  });

  it('uses a single card when it alone can cover the purchase, without touching the other', () => {
    const result = suggestSplit(
      [
        { cardId: 'big', availableCreditPaise: 100000 },
        { cardId: 'small', availableCreditPaise: 5000 },
      ],
      40000,
    );
    expect(result).toEqual([{ cardId: 'big', amountPaise: 40000 }]);
  });

  it('counts a shared credit limit only once', () => {
    const cards = [
      { cardId: 'a', availableCreditPaise: 50000, sharedLimitId: 's1' },
      { cardId: 'b', availableCreditPaise: 50000, sharedLimitId: 's1' },
      { cardId: 'c', availableCreditPaise: 20000, sharedLimitId: null },
    ];
    expect(suggestSplit(cards, 80000)).toBeNull();
    expect(suggestSplit(cards, 70000)).toEqual([
      { cardId: 'a', amountPaise: 50000 },
      { cardId: 'c', amountPaise: 20000 },
    ]);
  });

  it('ignores cards with zero or negative available credit', () => {
    const result = suggestSplit(
      [
        { cardId: 'over-limit', availableCreditPaise: -5000 },
        { cardId: 'ok', availableCreditPaise: 30000 },
      ],
      30000,
    );
    expect(result).toEqual([{ cardId: 'ok', amountPaise: 30000 }]);
  });
});

describe('repayment days', () => {
  const rec = (cardId: string, cashbackPaise: number, canAfford = true) => ({
    cardId, canAfford, pointsEarned: 0, cashbackPaise, discountPaise: 0, offer: null, payablePaise: 0, reason: '',
  });
  const order = (recs: ReturnType<typeof rec>[], days?: Record<string, number>) => rankCards(recs, {}, days).map((r) => r.cardId);

  it('never beat savings, even by one paisa', () => {
    expect(order([rec('long', 999), rec('short', 1000)], { long: 50, short: 1 })).toEqual(['short', 'long']);
  });

  it('break an exact tie in savings, however the savings are made up', () => {
    const points = { ...rec('points', 0), pointsEarned: 40 }; // 40 x 25 paise
    expect(rankCards([rec('cash', 1000), points], { points: 25 }, { cash: 20, points: 50 }).map((r) => r.cardId)).toEqual(['points', 'cash']);
  });

  it('leave the order alone when savings and days are equal, or days are unknown', () => {
    expect(order([rec('a', 5), rec('b', 5)], { a: 30, b: 30 })).toEqual(['a', 'b']);
    expect(order([rec('a', 5), rec('b', 5)])).toEqual(['a', 'b']);
  });

  it('never lift a card that cannot afford the purchase', () => {
    expect(order([rec('broke', 0, false), rec('ok', 0)], { broke: 50, ok: 1 })).toEqual(['ok', 'broke']);
  });

  it('mark every affordable card tied for the longest, and only those', () => {
    const recs = [rec('best', 900), rec('a', 5), rec('b', 1), rec('broke', 0, false)];
    expect(longestRepaymentCardIds(recs, { best: 20, a: 44, b: 44, broke: 50 })).toEqual(['a', 'b']);
    expect(longestRepaymentCardIds(recs, { best: 45, a: 44, b: 44, broke: 50 })).toEqual(['best']);
    expect(longestRepaymentCardIds(recs, {})).toEqual([]);
    expect(longestRepaymentCardIds([rec('broke', 0, false)], { broke: 50 })).toEqual([]);
  });

  it('make every card tied on savings and days the best, in any input order', () => {
    const recs = [rec('a', 900), rec('b', 900), rec('c', 900), rec('fewer-days', 900), rec('less-saved', 899), rec('broke', 999, false)];
    const days = { a: 40, b: 40, c: 40, 'fewer-days': 39, 'less-saved': 50, broke: 50 };
    expect(bestCardIds(recs, {}, days)).toEqual(['a', 'b', 'c']);
    expect(bestCardIds([...recs].reverse(), {}, days).sort()).toEqual(['a', 'b', 'c']);
    expect(longestRepaymentCardIds(recs, days)).toEqual(['less-saved']); // independent of the best cards
  });

  it('make one card the best when days settle a tie, and none when none can pay', () => {
    expect(bestCardIds([rec('a', 5), rec('b', 5)], {}, { a: 20, b: 21 })).toEqual(['b']);
    expect(bestCardIds([rec('a', 5), rec('b', 5)])).toEqual(['a', 'b']); // days unknown
    expect(bestCardIds([rec('broke', 5, false)], {}, { broke: 50 })).toEqual([]);
    expect(bestCardIds([])).toEqual([]);
  });

  it('pick between cards with the same saving at another shop', () => {
    const offer: OfferInput = {
      id: 'o', productId: 'p1', merchantId: 'zomato', title: 'Rs 50 off', discountType: 'FLAT', discountValue: 5000, maxDiscountPaise: null,
      minSpendPaise: 0, usesPerMonth: null, requiredPastSpendPaise: null, requiredPastMonths: null, validFrom: '2026-01-01', validTo: null,
    };
    const input = (id: string): CardEvaluationInput => ({ card: card(id), availableCreditPaise: 100_000_00, rules: [], capGroups: [], accruals: [], offers: [offer], redemptions: [] });
    const best = (days: Record<string, number>) => betterOffersElsewhere([input('a'), input('b')], ctx, 50_000, ['zomato'], 0, {}, days)[0].cardId;
    expect(best({ a: 20, b: 40 })).toBe('b');
    expect(best({ a: 40, b: 20 })).toBe('a');
    expect(best({})).toBe('a');
  });
});
