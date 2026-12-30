// Mirrors api/src/catalogue/card-products.service.ts's responses and
// api/src/catalogue/dto/card-product.dto.ts's inputs.
import type { CardNetwork } from '../../components/cardNetwork';
import type { Channel } from '../purchases/types';

export type RewardType = 'POINTS' | 'CASHBACK';
export type VersionStatus = 'UPCOMING' | 'ACTIVE' | 'ENDED';

export interface ProductSummary {
  id: string;
  bank: string;
  name: string;
  network: CardNetwork | null;
  rewardType: RewardType;
  description: string | null;
  isSystem: boolean;
  archivedAt: string | null;
  linkedCards: number;
  activeRules: number;
  activeOffers: number;
}

export interface RuleFields {
  id: string;
  kind: 'EARN' | 'EXCLUDE';
  rewardType: RewardType;
  priority: number;
  merchantId: string | null;
  merchantName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  channel: Channel | null;
  points: number;
  cashbackBps: number;
  perAmountPaise: number;
  capGroupId: string | null;
  capName: string | null;
  afterCapPoints: number;
  afterCapBps: number;
  validFrom: string;
  validTo: string | null;
}

export interface Rule extends RuleFields {
  status: VersionStatus;
  used: boolean;
}

export type CapUnit = 'POINTS' | 'PAISE';
export type CapPeriod = 'CALENDAR_MONTH' | 'STATEMENT_CYCLE';

export interface Cap {
  id: string;
  name: string;
  unit: CapUnit;
  period: CapPeriod;
  limit: number;
  upcomingLimits: { limit: number; validFrom: string }[];
  inUse: boolean;
}

export interface OfferFields {
  id: string;
  merchantId: string;
  merchantName: string;
  title: string;
  discountType: 'FLAT' | 'PERCENT';
  discountValue: number;
  maxDiscountPaise: number | null;
  minSpendPaise: number;
  usesPerMonth: number | null;
  requiredPastSpendPaise: number | null;
  requiredPastMonths: number | null;
  validFrom: string;
  validTo: string | null;
}

export interface Offer extends OfferFields {
  status: VersionStatus;
  used: boolean;
}

export interface CatalogueChange {
  id: string;
  entity: 'PRODUCT' | 'RULE' | 'CAP' | 'OFFER' | 'POINT_VALUE';
  action: 'CREATED' | 'UPDATED' | 'REPLACED' | 'ENDED' | 'REMOVED' | 'ARCHIVED' | 'RESTORED';
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  changedBy: string;
  createdAt: string;
}

export interface Product extends Omit<ProductSummary, 'activeRules' | 'activeOffers'> {
  /** Changes to rates, exclusions and used caps must start after this date. */
  lastRewardedDate: string | null;
  rules: Rule[];
  caps: Cap[];
  offers: Offer[];
  pointValues: { id: string; paisePerPoint: number; validFrom: string }[];
  changes: CatalogueChange[];
}

export interface ProductDetailsInput {
  bank: string;
  name: string;
  network: CardNetwork | null;
  description: string | null;
}

export interface CreateProductInput extends ProductDetailsInput {
  rewardType: RewardType;
  effectiveFrom: string;
  points?: number;
  perAmountPaise?: number;
  cashbackBps?: number;
  paisePerPoint?: number;
  excludedCategoryIds?: string[];
}

export interface RuleInput {
  kind: 'EARN' | 'EXCLUDE';
  rewardType?: RewardType;
  priority?: number;
  merchantId?: string;
  categoryId?: string;
  channel?: Channel;
  points?: number;
  perAmountPaise?: number;
  cashbackBps?: number;
  capGroupId?: string;
  afterCapPoints?: number;
  afterCapBps?: number;
  effectiveFrom: string;
  validTo?: string;
}

export interface OfferInput {
  merchantId: string;
  title: string;
  discountType: 'FLAT' | 'PERCENT';
  discountValue: number;
  maxDiscountPaise?: number;
  minSpendPaise?: number;
  usesPerMonth?: number;
  requiredPastSpendPaise?: number;
  requiredPastMonths?: number;
  effectiveFrom: string;
  validTo?: string;
}
