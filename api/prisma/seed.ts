// Seed data for SwipeSmart's catalogue (CardProduct, Category, Merchant,
// CapGroup, RewardRule, Offer, PointValue). Source: CLAUDE.md "Seed data"
// section, collected 24 Dec 2026, partly from review sites -- verify
// against bank pages before relying on it.
//
// Audit finding A2 fix: this used to wipe every catalogue table with
// plain deleteMany() calls and recreate everything with create(), which
// (a) was not atomic -- a failure partway through left a half-deleted
// catalogue -- and (b) would fail outright the first time it's rerun
// after a real Card.productId references a CardProduct, since that FK is
// onDelete: Restrict. It is now upsert-based (idempotent: rerunning
// updates existing rows in place instead of deleting them) and wrapped in
// a single prisma.$transaction so a failure rolls back everything, never
// leaving a partial catalogue. See the throwaway-database verification
// in the Step 2 remediation report for how this was tested.
//
// RewardRule and Offer have no natural business-key @@unique constraint
// (only `id`), so this script assigns deterministic, human-readable `id`
// strings to every seeded row of those two models and upserts by `id`.
// Every other catalogue model already has a natural unique key
// (CardProduct[bank,name], Category.name, Merchant.name,
// CapGroup[productId,name], PointValue[productId,validFrom]) and is
// upserted by that instead.
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { toIsoDate, validateRewardRuleShape, validateRuleSet, type CapGroupInput, type RewardRuleInput } from '@swipe-smart/rules-engine';
import { PrismaClient } from '../src/generated/prisma/client';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is not set');
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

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

// Collected here purely so validateRuleSet (A4) can check the full set
// for genuinely overlapping EARN rules before the transaction commits.
const rulesForValidation: RewardRuleInput[] = [];
// CapGroup rows tracked here too, so validateRewardRuleShape (cashback-cap
// review) can check every rule's capGroupId resolves to a CapGroup whose
// unit actually matches the rule's rewardType, before anything commits.
const capGroupsForValidation: CapGroupInput[] = [];
function trackCapGroup(capGroup: { id: string; productId: string; limit: number; unit: 'POINTS' | 'PAISE'; period: 'CALENDAR_MONTH' | 'STATEMENT_CYCLE' }) {
  capGroupsForValidation.push(capGroup);
}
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

