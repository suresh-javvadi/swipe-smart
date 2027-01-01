import { calculateDiscount, isOfferEligible, offerBlocker, usesThisMonth } from '../offers';
import type { OfferInput, RedemptionRecord } from '../types';

function offer(overrides: Partial<OfferInput> = {}): OfferInput {
  return {
    id: 'offer-1',
    productId: 'axis-my-zone',
    merchantId: 'swiggy',
    title: 'Rs 120 off orders of Rs 500+',
    discountType: 'FLAT',
    discountValue: 12000, // Rs 120
    maxDiscountPaise: null,
    minSpendPaise: 50000, // Rs 500
    usesPerMonth: 2,
    requiredPastSpendPaise: null,
    requiredPastMonths: null,
    validFrom: '2026-01-01',
    validTo: null,
    ...overrides,
  };
}

describe('isOfferEligible', () => {
  it('is eligible when all conditions are met', () => {
    const result = isOfferEligible(offer(), { merchantId: 'swiggy', orderValuePaise: 60000, pastSpendPaise: 0, date: '2026-06-01' }, []);
    expect(result.eligible).toBe(true);
  });

  it('is never eligible once expired, even if everything else matches', () => {
    const result = isOfferEligible(
      offer({ validTo: '2026-05-31' }),
      { merchantId: 'swiggy', orderValuePaise: 60000, pastSpendPaise: 0, date: '2026-06-01' },
      [],
    );
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/expired|not yet valid/);
  });

  it('is not eligible before its validFrom date', () => {
    const result = isOfferEligible(
      offer({ validFrom: '2026-07-01' }),
      { merchantId: 'swiggy', orderValuePaise: 60000, pastSpendPaise: 0, date: '2026-06-01' },
      [],
    );
    expect(result.eligible).toBe(false);
  });

  it('rejects a different merchant', () => {
    const result = isOfferEligible(offer(), { merchantId: 'dominos', orderValuePaise: 60000, pastSpendPaise: 0, date: '2026-06-01' }, []);
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/merchant/);
  });

  it('rejects an order below minimum spend', () => {
    const result = isOfferEligible(offer(), { merchantId: 'swiggy', orderValuePaise: 40000, pastSpendPaise: 0, date: '2026-06-01' }, []);
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/minimum spend/);
  });

  it('rejects once monthly uses are exhausted, but only counts unreversed redemptions in the same month', () => {
    const redemptions: RedemptionRecord[] = [
      { offerId: 'offer-1', purchaseDate: '2026-06-02', reversedAt: null },
      { offerId: 'offer-1', purchaseDate: '2026-06-10', reversedAt: null },
      { offerId: 'offer-1', purchaseDate: '2026-06-12', reversedAt: '2026-06-15' }, // reversed: doesn't count
      { offerId: 'offer-1', purchaseDate: '2026-05-20', reversedAt: null }, // different month: doesn't count
    ];
    expect(usesThisMonth(offer(), redemptions, '2026-06-20')).toBe(2);
    const result = isOfferEligible(offer(), { merchantId: 'swiggy', orderValuePaise: 60000, pastSpendPaise: 0, date: '2026-06-20' }, redemptions);
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/uses/);
  });

  it('allows a redemption again once an earlier use for the month was reversed, dropping the count below the cap', () => {
    const redemptions: RedemptionRecord[] = [
      { offerId: 'offer-1', purchaseDate: '2026-06-02', reversedAt: '2026-06-03' },
      { offerId: 'offer-1', purchaseDate: '2026-06-10', reversedAt: null },
    ];
    const result = isOfferEligible(offer(), { merchantId: 'swiggy', orderValuePaise: 60000, pastSpendPaise: 0, date: '2026-06-20' }, redemptions);
    expect(result.eligible).toBe(true);
  });

  it('rejects when required past spend is not met (e.g. the District second-ticket offer)', () => {
    const districtOffer = offer({
      id: 'district',
      title: 'Second ticket free on District',
      requiredPastSpendPaise: 25_000_00,
      requiredPastMonths: 3,
      minSpendPaise: 0,
      maxDiscountPaise: 20000,
      discountType: 'PERCENT',
      discountValue: 100,
    });
    const result = isOfferEligible(
      districtOffer,
      { merchantId: 'swiggy', orderValuePaise: 1000_00, pastSpendPaise: 10_000_00, date: '2026-06-01' },
      [],
    );
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/past spend/);
  });
});

