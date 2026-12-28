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
}

// Mirrors api/src/purchases/purchases.service.ts's RankedRecommendation.
export interface RankedRecommendation {
  cardId: string;
  cardName: string;
  bank: string;
  canAfford: boolean;
  pointsEarned: number;
  discountPaise: number;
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
}