async function main() {
  await prisma.$transaction(
    async (tx) => {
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
                update: { defaultCategoryId },
              }),
            ] as const;
          }),
        ),
      );

      // ---------- SBI SimplyCLICK ----------
      // 1 point = 25 paise. Cap: 10,000 points/month, assumed shared between
      // 10X and 5X (sources disagree) -- kept configurable via sbiCap.limit.
      const sbi = await tx.cardProduct.upsert({
        where: { bank_name: { bank: 'SBI', name: 'SimplyCLICK' } },
        create: { bank: 'SBI', name: 'SimplyCLICK', pointsUnitName: 'Reward Points' },
        update: { pointsUnitName: 'Reward Points' },
      });
      await tx.pointValue.upsert({
        where: { productId_validFrom: { productId: sbi.id, validFrom: COLLECTED_ON } },
        create: { productId: sbi.id, paisePerPoint: 25, validFrom: COLLECTED_ON },
        update: { paisePerPoint: 25 },
      });
      const sbiCap = await tx.capGroup.upsert({
        where: { productId_name: { productId: sbi.id, name: 'Monthly 10X + 5X shared cap' } },
        create: { productId: sbi.id, name: 'Monthly 10X + 5X shared cap', limit: 10000, unit: 'POINTS', period: 'CALENDAR_MONTH' },
        update: { limit: 10000, unit: 'POINTS', period: 'CALENDAR_MONTH' },
      });
      trackCapGroup(sbiCap);

      const sbiTenXMerchants = [
        'Apollo 24x7',
        'BookMyShow',
        'Cleartrip',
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
        trackRule({ id, ...data });
      }

      // ---------- HDFC MoneyBack+ ----------
      // 1 point = 20 paise (some sources say 25 -- recorded as an open question, see CLAUDE.md).
      // Cap of 2,500 points/month is assumed to apply only to the 20X merchant
      // bonus, not the uncapped 2X base rate -- not stated explicitly in the
      // source notes and NOT independently verified against the bank page;
      // treat this interpretation as unconfirmed, not as a confirmed benefit.
      const hdfc = await tx.cardProduct.upsert({
        where: { bank_name: { bank: 'HDFC', name: 'MoneyBack+' } },
        create: { bank: 'HDFC', name: 'MoneyBack+', pointsUnitName: 'CashPoints' },
        update: { pointsUnitName: 'CashPoints' },
      });
      await tx.pointValue.upsert({
        where: { productId_validFrom: { productId: hdfc.id, validFrom: COLLECTED_ON } },
        create: { productId: hdfc.id, paisePerPoint: 20, validFrom: COLLECTED_ON },
        update: { paisePerPoint: 20 },
      });
      const hdfcCap = await tx.capGroup.upsert({
        where: { productId_name: { productId: hdfc.id, name: 'Monthly 20X merchant cap' } },
        create: { productId: hdfc.id, name: 'Monthly 20X merchant cap', limit: 2500, unit: 'POINTS', period: 'CALENDAR_MONTH' },
        update: { limit: 2500, unit: 'POINTS', period: 'CALENDAR_MONTH' },
      });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
        trackRule({ id, ...data });
      }

      // ---------- Axis My Zone ----------
      // 1 point = 20 paise. No monthly cap stated for the base 4X rate.
      const axis = await tx.cardProduct.upsert({
        where: { bank_name: { bank: 'Axis', name: 'My Zone' } },
        create: { bank: 'Axis', name: 'My Zone', pointsUnitName: 'Reward Points' },
        update: { pointsUnitName: 'Reward Points' },
      });
      await tx.pointValue.upsert({
        where: { productId_validFrom: { productId: axis.id, validFrom: COLLECTED_ON } },
        create: { productId: axis.id, paisePerPoint: 20, validFrom: COLLECTED_ON },
        update: { paisePerPoint: 20 },
      });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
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
      const swiggyOrnge = await tx.cardProduct.upsert({
        where: { bank_name: { bank: 'HDFC', name: 'Swiggy Ornge' } },
        create: { bank: 'HDFC', name: 'Swiggy Ornge', pointsUnitName: null },
        update: { pointsUnitName: null },
      });
      const swiggyOrngeCap = await tx.capGroup.upsert({
        where: { productId_name: { productId: swiggyOrnge.id, name: 'Monthly Swiggy-app cashback cap' } },
        create: { productId: swiggyOrnge.id, name: 'Monthly Swiggy-app cashback cap', limit: 1500_00, unit: 'PAISE', period: 'CALENDAR_MONTH' },
        update: { limit: 1500_00, unit: 'PAISE', period: 'CALENDAR_MONTH' },
      });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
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
      const paisaSave = await tx.cardProduct.upsert({
        where: { bank_name: { bank: 'Yes Bank', name: 'PaisaSave' } },
        create: { bank: 'Yes Bank', name: 'PaisaSave', pointsUnitName: null },
        update: { pointsUnitName: null },
      });
      const paisaSaveCap = await tx.capGroup.upsert({
        where: { productId_name: { productId: paisaSave.id, name: 'Monthly dining + travel cashback cap' } },
        create: { productId: paisaSave.id, name: 'Monthly dining + travel cashback cap', limit: 3000_00, unit: 'PAISE', period: 'CALENDAR_MONTH' },
        update: { limit: 3000_00, unit: 'PAISE', period: 'CALENDAR_MONTH' },
      });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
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
        await tx.rewardRule.upsert({ where: { id }, create: { id, ...data }, update: data });
        trackRule({ id, ...data });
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
      await tx.offer.upsert({
        where: { id: 'offer-axis-swiggy-120-off' },
        create: {
          id: 'offer-axis-swiggy-120-off',
          productId: axis.id,
          merchantId: merchants['Swiggy'].id,
          title: 'Rs 120 off orders of Rs 500 or more',
          discountType: 'FLAT',
          discountValue: 12000,
          minSpendPaise: 50000,
          usesPerMonth: 2,
          validFrom: COLLECTED_ON,
        },
        update: {
          merchantId: merchants['Swiggy'].id,
          title: 'Rs 120 off orders of Rs 500 or more',
          discountType: 'FLAT',
          discountValue: 12000,
          minSpendPaise: 50000,
          usesPerMonth: 2,
          validFrom: COLLECTED_ON,
        },
      });
      // District: second ticket free, up to Rs 200/month, needs Rs 25,000 spend in the previous 3 months
      await tx.offer.upsert({
        where: { id: 'offer-axis-district-second-ticket-free' },
        create: {
          id: 'offer-axis-district-second-ticket-free',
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
        },
        update: {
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
        },
      });

      // eslint-disable-next-line no-console
      console.log('Seed complete (atomic, upsert-based):', {
        sbi: sbi.id,
        hdfc: hdfc.id,
        axis: axis.id,
        swiggyOrnge: swiggyOrnge.id,
        paisaSave: paisaSave.id,
      });
    },
    { timeout: 30_000 },
  );
}

main()
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