describe('date normalization (audit finding A1)', () => {
  it('throws instead of silently misjudging validity when the context date is a Date object', () => {
    expect(() =>
      isOfferEligible(
        offer(),
        { merchantId: 'swiggy', orderValuePaise: 60000, pastSpendPaise: 0, date: new Date('2026-06-01') as unknown as string },
        [],
      ),
    ).toThrow(/date/);
  });

  it('throws instead of silently misjudging validity when the offer\'s validFrom/validTo is a Date object', () => {
    expect(() =>
      isOfferEligible(
        offer({ validFrom: new Date('2026-01-01') as unknown as string }),
        { merchantId: 'swiggy', orderValuePaise: 60000, pastSpendPaise: 0, date: '2026-06-01' },
        [],
      ),
    ).toThrow(/validFrom/);
  });

  it('throws instead of silently miscounting monthly uses when a redemption\'s purchaseDate is a Date object', () => {
    const redemptions: RedemptionRecord[] = [
      { offerId: 'offer-1', purchaseDate: new Date('2026-06-02') as unknown as string, reversedAt: null },
    ];
    expect(() => usesThisMonth(offer(), redemptions, '2026-06-20')).toThrow(/periodKey/);
  });
});

describe('calculateDiscount', () => {
  it('returns the flat amount for FLAT offers, capped at the order value', () => {
    expect(calculateDiscount(offer({ discountType: 'FLAT', discountValue: 12000 }), 60000)).toBe(12000);
    expect(calculateDiscount(offer({ discountType: 'FLAT', discountValue: 12000 }), 10000)).toBe(10000);
  });

  it('computes a percentage discount, floored, and respects maxDiscountPaise', () => {
    const districtOffer = offer({ discountType: 'PERCENT', discountValue: 100, maxDiscountPaise: 20000 });
    expect(calculateDiscount(districtOffer, 15000)).toBe(15000); // 100% of Rs 150, under the Rs 200 cap
    expect(calculateDiscount(districtOffer, 50000)).toBe(20000); // 100% of Rs 500 would be Rs 500, capped at Rs 200
  });
});

describe('offerBlocker', () => {
  const offer: OfferInput = {
    id: 'o', productId: 'p', merchantId: 'bms', title: '10% off', discountType: 'PERCENT', discountValue: 10, maxDiscountPaise: 10000,
    minSpendPaise: 50000, usesPerMonth: 1, requiredPastSpendPaise: 2_500_000, requiredPastMonths: 3, validFrom: '2026-01-01', validTo: '2026-12-31',
  };
  const ctx = { orderValuePaise: 60000, pastSpendPaise: 2_500_000, date: '2026-06-15' };
  const used = [{ offerId: 'o', purchaseDate: '2026-06-01', reversedAt: null }];

  it('says what is missing, and null when nothing is', () => {
    expect(offerBlocker(offer, ctx, [])).toBeNull();
    expect(offerBlocker(offer, { ...ctx, orderValuePaise: 45100 }, [])).toEqual({ kind: 'MIN_SPEND', missingPaise: 4900 });
    expect(offerBlocker(offer, { ...ctx, pastSpendPaise: 1_000_000 }, [])).toEqual({ kind: 'PAST_SPEND', missingPaise: 1_500_000, months: 3 });
    expect(offerBlocker(offer, ctx, used)).toEqual({ kind: 'USED_UP', usesPerMonth: 1 });
  });

  it('puts a used-up offer before anything the user could still do', () => {
    expect(offerBlocker(offer, { ...ctx, orderValuePaise: 100, pastSpendPaise: 0 }, used)).toMatchObject({ kind: 'USED_UP' });
  });

  it('says nothing about an offer that is not running', () => {
    expect(offerBlocker(offer, { ...ctx, date: '2027-01-01', orderValuePaise: 100 }, [])).toBeNull();
  });
});
