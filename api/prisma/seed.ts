// Seed data for SwipeSmart's catalogue (CardProduct, Category, Merchant,
// CapGroup, RewardRule, Offer, PointValue). Source: CLAUDE.md "Seed data"
// section, collected 24 Dec 2026, partly from review sites -- verify
// against bank pages before relying on it.
//
// Safe to rerun at any time. It creates what is missing in one transaction
// and never overwrites what is there:
//  - products added in the app (they have an owner) are never looked at,
//    even when one has the same bank and name as a built-in one;
//  - a system rule, cap, offer or point value that differs from this file
//    aborts the seed, because changing it in place would change how past
//    purchases are calculated. To update a system product, give the old row
//    a validTo here (the one change the seed applies) and add a new row
//    with its own id and validFrom.
//
// RewardRule and Offer have no natural unique key, so every seeded row has a
// fixed, readable id.
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { toIsoDate, validateRewardRuleShape, validateRuleSet, type CapGroupInput, type RewardRuleInput } from '@swipe-smart/rules-engine';
import type { CapGroup, CardProduct, Offer, PointValue, Prisma, RewardRule } from '../src/generated/prisma/client';
import { PrismaClient } from '../src/generated/prisma/client';

const COLLECTED_ON = new Date('2026-12-24T00:00:00.000Z'); // CLAUDE.md: "Collected 24 Dec 2026"
// Swiggy Ornge HDFC and Yes Bank PaisaSave were researched and added
// later than the original three products above.
const NEW_PRODUCTS_COLLECTED_ON = new Date('2026-12-29T00:00:00.000Z');
// Rows corrected or added on 1 Jan 2027 from the banks' own terms. The rows they
// replace end the day before, so December purchases keep what they earned.
const CORRECTED_ON = new Date('2027-01-01T00:00:00.000Z');
const BEFORE_CORRECTION = new Date('2026-12-31T00:00:00.000Z');

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

type Row = Record<string, unknown>;
const comparable = (value: unknown) => (value instanceof Date ? value.toISOString() : (value ?? null));

/** Creates system rows that are missing; see the rules at the top of this file. */
class SystemRows {
  private readonly differences: string[] = [];
  constructor(private readonly tx: Prisma.TransactionClient) {}

