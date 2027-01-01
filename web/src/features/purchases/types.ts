// Mirrors api/src/catalogue/catalogue.controller.ts.
export interface Category {
  id: string;
  name: string;
}

export interface Merchant {
  id: string;
  name: string;
  defaultCategoryId: string;
}

export type Channel = 'ONLINE' | 'OFFLINE';

// Mirrors api/src/purchases/dto/purchase-leg.dto.ts.
export interface PurchaseLegInput {
  cardId: string;
  amountPaise: number;
}

// Mirrors api/src/purchases/dto/upsert-purchase.dto.ts.
export interface UpsertPurchaseInput {
  merchantId?: string;
  categoryId: string;
  channel: Channel;
  date: string; // "YYYY-MM-DD"
  totalAmountPaise: number;
  note?: string;
  legs: PurchaseLegInput[];
  offerId?: string;
  /** Price before the offer's discount; sent with offerId. */
  orderValuePaise?: number;
}

// Mirrors api/src/purchases/purchases.service.ts's toDetail().
export interface PurchaseLeg {
  id: string;
  cardId: string;
  cardName: string;
  bank: string;
  amountPaise: number;
  pointsEarned: number | null;
  cashbackPaise: number | null;
}

export interface Purchase {
  id: string;
  merchantId: string | null;
  merchantName: string | null;
  categoryId: string;
  categoryName: string;
  channel: Channel;
  date: string;
  totalAmountPaise: number;
  note: string | null;
  legs: PurchaseLeg[];
  offer: { offerId: string; title: string; discountPaise: number } | null;
}

// Mirrors api/src/purchases/dto/recommend-purchase.dto.ts.
export interface RecommendPurchaseInput {
  merchantId?: string;
  categoryId: string;
  channel: Channel;
  date: string;
  amountPaise: number;
  excludePurchaseId?: string;
}

// Mirrors api/src/purchases/purchases.service.ts's RankedRecommendation.
export interface RankedRecommendation {
  cardId: string;
  cardName: string;
  bank: string;
  canAfford: boolean;
  pointsEarned: number;
  cashbackPaise: number;
  discountPaise: number;
  offer: { id: string; title: string } | null;
  /** The price minus the offer's discount. */
  payablePaise: number;
  estimatedValuePaise: number;
  reason: string;
}

export interface SplitAllocation {
  cardId: string;
  amountPaise: number;
}

export interface RecommendationResult {
  recommendations: RankedRecommendation[];
  splitSuggestion: SplitAllocation[] | null;
  otherShops: ShopOffer[];
  blockedOffers: BlockedOffer[];
  /** By card id. Empty for a past purchase. */
  repayments: Record<string, RepaymentPeriod>;
  /** Every card tied for the top; empty when none can pay. */
  bestCardIds: string[];
  longestRepaymentCardIds: string[];
}

// Mirrors packages/rules-engine/src/billing.ts.
export interface RepaymentPeriod {
  statementDate: string;
  dueDate: string;
  days: number;
  /** Set on a billing day only. */
  ifBoughtNextDay: { dueDate: string; days: number } | null;
}

export interface ShopOffer extends RankedRecommendation {
  merchantId: string;
  merchantName: string;
}

export interface BlockedOffer {
  offerId: string;
  title: string;
  merchantName: string;
  cardName: string;
  blocker:
    | { kind: 'MIN_SPEND'; missingPaise: number }
    | { kind: 'USED_UP'; usesPerMonth: number }
    | { kind: 'PAST_SPEND'; missingPaise: number; months: number };
}
