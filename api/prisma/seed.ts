// Seed data for SwipeSmart's catalogue (CardProduct, Category, Merchant,
// CapGroup, RewardRule, Offer, PointValue). Source: CLAUDE.md "Seed data"
// section, collected 24 Dec 2026, partly from review sites -- verify
// against bank pages before relying on it.
//
// Safe to rerun at any time. It creates what is missing in one transaction
// and never overwrites what is there:
//  - products added in the app (they have an owner) are skipped entirely;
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
  private readonly customProductIds = new Set<string>();
  constructor(private readonly tx: Prisma.TransactionClient) {}

  async product(data: Prisma.CardProductUncheckedCreateInput): Promise<CardProduct> {
    const [match] = await this.tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "CardProduct" WHERE "bankKey" = resolve_bank_key(${data.bank}) AND "nameKey" = product_name_key(${data.name})`;
    if (!match) return this.tx.cardProduct.create({ data });
    const existing = await this.tx.cardProduct.findUniqueOrThrow({ where: { id: match.id } });
    if (existing.ownerId) {
      this.customProductIds.add(existing.id);
      // eslint-disable-next-line no-console
      console.warn(`Skipped ${data.bank} ${data.name}: it was added in the app`);
    }
    return existing;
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
    // Nothing of a custom product is read or written; the row only has to satisfy the code below.
    if (this.customProductIds.has(data.productId)) return { ...data, id: `skipped-${label}` } as unknown as T;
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
      // Cap of 2,500 points/month is assumed to apply only to the 20X merchant
      // bonus, not the uncapped 2X base rate -- not stated explicitly in the
      // source notes and NOT independently verified against the bank page;
      // treat this interpretation as unconfirmed, not as a confirmed benefit.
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
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }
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

      // ---------- Swiggy Ornge HDFC Bank Credit Card ----------
      // Collected 29 Dec 2026, from HDFC's own product page plus review
      // sites -- sources partly disagree, verify before relying on it.
      // Cashback, not points, so there's no PointValue row (cashbackBps
      // converts straight to paise). HDFC currently lists 5% cashback on
      // Swiggy app spends (Food, Instamart, Dineout), 5% on other online
      // spends, and 1% on everything else -- modeled here as three EARN
      // CASHBACK rules by priority (merchant-specific first). The
      // 10%/₹249-minimum rate belongs to the separate BLCK variant, not
      // Ornge, and is deliberately not modeled on this product.
      // UNVERIFIED cap assumption: a ₹1,500/month cap is applied only to
      // the Swiggy-app 5% bonus (one source splits Swiggy and "other
      // spend" into separate caps; another gives a single combined
      // figure) -- the "other online" 5% rate is left uncapped here since
      // no source gave it its own confirmed limit. Treat this cap split
      // as a modeling guess, not a confirmed HDFC rule, same caveat class
      // as this file's existing SBI/HDFC MoneyBack+ notes.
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
          validTo: null,
        };
        await system.rule(id, data);
        trackRule({ id, ...data });
      }
      {
        // 5% on other ONLINE spends -- left uncapped, see the note above.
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
          validTo: null,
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
          validTo: null,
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
      });
    },
    { timeout: 30_000 },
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