  async product(data: Prisma.CardProductUncheckedCreateInput): Promise<CardProduct> {
    const [match] = await this.tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "CardProduct" WHERE "ownerId" IS NULL AND "bankKey" = resolve_bank_key(${data.bank}) AND "nameKey" = product_name_key(${data.name})`;
    return match ? this.tx.cardProduct.findUniqueOrThrow({ where: { id: match.id } }) : this.tx.cardProduct.create({ data });
  }

  rule(id: string, data: Omit<Prisma.RewardRuleUncheckedCreateInput, 'id'>): Promise<RewardRule> {
    return this.row(`rule ${id}`, data, () => this.tx.rewardRule.findUnique({ where: { id } }), () => this.tx.rewardRule.create({ data: { id, ...data } }), (validTo) =>
      this.tx.rewardRule.update({ where: { id }, data: { validTo } }),
    );
  }

  offer(id: string, data: Omit<Prisma.OfferUncheckedCreateInput, 'id'>): Promise<Offer> {
    return this.row(`offer ${id}`, data, () => this.tx.offer.findUnique({ where: { id } }), () => this.tx.offer.create({ data: { id, ...data } }), (validTo) =>
      this.tx.offer.update({ where: { id }, data: { validTo } }),
    );
  }

  cap(data: Prisma.CapGroupUncheckedCreateInput): Promise<CapGroup> {
    const { productId, name } = data;
    return this.row(`cap "${name}"`, data, () => this.tx.capGroup.findUnique({ where: { productId_name: { productId, name } } }), () => this.tx.capGroup.create({ data }));
  }

  pointValue(data: Prisma.PointValueUncheckedCreateInput & { validFrom: Date }): Promise<PointValue> {
    const { productId, validFrom } = data;
    return this.row(`point value of ${productId}`, data, () => this.tx.pointValue.findUnique({ where: { productId_validFrom: { productId, validFrom } } }), () =>
      this.tx.pointValue.create({ data }),
    );
  }

  assertNothingDiffers(): void {
    if (this.differences.length === 0) return;
    throw new Error(`Seed aborted: existing rows differ from seed.ts and are never overwritten:\n${this.differences.map((d) => `  - ${d}`).join('\n')}`);
  }

  private async row<T extends object>(
    label: string,
    data: { productId: string },
    find: () => Promise<T | null>,
    create: () => Promise<T>,
    end?: (validTo: Date) => Promise<T>,
  ): Promise<T> {
    const existing = await find();
    if (!existing) return create();
    const wanted = data as Row;
    const different = Object.keys(wanted).filter((key) => comparable(wanted[key]) !== comparable((existing as Row)[key]));
    if (different.length === 0) return existing;
    if (end && different.length === 1 && different[0] === 'validTo' && (existing as Row).validTo === null) return end(wanted.validTo as Date);
    this.differences.push(`${label}: ${different.join(', ')}`);
    return existing;
  }
}

export async function seedCatalogue(prisma: PrismaClient): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      const system = new SystemRows(tx);
      // Collected here purely so validateRuleSet (A4) can check the full set
      // for genuinely overlapping EARN rules before the transaction commits.
      const rulesForValidation: RewardRuleInput[] = [];
      // CapGroup rows tracked here too, so validateRewardRuleShape (cashback-cap
      // review) can check every rule's capGroupId resolves to a CapGroup whose
      // unit actually matches the rule's rewardType, before anything commits.
      const capGroupsForValidation: CapGroupInput[] = [];
      const trackCapGroup = (capGroup: CapGroup) => capGroupsForValidation.push(capGroup);
      function trackRule(rule: {
        id: string;
        productId: string;
        kind: 'EARN' | 'EXCLUDE';
        rewardType?: 'POINTS' | 'CASHBACK';
        priority: number;
        merchantId: string | null;
        categoryId: string | null;
        channel: 'ONLINE' | 'OFFLINE' | null;
        points: number;
        cashbackBps?: number;
        perAmountPaise: number;
        capGroupId: string | null;
        afterCapPoints: number;
        afterCapBps?: number;
        validFrom: Date;
        validTo: Date | null;
      }) {
        rulesForValidation.push({
          ...rule,
          rewardType: rule.rewardType ?? 'POINTS',
          cashbackBps: rule.cashbackBps ?? 0,
          afterCapBps: rule.afterCapBps ?? 0,
          validFrom: toIsoDate(rule.validFrom),
          validTo: rule.validTo ? toIsoDate(rule.validTo) : null,
        });
      }
      // ---------- Categories ----------
      const categoryNames = [
        'Food Delivery',
        'Movies & Entertainment',
        'Travel',
        'Pharmacy',
        'Fashion',
        'Gifting',
        'E-commerce',
        'Groceries',
        'Fuel',
        'Rent',
        'Government Payments',
        'Gaming',
        'Wallet Load',
        'Cash Withdrawal',
        'EMI / Flexipay',
        // Added for Yes Bank PaisaSave's dining+travel bonus -- distinct from
        // 'Food Delivery' (online apps like Swiggy/Zomato), since PaisaSave's
        // bonus is described by every source as restaurant/dine-in spend.
        'Dining',
        // Added for Axis NEO's published exclusions.
        'Utilities',
        'Mobile Recharge',
        'Education',
        'Insurance',
        'Gift Cards',
        'Tolls',
        // Added for Swiggy Ornge's published list of 5% online categories.
        'Electronics',
        'Personal Care',
        'Pet Supplies',
      ] as const;
      const categories = Object.fromEntries(
        await Promise.all(
          categoryNames.map(
            async (name) => [name, await tx.category.upsert({ where: { name }, create: { name }, update: {} })] as const,
          ),
        ),
      );

      // ---------- Merchants ----------
      // name -> default category
      const merchantSpecs: Record<string, (typeof categoryNames)[number]> = {
        'Apollo 24x7': 'Pharmacy',
        BookMyShow: 'Movies & Entertainment',
        Cleartrip: 'Travel',
        "Domino's": 'Food Delivery',
        IGP: 'Gifting',
        Myntra: 'Fashion',
        Netmeds: 'Pharmacy',
        Swiggy: 'Food Delivery',
        Yatra: 'Travel',
        GyFTR: 'Gifting',
        'Tata CLiQ': 'Fashion',
        Amazon: 'E-commerce',
        Flipkart: 'E-commerce',
        BigBasket: 'Groceries',
        'Reliance Smart': 'Groceries',
        District: 'Movies & Entertainment',
        Zomato: 'Food Delivery',
        Blinkit: 'Groceries',
        // An offer applies to a whole merchant, so these are separate from
        // Paytm and Cleartrip: their offers cover only part of what each sells.
        'Paytm Recharge': 'Mobile Recharge',
        'Cleartrip Flights': 'Travel',
        'Cleartrip Hotels': 'Travel',
        // Recharges and bills paid inside Amazon earn a different rate from shopping there.
        'Amazon Pay Recharge & Bills': 'Mobile Recharge',
        EazyDiner: 'Dining',
        Nykaa: 'Personal Care',
        Ajio: 'Fashion',
        Meesho: 'Fashion',
        PharmEasy: 'Pharmacy',
        Croma: 'Electronics',
        'Vijay Sales': 'Electronics',
        'Reliance Digital': 'Electronics',
        Netflix: 'Movies & Entertainment',
        Hotstar: 'Movies & Entertainment',
        SonyLIV: 'Movies & Entertainment',
        Uber: 'Travel',
        Ola: 'Travel',
        'Paytm Travel': 'Travel',
        EaseMyTrip: 'Travel',
        Ixigo: 'Travel',
        Goibibo: 'Travel',
        KFC: 'Dining',
        "McDonald's": 'Dining',
        Rapido: 'Travel',
        Paytm: 'Mobile Recharge',
      };
      const merchants = Object.fromEntries(
        await Promise.all(
          Object.entries(merchantSpecs).map(async ([name, categoryName]) => {
            const defaultCategoryId = categories[categoryName].id;
            return [
              name,
              await tx.merchant.upsert({
                where: { name },
                create: { name, defaultCategoryId },
                update: {},
              }),
            ] as const;
          }),
        ),
      );

      type RuleData = Omit<Prisma.RewardRuleUncheckedCreateInput, 'id' | 'productId' | 'validFrom'>;
      const addRule = async (id: string, productId: string, rule: RuleData) => {
        const data = {
          productId,
          kind: 'EARN' as const,
          priority: 0,
          merchantId: null,
          categoryId: null,
          channel: null,
          points: 0,
          perAmountPaise: 1,
          capGroupId: null,
          afterCapPoints: 0,
          validFrom: CORRECTED_ON,
          validTo: null,
          ...rule,
        };
        await system.rule(id, data);
        trackRule({ id, ...data } as Parameters<typeof trackRule>[0]);
      };
      const exclude = async (prefix: string, productId: string, names: readonly (typeof categoryNames)[number][]) => {
        for (const name of names) await addRule(`${prefix}-exclude-${slugify(name)}`, productId, { kind: 'EXCLUDE', categoryId: categories[name].id });
      };

      // ---------- SBI SimplyCLICK ----------
      // 1 point = 25 paise. Cap: 10,000 points/month, assumed shared between
      // 10X and 5X (sources disagree) -- kept configurable via sbiCap.limit.
      const sbi = await system.product({ bank: 'SBI', name: 'SimplyCLICK', pointsUnitName: 'Reward Points' });
      await system.pointValue({ productId: sbi.id, paisePerPoint: 25, validFrom: COLLECTED_ON });
      const sbiCap = await system.cap({ productId: sbi.id, name: 'Monthly 10X + 5X shared cap', limit: 10000, unit: 'POINTS', period: 'CALENDAR_MONTH' });
      trackCapGroup(sbiCap);

      const sbiTenXMerchants = [
        'Apollo 24x7',
        'BookMyShow',
        'Cleartrip',
        'Cleartrip Flights',
        'Cleartrip Hotels',
        "Domino's",
        'IGP',
        'Myntra',
        'Netmeds',
        'Swiggy',
        'Yatra',
        'GyFTR',
        'Tata CLiQ',
      ];
      for (const merchantName of sbiTenXMerchants) {
        const id = `sbi-10x-${slugify(merchantName)}`;
        const data = {
          productId: sbi.id,
          kind: 'EARN' as const,
          priority: 0,
          merchantId: merchants[merchantName].id,
          categoryId: null,
          channel: null,
          points: 10,
          perAmountPaise: 10000, // per Rs 100
          capGroupId: sbiCap.id,
          afterCapPoints: 1, // falls back to the 1x "after cap" rate
          validFrom: COLLECTED_ON,
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }
      // 5 points per Rs 100 on all other ONLINE spends
      {
        const id = 'sbi-5x-online';
        const data = {
          productId: sbi.id,
          kind: 'EARN' as const,
          priority: 10,
          merchantId: null,
          categoryId: null,
          channel: 'ONLINE' as const,
          points: 5,
          perAmountPaise: 10000,
          capGroupId: sbiCap.id,
          afterCapPoints: 1,
          validFrom: COLLECTED_ON,
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }
      // 1 point per Rs 100 OFFLINE (this rate equals the "after cap" rate too, so capping it is a no-op either way)
      {
        const id = 'sbi-1x-offline';
        const data = {
          productId: sbi.id,
          kind: 'EARN' as const,
          priority: 20,
          merchantId: null,
          categoryId: null,
          channel: 'OFFLINE' as const,
          points: 1,
          perAmountPaise: 10000,
          capGroupId: sbiCap.id,
          afterCapPoints: 1,
          validFrom: COLLECTED_ON,
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }
      // Excluded categories: rent, government, gaming, wallet loads, fuel, cash, Flexipay
      for (const categoryName of ['Rent', 'Government Payments', 'Gaming', 'Wallet Load', 'Fuel', 'Cash Withdrawal', 'EMI / Flexipay'] as const) {
        const id = `sbi-exclude-${slugify(categoryName)}`;
        const data = {
          productId: sbi.id,
          kind: 'EXCLUDE' as const,
          priority: 0,
          merchantId: null,
          categoryId: categories[categoryName].id,
          channel: null,
          points: 0,
          perAmountPaise: 10000,
          capGroupId: null,
          afterCapPoints: 0,
          validFrom: COLLECTED_ON,
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }

      // ---------- HDFC MoneyBack+ ----------
      // 1 point = 20 paise (some sources say 25 -- recorded as an open question, see CLAUDE.md).
      // HDFC's terms (15 May 2026) confirm that the cap of 2,500 points a month
      // applies only to the 5 bonus shops, and that 1 point is worth 20 paise as
      // cashback. Not modeled: groceries are also limited to 1,000 points a month.
      const hdfc = await system.product({ bank: 'HDFC', name: 'MoneyBack+', pointsUnitName: 'CashPoints' });
      await system.pointValue({ productId: hdfc.id, paisePerPoint: 20, validFrom: COLLECTED_ON });
      const hdfcCap = await system.cap({ productId: hdfc.id, name: 'Monthly 20X merchant cap', limit: 2500, unit: 'POINTS', period: 'CALENDAR_MONTH' });
      trackCapGroup(hdfcCap);

      const hdfcTwentyXMerchants = ['Amazon', 'Flipkart', 'Swiggy', 'BigBasket', 'Reliance Smart'];
      for (const merchantName of hdfcTwentyXMerchants) {
        const id = `hdfc-20x-${slugify(merchantName)}`;
        const data = {
          productId: hdfc.id,
          kind: 'EARN' as const,
          priority: 0,
          merchantId: merchants[merchantName].id,
          categoryId: null,
          channel: null,
          points: 20,
          perAmountPaise: 20000, // per Rs 200
          capGroupId: hdfcCap.id,
          afterCapPoints: 2, // falls back to the base rate after the cap
          validFrom: COLLECTED_ON,
          validTo: BEFORE_CORRECTION,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
        // "Spends beyond the capping of 2,500 shall not be considered for CashPoints posting."
        await addRule(`${id}-strict-cap`, hdfc.id, { merchantId: data.merchantId, points: 20, perAmountPaise: 20000, capGroupId: hdfcCap.id });
      }
      await exclude('hdfc', hdfc.id, ['Gift Cards', 'EMI / Flexipay', 'Cash Withdrawal']);
      // 2 points per Rs 200 on other spends -- treated as uncapped base rate
      {
        const id = 'hdfc-2x-other';
        const data = {
          productId: hdfc.id,
          kind: 'EARN' as const,
          priority: 10,
          merchantId: null,
          categoryId: null,
          channel: null,
          points: 2,
          perAmountPaise: 20000,
          capGroupId: null,
          afterCapPoints: 0,
          validFrom: COLLECTED_ON,
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }
      for (const categoryName of ['Fuel', 'Rent', 'Government Payments', 'Wallet Load'] as const) {
        const id = `hdfc-exclude-${slugify(categoryName)}`;
        const data = {
          productId: hdfc.id,
          kind: 'EXCLUDE' as const,
          priority: 0,
          merchantId: null,
          categoryId: categories[categoryName].id,
          channel: null,
          points: 0,
          perAmountPaise: 20000,
          capGroupId: null,
          afterCapPoints: 0,
          validFrom: COLLECTED_ON,
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }

      // ---------- Axis My Zone ----------
      // 1 point = 20 paise. No monthly cap stated for the base 4X rate.
      const axis = await system.product({ bank: 'Axis', name: 'My Zone', pointsUnitName: 'Reward Points' });
      await system.pointValue({ productId: axis.id, paisePerPoint: 20, validFrom: COLLECTED_ON });
      {
        const id = 'axis-4x-eligible';
        const data = {
          productId: axis.id,
          kind: 'EARN' as const,
          priority: 100,
          merchantId: null,
          categoryId: null,
          channel: null,
          points: 4,
          perAmountPaise: 20000,
          capGroupId: null,
          afterCapPoints: 0,
          validFrom: COLLECTED_ON,
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }
      for (const categoryName of ['Rent', 'Wallet Load', 'Fuel', 'Government Payments', 'EMI / Flexipay'] as const) {
        const id = `axis-exclude-${slugify(categoryName)}`;
        const data = {
          productId: axis.id,
          kind: 'EXCLUDE' as const,
          priority: 0,
          merchantId: null,
          categoryId: categories[categoryName].id,
          channel: null,
          points: 0,
          perAmountPaise: 20000,
          capGroupId: null,
          afterCapPoints: 0,
          validFrom: COLLECTED_ON,
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }

      // Axis's own terms: never earned points, but missing from the first version.
      await exclude('axis', axis.id, ['Utilities', 'Mobile Recharge', 'Insurance', 'Gift Cards', 'Tolls', 'Cash Withdrawal']);

      // ---------- Swiggy Ornge HDFC Bank Credit Card ----------
      // Corrected 1 Jan 2027 from HDFC's terms dated 15 Dec 2026. The first version
      // gave 5% on every online purchase; only the shops and categories HDFC lists
      // earn that. The rest earns 1%. Cashback, so there's no PointValue row.
      // Not modeled: HDFC's minimum purchase (Rs 249 for 5%, Rs 100 for 1%).
      const swiggyOrnge = await system.product({ bank: 'HDFC', name: 'Swiggy Ornge', pointsUnitName: null, rewardType: 'CASHBACK' });
      const swiggyOrngeCap = await system.cap({ productId: swiggyOrnge.id, name: 'Monthly Swiggy-app cashback cap', limit: 1500_00, unit: 'PAISE', period: 'CALENDAR_MONTH' });
      trackCapGroup(swiggyOrngeCap);
      {
        // 5% on the Swiggy app itself (food delivery, Instamart, Dineout),
        // capped at Rs 1,500/month; falls back to the 1% base rate after.
        const id = 'swiggy-ornge-5x-swiggy-app';
        const data = {
          productId: swiggyOrnge.id,
          kind: 'EARN' as const,
          rewardType: 'CASHBACK' as const,
          priority: 0,
          merchantId: merchants['Swiggy'].id,
          categoryId: null,
          channel: null,
          points: 0,
          cashbackBps: 500,
          perAmountPaise: 1,
          capGroupId: swiggyOrngeCap.id,
          afterCapPoints: 0,
          afterCapBps: 100,
          validFrom: NEW_PRODUCTS_COLLECTED_ON,
          validTo: BEFORE_CORRECTION,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }
      {
        // Wrong: HDFC never paid 5% on every online purchase.
        const id = 'swiggy-ornge-5x-online';
        const data = {
          productId: swiggyOrnge.id,
          kind: 'EARN' as const,
          rewardType: 'CASHBACK' as const,
          priority: 10,
          merchantId: null,
          categoryId: null,
          channel: 'ONLINE' as const,
          points: 0,
          cashbackBps: 500,
          perAmountPaise: 1,
          capGroupId: null,
          afterCapPoints: 0,
          afterCapBps: 0,
          validFrom: NEW_PRODUCTS_COLLECTED_ON,
          validTo: BEFORE_CORRECTION,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }
      {
        // 1% base rate on everything else (OFFLINE spends).
        const id = 'swiggy-ornge-1x-offline';
        const data = {
          productId: swiggyOrnge.id,
          kind: 'EARN' as const,
          rewardType: 'CASHBACK' as const,
          priority: 20,
          merchantId: null,
          categoryId: null,
          channel: 'OFFLINE' as const,
          points: 0,
          cashbackBps: 100,
          perAmountPaise: 1,
          capGroupId: null,
          afterCapPoints: 0,
          afterCapBps: 0,
          validFrom: NEW_PRODUCTS_COLLECTED_ON,
          validTo: BEFORE_CORRECTION,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }
      for (const categoryName of ['Fuel', 'Rent', 'Government Payments', 'Wallet Load'] as const) {
        const id = `swiggy-ornge-exclude-${slugify(categoryName)}`;
        const data = {
          productId: swiggyOrnge.id,
          kind: 'EXCLUDE' as const,
          priority: 0,
          merchantId: null,
          categoryId: categories[categoryName].id,
          channel: null,
          points: 0,
          perAmountPaise: 1,
          capGroupId: null,
          afterCapPoints: 0,
          validFrom: NEW_PRODUCTS_COLLECTED_ON,
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }

      const ornge5 = await system.cap({ productId: swiggyOrnge.id, name: '5% cashback per billing cycle', limit: 1500_00, unit: 'PAISE', period: 'STATEMENT_CYCLE' });
      const ornge1 = await system.cap({ productId: swiggyOrnge.id, name: '1% cashback per billing cycle', limit: 1000_00, unit: 'PAISE', period: 'STATEMENT_CYCLE' });
      trackCapGroup(ornge5);
      trackCapGroup(ornge1);
      const orngeFive = { rewardType: 'CASHBACK' as const, cashbackBps: 500, capGroupId: ornge5.id };
      await addRule('swiggy-ornge-5pc-swiggy', swiggyOrnge.id, { ...orngeFive, merchantId: merchants['Swiggy'].id });
      const orngeShops = [
        'Amazon', 'Flipkart', 'Myntra', 'Nykaa', 'Ajio', 'Meesho', 'PharmEasy', 'Croma', 'Vijay Sales', 'Reliance Digital',
        'Netflix', 'Hotstar', 'SonyLIV', 'BookMyShow', 'Uber', 'Ola', 'Cleartrip', 'Cleartrip Flights', 'Cleartrip Hotels',
        'Paytm Travel', 'EaseMyTrip', 'Ixigo', 'Yatra', 'Goibibo',
      ];
      for (const name of orngeShops) await addRule(`swiggy-ornge-5pc-${slugify(name)}`, swiggyOrnge.id, { ...orngeFive, merchantId: merchants[name].id, channel: 'ONLINE' });
      for (const name of ['Fashion', 'Pharmacy', 'Electronics', 'Personal Care', 'Pet Supplies'] as const) {
        await addRule(`swiggy-ornge-5pc-category-${slugify(name)}`, swiggyOrnge.id, { ...orngeFive, categoryId: categories[name].id, channel: 'ONLINE', priority: 10 });
      }
      await addRule('swiggy-ornge-1pc-other', swiggyOrnge.id, { rewardType: 'CASHBACK', cashbackBps: 100, capGroupId: ornge1.id, priority: 20 });
      await exclude('swiggy-ornge', swiggyOrnge.id, ['Education', 'Gaming', 'Gift Cards', 'EMI / Flexipay', 'Cash Withdrawal']);

      // ---------- Yes Bank / Paisabazaar PaisaSave ----------
      // Collected 29 Dec 2026. The card was relaunched in Dec 2025 with a
      // different reward structure than its 2024 launch -- this models the
      // current (post-relaunch) structure only; sources partly disagree on
      // exact figures, verify before relying on it. Cashback, not points.
      // UNVERIFIED: this card's headline benefit ("6% on dining and travel,
      // ₹3,000/month combined cap, 1% after") is modeled as two EARN
      // CASHBACK rules (Dining category, Travel category) sharing one
      // capGroup -- the "Dining" category is new (see categoryNames above)
      // since no merchant/category data distinguishes dine-in from food
      // delivery apps in this catalogue yet.
      const paisaSave = await system.product({ bank: 'Yes Bank', name: 'PaisaSave', pointsUnitName: null, rewardType: 'CASHBACK' });
      const paisaSaveCap = await system.cap({ productId: paisaSave.id, name: 'Monthly dining + travel cashback cap', limit: 3000_00, unit: 'PAISE', period: 'CALENDAR_MONTH' });
      trackCapGroup(paisaSaveCap);
      for (const categoryName of ['Dining', 'Travel'] as const) {
        const id = `paisasave-6x-${slugify(categoryName)}`;
        const data = {
          productId: paisaSave.id,
          kind: 'EARN' as const,
          rewardType: 'CASHBACK' as const,
          priority: 0,
          merchantId: null,
          categoryId: categories[categoryName].id,
          channel: null,
          points: 0,
          cashbackBps: 600,
          perAmountPaise: 1,
          capGroupId: paisaSaveCap.id,
          afterCapPoints: 0,
          afterCapBps: 100,
          validFrom: NEW_PRODUCTS_COLLECTED_ON,
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }
      {
        // 1% base rate on everything else, uncapped.
        const id = 'paisasave-1x-other';
        const data = {
          productId: paisaSave.id,
          kind: 'EARN' as const,
          rewardType: 'CASHBACK' as const,
          priority: 10,
          merchantId: null,
          categoryId: null,
          channel: null,
          points: 0,
          cashbackBps: 100,
          perAmountPaise: 1,
          capGroupId: null,
          afterCapPoints: 0,
          afterCapBps: 0,
          validFrom: NEW_PRODUCTS_COLLECTED_ON,
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }
      for (const categoryName of ['Fuel', 'Rent', 'Government Payments', 'Wallet Load'] as const) {
        const id = `paisasave-exclude-${slugify(categoryName)}`;
        const data = {
          productId: paisaSave.id,
          kind: 'EXCLUDE' as const,
          priority: 0,
          merchantId: null,
          categoryId: categories[categoryName].id,
          channel: null,
          points: 0,
          perAmountPaise: 1,
          capGroupId: null,
          afterCapPoints: 0,
          validFrom: NEW_PRODUCTS_COLLECTED_ON,
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }

      // ---------- Axis NEO ----------
      // Verified 30 Dec 2026 against Axis Bank's own documents (NEO product
      // page, NEO EDGE REWARD exclusions, NEO terms revisions, per-offer
      // terms). 1 point = 20 paise is Axis's published EDGE REWARD value.
      // Dates are the ones Axis states; otherwise the day it was verified.
      const NEO_VERIFIED_ON = new Date('2026-12-30T00:00:00.000Z');
      const neo = await system.product({ bank: 'Axis', name: 'NEO', pointsUnitName: 'EDGE REWARD Points' });
      await system.pointValue({ productId: neo.id, paisePerPoint: 20, validFrom: NEO_VERIFIED_ON });
      {
        const id = 'axis-neo-1x-base';
        const data = {
          productId: neo.id,
          kind: 'EARN' as const,
          priority: 100,
          merchantId: null,
          categoryId: null,
          channel: null,
          points: 1,
          perAmountPaise: 20000,
          capGroupId: null,
          afterCapPoints: 0,
          validFrom: NEO_VERIFIED_ON,
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }
      // "Utility & Telecom" covers both Utilities and Mobile Recharge.
      const neoExclusions: [(typeof categoryNames)[number], string][] = [
        ['Utilities', '2025-06-20'],
        ['Mobile Recharge', '2025-06-20'],
        ['Education', '2025-06-20'],
        ['Rent', '2025-06-20'],
        ['Wallet Load', '2025-06-20'],
        ['Government Payments', '2025-06-20'],
        ['Insurance', '2025-06-20'],
        ['Fuel', '2025-06-20'],
        ['Cash Withdrawal', '2025-06-20'],
        ['Gift Cards', '2026-08-28'],
        ['Tolls', '2026-08-28'],
      ];
      for (const [categoryName, validFrom] of neoExclusions) {
        const id = `axis-neo-exclude-${slugify(categoryName)}`;
        const data = {
          productId: neo.id,
          kind: 'EXCLUDE' as const,
          priority: 0,
          merchantId: null,
          categoryId: categories[categoryName].id,
          channel: null,
          points: 0,
          perAmountPaise: 20000,
          capGroupId: null,
          afterCapPoints: 0,
          validFrom: new Date(validFrom),
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }
      const neoOffers = [
        {
          id: 'offer-axis-neo-zomato',
          merchantId: merchants['Zomato'].id,
          title: 'Rs 120 off food delivery (code AXISNEO)',
          discountType: 'FLAT' as const,
          discountValue: 120_00,
          maxDiscountPaise: 120_00,
          minSpendPaise: 499_00,
          usesPerMonth: 2,
          validFrom: new Date('2025-07-01'),
        },
        {
          id: 'offer-axis-neo-blinkit',
          merchantId: merchants['Blinkit'].id,
          title: '10% off up to Rs 250 (code AXISNEO)',
          discountType: 'PERCENT' as const,
          discountValue: 10,
          maxDiscountPaise: 250_00,
          minSpendPaise: 750_00,
          usesPerMonth: 1,
          validFrom: NEO_VERIFIED_ON,
        },
        {
          id: 'offer-axis-neo-paytm-recharge',
          merchantId: merchants['Paytm Recharge'].id,
          title: '5% off mobile, broadband or DTH up to Rs 150 (code AXISNEO)',
          discountType: 'PERCENT' as const,
          discountValue: 5,
          maxDiscountPaise: 150_00,
          minSpendPaise: 299_00,
          usesPerMonth: 1,
          validFrom: NEO_VERIFIED_ON,
        },
        {
          // The bank limits this by amount (Rs 100 a month), not by uses. One
          // use a month never promises more than that. Its waiver of the past
          // spend for newly issued cards is not modeled.
          id: 'offer-axis-neo-bookmyshow',
          merchantId: merchants['BookMyShow'].id,
          title: '10% off movie tickets up to Rs 100',
          discountType: 'PERCENT' as const,
          discountValue: 10,
          maxDiscountPaise: 100_00,
          minSpendPaise: 0,
          usesPerMonth: 1,
          requiredPastSpendPaise: 25_000_00,
          requiredPastMonths: 3,
          validFrom: new Date('2026-11-01'),
        },
        {
          // The Cleartrip terms say both "once per month" and "once per user,
          // per product during the offer period"; once a month is modeled.
          id: 'offer-axis-neo-cleartrip-flights',
          merchantId: merchants['Cleartrip Flights'].id,
          title: '7% off flights up to Rs 2,000 (code CTAXISNEO)',
          discountType: 'PERCENT' as const,
          discountValue: 7,
          maxDiscountPaise: 2_000_00,
          minSpendPaise: 0,
          usesPerMonth: 1,
          validFrom: new Date('2026-05-11'),
          validTo: new Date('2027-11-30'),
        },
        {
          id: 'offer-axis-neo-cleartrip-hotels',
          merchantId: merchants['Cleartrip Hotels'].id,
          title: '18% off hotels up to Rs 4,000 (code CTAXISNEO)',
          discountType: 'PERCENT' as const,
          discountValue: 18,
          maxDiscountPaise: 4_000_00,
          minSpendPaise: 4_000_00,
          usesPerMonth: 1,
          validFrom: new Date('2026-05-11'),
          validTo: new Date('2027-11-30'),
        },
      ];
      for (const { id, ...offer } of neoOffers) {
        const data = { ...offer, productId: neo.id };
        await system.offer(id, data);
      }

      // My Zone has the same Cleartrip offer as NEO, with its own code.
      await system.offer('offer-axis-cleartrip-flights', {
        productId: axis.id,
        merchantId: merchants['Cleartrip Flights'].id,
        title: '7% off flights up to Rs 2,000 (code CTAXISMYZONE)',
        discountType: 'PERCENT',
        discountValue: 7,
        maxDiscountPaise: 2_000_00,
        usesPerMonth: 1,
        validFrom: CORRECTED_ON,
        validTo: new Date('2027-11-30'),
      });
      await system.offer('offer-axis-cleartrip-hotels', {
        productId: axis.id,
        merchantId: merchants['Cleartrip Hotels'].id,
        title: '18% off hotels up to Rs 4,000 (code CTAXISMYZONE)',
        discountType: 'PERCENT',
        discountValue: 18,
        maxDiscountPaise: 4_000_00,
        minSpendPaise: 4_000_00,
        usesPerMonth: 1,
        validFrom: CORRECTED_ON,
        validTo: new Date('2027-11-30'),
      });

      // Swiggy Ornge offers, for a limited period with no end date published.
      // HDFC gives the Cleartrip rates, Cleartrip the Rs 1,500 limits. The flight
      // rate is 6.35%, but discounts here are whole percents, so it is rounded down.
      await system.offer('offer-swiggy-ornge-nykaa', {
        productId: swiggyOrnge.id,
        merchantId: merchants['Nykaa'].id,
        title: '5% off Nykaa orders of Rs 1,000 or more, up to Rs 100',
        discountType: 'PERCENT',
        discountValue: 5,
        maxDiscountPaise: 100_00,
        minSpendPaise: 1_000_00,
        usesPerMonth: 2,
        validFrom: CORRECTED_ON,
      });
      await system.offer('offer-swiggy-ornge-cleartrip-flights', {
        productId: swiggyOrnge.id,
        merchantId: merchants['Cleartrip Flights'].id,
        title: 'About 6% off flights up to Rs 1,500 (code CTSWHDFC)',
        discountType: 'PERCENT',
        discountValue: 6,
        maxDiscountPaise: 1_500_00,
        usesPerMonth: 1,
        validFrom: CORRECTED_ON,
      });
      await system.offer('offer-swiggy-ornge-cleartrip-hotels', {
        productId: swiggyOrnge.id,
        merchantId: merchants['Cleartrip Hotels'].id,
        title: '20% off hotels up to Rs 1,500 (code CTSWHDFC)',
        discountType: 'PERCENT',
        discountValue: 20,
        maxDiscountPaise: 1_500_00,
        usesPerMonth: 1,
        validFrom: CORRECTED_ON,
      });

      // ---------- Amazon Pay ICICI ----------
      // ICICI's terms (updated 12 Oct 2026). Amazon pays 5% with Prime and 3%
      // without, and a rule can't depend on the user, so each is its own product.
      // Points become Amazon Pay balance at Rs 1 each, so cashback is modeled.
      // Utilities outside Amazon are 0% rules, not exclusions: an exclusion would
      // also block the 2% for bills paid inside Amazon. ICICI counts telecom as a utility.
      for (const [name, prefix, amazonBps] of [['Amazon Pay (Prime)', 'icici-amazon-prime', 500], ['Amazon Pay (no Prime)', 'icici-amazon-basic', 300]] as const) {
        const { id: productId } = await system.product({ bank: 'ICICI', name, pointsUnitName: null, rewardType: 'CASHBACK', network: 'VISA' });
        const rate = (cashbackBps: number) => ({ rewardType: 'CASHBACK' as const, cashbackBps });
        await addRule(`${prefix}-amazon`, productId, { ...rate(amazonBps), merchantId: merchants['Amazon'].id });
        await addRule(`${prefix}-bills`, productId, { ...rate(200), merchantId: merchants['Amazon Pay Recharge & Bills'].id });
        for (const category of ['Utilities', 'Mobile Recharge'] as const) await addRule(`${prefix}-no-${slugify(category)}`, productId, { ...rate(0), categoryId: categories[category].id, priority: 10 });
        await addRule(`${prefix}-other`, productId, { ...rate(100), priority: 20 });
        await exclude(prefix, productId, ['Fuel', 'Rent', 'Education', 'Government Payments', 'EMI / Flexipay', 'Cash Withdrawal', 'Wallet Load']);
      }

      // ---------- RBL Paisabazaar Duet ----------
      // RBL's terms, with the exclusions in force from 1 Dec 2026. Utilities are not
      // in its exclusion table, but its own example calls an electricity bill "Not
      // Eligible". Not modeled: railways earn nothing, and the Rs 100 minimum.
      const duet = await system.product({ bank: 'RBL', name: 'Paisabazaar Duet', pointsUnitName: null, rewardType: 'CASHBACK' });
      const duetCap = await system.cap({ productId: duet.id, name: 'Monthly cashback cap', limit: 500_00, unit: 'PAISE', period: 'CALENDAR_MONTH' });
      trackCapGroup(duetCap);
      await addRule('rbl-duet-1pc', duet.id, { rewardType: 'CASHBACK', cashbackBps: 100, capGroupId: duetCap.id });
      await exclude('rbl-duet', duet.id, ['Fuel', 'Wallet Load', 'Government Payments', 'Insurance', 'Education', 'Utilities', 'EMI / Flexipay', 'Cash Withdrawal']);

      // ---------- IDFC FIRST Millennia ----------
      // IDFC FIRST's product page. Not modeled: 10X on the birthday and abroad,
      // 1X on railways.
      const millennia = await system.product({ bank: 'IDFC FIRST', name: 'FIRST Millennia', pointsUnitName: 'Reward Points' });
      await system.pointValue({ productId: millennia.id, paisePerPoint: 25, validFrom: CORRECTED_ON });
      for (const name of ['Dining', 'Travel'] as const) await addRule(`idfc-millennia-10x-${slugify(name)}`, millennia.id, { categoryId: categories[name].id, points: 10, perAmountPaise: 20000 });
      for (const name of ['Utilities', 'Mobile Recharge', 'Insurance', 'Tolls'] as const) await addRule(`idfc-millennia-1x-${slugify(name)}`, millennia.id, { categoryId: categories[name].id, points: 1, perAmountPaise: 20000 });
      await addRule('idfc-millennia-3x-other', millennia.id, { points: 3, perAmountPaise: 20000, priority: 20 });
      await exclude('idfc-millennia', millennia.id, ['Fuel', 'EMI / Flexipay', 'Cash Withdrawal']);
      // Needs any one transaction in the previous calendar month; the month before
      // the purchase is used instead.
      await system.offer('offer-idfc-millennia-district', {
        productId: millennia.id,
        merchantId: merchants['District'].id,
        title: '25% off movie tickets up to Rs 100',
        discountType: 'PERCENT',
        discountValue: 25,
        maxDiscountPaise: 100_00,
        usesPerMonth: 1,
        requiredPastSpendPaise: 1,
        requiredPastMonths: 1,
        validFrom: CORRECTED_ON,
      });

      // ---------- IndusInd EazyDiner (two cards) ----------
      // IndusInd's product pages. Point values come from the worked examples there.
      // Platinum: 0.7 points per Rs 100 is 1 point per Rs 142.85. Telecom is assumed
      // to count as a utility, as other banks do.
      const edPlatinum = await system.product({ bank: 'IndusInd', name: 'EazyDiner Platinum', pointsUnitName: 'Reward Points' });
      await system.pointValue({ productId: edPlatinum.id, paisePerPoint: 20, validFrom: CORRECTED_ON });
      await addRule('indusind-ed-platinum-base', edPlatinum.id, { points: 2, perAmountPaise: 10000, priority: 20 });
      for (const name of ['Insurance', 'Rent', 'Utilities', 'Mobile Recharge', 'Government Payments'] as const) {
        await addRule(`indusind-ed-platinum-low-${slugify(name)}`, edPlatinum.id, { categoryId: categories[name].id, points: 1, perAmountPaise: 14285 });
      }
      await exclude('indusind-ed-platinum', edPlatinum.id, ['Fuel', 'Cash Withdrawal']);
      await system.offer('offer-indusind-ed-platinum-eazydiner', {
        productId: edPlatinum.id,
        merchantId: merchants['EazyDiner'].id,
        title: '20% off up to Rs 500 when you pay in the EazyDiner app',
        discountType: 'PERCENT',
        discountValue: 20,
        maxDiscountPaise: 500_00,
        usesPerMonth: 3,
        validFrom: CORRECTED_ON,
      });
      await system.offer('offer-indusind-ed-platinum-bookmyshow', {
        productId: edPlatinum.id,
        merchantId: merchants['BookMyShow'].id,
        title: 'Second movie ticket free when you book 2, up to Rs 200',
        discountType: 'PERCENT',
        discountValue: 50,
        maxDiscountPaise: 200_00,
        usesPerMonth: 1,
        validFrom: CORRECTED_ON,
      });

      const edSignature = await system.product({ bank: 'IndusInd', name: 'EazyDiner Signature', pointsUnitName: 'Reward Points' });
      await system.pointValue({ productId: edSignature.id, paisePerPoint: 10, validFrom: CORRECTED_ON });
      for (const name of ['Travel', 'Movies & Entertainment', 'E-commerce', 'Fashion', 'Electronics'] as const) {
        await addRule(`indusind-ed-signature-10x-${slugify(name)}`, edSignature.id, { categoryId: categories[name].id, points: 10, perAmountPaise: 10000 });
      }
      await addRule('indusind-ed-signature-base', edSignature.id, { points: 4, perAmountPaise: 10000, priority: 20 });
      await exclude('indusind-ed-signature', edSignature.id, ['Fuel', 'Dining', 'Cash Withdrawal']);
      // The bank limits this to Rs 2,000 a month, not by uses. Two uses never promise
      // more than that. The extra Rs 3,000 after Rs 30,000 of spending is not modeled.
      await system.offer('offer-indusind-ed-signature-eazydiner', {
        productId: edSignature.id,
        merchantId: merchants['EazyDiner'].id,
        title: '25% off up to Rs 1,000 when you pay in the EazyDiner app',
        discountType: 'PERCENT',
        discountValue: 25,
        maxDiscountPaise: 1_000_00,
        usesPerMonth: 2,
        validFrom: CORRECTED_ON,
      });

      // Audit finding A4: validate the full rule set for genuinely
      // overlapping same-priority EARN rules before committing anything.
      const overlaps = validateRuleSet(rulesForValidation);
      if (overlaps.length > 0) {
        throw new Error(
          `validateRuleSet found ${overlaps.length} overlapping EARN rule(s), aborting seed:\n` +
            overlaps.map((o) => `  - ${o.reason}`).join('\n'),
        );
      }

      // Cashback-cap review: reject any rule whose cap/reward-type shape
      // this engine cannot compute correctly (e.g. a CASHBACK rule pointed
      // at a POINTS-unit cap) instead of silently miscalculating it.
      const capGroupsById = new Map(capGroupsForValidation.map((g) => [g.id, g]));
      const shapeProblems = validateRewardRuleShape(rulesForValidation, capGroupsById);
      if (shapeProblems.length > 0) {
        throw new Error(
          `validateRewardRuleShape found ${shapeProblems.length} unsupported rule configuration(s), aborting seed:\n` +
            shapeProblems.map((p) => `  - rule "${p.ruleId}": ${p.reason}`).join('\n'),
        );
      }

      // Swiggy: Rs 120 off orders of Rs 500+, 2 uses/month
      await system.offer('offer-axis-swiggy-120-off', {
          productId: axis.id,
          merchantId: merchants['Swiggy'].id,
          title: 'Rs 120 off orders of Rs 500 or more',
          discountType: 'FLAT',
          discountValue: 12000,
          minSpendPaise: 50000,
          usesPerMonth: 2,
          validFrom: COLLECTED_ON,
      });
      // District: second ticket free, up to Rs 200/month, needs Rs 25,000 spend in the previous 3 months
      await system.offer('offer-axis-district-second-ticket-free', {
          productId: axis.id,
          merchantId: merchants['District'].id,
          title: 'Second movie ticket free on District',
          discountType: 'PERCENT',
          discountValue: 100,
          maxDiscountPaise: 20000,
          minSpendPaise: 0,
          usesPerMonth: 1,
          requiredPastSpendPaise: 25_000_00,
          requiredPastMonths: 3,
          validFrom: COLLECTED_ON,
          validTo: new Date('2026-12-31'),
      });
      // The row above gave Rs 200 off any order over Rs 200. One free ticket out
      // of two is half the order, so it now assumes exactly two tickets.
      await system.offer('offer-axis-district-second-ticket-free-half', {
          productId: axis.id,
          merchantId: merchants['District'].id,
          title: 'Second movie ticket free when you book 2, up to Rs 200',
          discountType: 'PERCENT',
          discountValue: 50,
          maxDiscountPaise: 20000,
          minSpendPaise: 0,
          usesPerMonth: 1,
          requiredPastSpendPaise: 25_000_00,
          requiredPastMonths: 3,
          validFrom: new Date('2027-01-01'),
          seriesId: 'offer-axis-district-second-ticket-free',
      });

      system.assertNothingDiffers();

      // eslint-disable-next-line no-console
      console.log('Seed complete:', {
        sbi: sbi.id,
        hdfc: hdfc.id,
        axis: axis.id,
        swiggyOrnge: swiggyOrnge.id,
        paisaSave: paisaSave.id,
        neo: neo.id,
        duet: duet.id,
        millennia: millennia.id,
        edPlatinum: edPlatinum.id,
        edSignature: edSignature.id,
      });
    },
    // Long, because GitHub runs this far away from the database (several minutes of waiting, not work).
    { timeout: 600_000 },
  );
}

if (require.main === module) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  seedCatalogue(prisma)
    .catch((err) => {
      // eslint-disable-next-line no-console
      console.error(err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
