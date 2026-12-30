import { ValidationPipe } from '@nestjs/common';
import { ChangeCapLimitDto, CreateCardProductDto, SetExclusionsDto, UpsertOfferDto, UpsertRuleDto } from './card-product.dto';

// The same options as main.ts.
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const check = (metatype: new () => object, value: object) => pipe.transform(value, { type: 'body', metatype });

const id = '3f2b8c1e-5a47-4d0e-9b1a-6c7d8e9f0a1b';
const product = { bank: 'HDFC', name: 'Millennia', rewardType: 'CASHBACK', cashbackBps: 100, effectiveFrom: '2026-12-30' };
const rule = { kind: 'EARN', points: 4, perAmountPaise: 20_000, effectiveFrom: '2026-12-30' };
const offer = { merchantId: id, title: 'Offer', discountType: 'FLAT', discountValue: 12_000, effectiveFrom: '2026-12-30' };

describe('card product input validation', () => {
  it.each([
    [CreateCardProductDto, product],
    [CreateCardProductDto, { ...product, network: 'RUPAY' }],
    [UpsertRuleDto, rule],
    [UpsertOfferDto, offer],
  ])('accepts a valid %p', async (dto, value) => {
    await expect(check(dto, value)).resolves.toMatchObject(value);
  });

  it.each<[string, new () => object, object]>([
    ['a blank name', CreateCardProductDto, { ...product, name: '  ' }],
    ['an unknown reward type', CreateCardProductDto, { ...product, rewardType: 'MILES' }],
    ['an unknown network', CreateCardProductDto, { ...product, network: 'Visa' }],
    ['fractional basis points', CreateCardProductDto, { ...product, cashbackBps: 1.5 }],
    ['cashback over 100%', CreateCardProductDto, { ...product, cashbackBps: 10_001 }],
    ['an owner sent by the client', CreateCardProductDto, { ...product, ownerId: null }],
    ['a malformed date', UpsertRuleDto, { ...rule, effectiveFrom: '30/12/2026' }],
    ['negative points', UpsertRuleDto, { ...rule, points: -1 }],
    ['spending in fractions of a paisa', UpsertRuleDto, { ...rule, perAmountPaise: 0.5 }],
    ['a zero spend unit', UpsertRuleDto, { ...rule, perAmountPaise: 0 }],
    ['a null merchant', UpsertRuleDto, { ...rule, merchantId: null }],
    ['a zero cap', ChangeCapLimitDto, { limit: 0, effectiveFrom: '2026-12-30' }],
    ['a category listed twice', SetExclusionsDto, { categoryIds: [id, id], effectiveFrom: '2026-12-30' }],
    ['a zero discount', UpsertOfferDto, { ...offer, discountValue: 0 }],
    ['a zero monthly limit', UpsertOfferDto, { ...offer, usesPerMonth: 0 }],
  ])('rejects %s', async (_label, dto, value) => {
    await expect(check(dto, value)).rejects.toThrow();
  });
});
