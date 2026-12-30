// Plain TypeScript types mirroring the shape of the Prisma models this
// engine needs. Deliberately duplicated rather than imported from
// @prisma/client, per CLAUDE.md: the rules engine must have no NestJS or
// Prisma imports, so it stays testable in isolation and portable.
//
// All money fields are integer paise. All dates are ISO "YYYY-MM-DD"
// strings (no time component) so string comparison sorts correctly and
// there is no timezone ambiguity between the engine and its callers.

export type Paise = number;
export type IsoDate = string; // "YYYY-MM-DD"

export type Channel = 'ONLINE' | 'OFFLINE';
export type RuleKind = 'EARN' | 'EXCLUDE';
export type RewardType = 'POINTS' | 'CASHBACK';
export type CapUnit = 'POINTS' | 'PAISE';
export type CapPeriod = 'CALENDAR_MONTH' | 'STATEMENT_CYCLE';
export type DiscountType = 'FLAT' | 'PERCENT';

export interface CardInput {
  id: string;
  creditLimitPaise: Paise;
  openingOutstandingPaise: Paise;
  openingDate: IsoDate;
  /** Day of month the statement generates; needed only for STATEMENT_CYCLE caps. */
  billingDay?: number;
}

/** One card's leg of a Purchase (mirrors Transaction, dated via its Purchase). */
export interface TransactionChargeInput {
  cardId: string;
  amountPaise: Paise;
  purchaseDate: IsoDate;
}

export interface PaymentInput {
  cardId: string;
  amountPaise: Paise;
  date: IsoDate;
}

/** A refund is always attributed to the card of its original transaction. */
export interface RefundInput {
  cardId: string;
  amountPaise: Paise;
  date: IsoDate;
  /**
   * The underlying transaction's Purchase.date -- not the refund's own
   * date. calculateOutstanding gates on this, not on `date`, so a refund
   * never gives back credit for a charge that was itself never counted
   * (audit finding H1: a purchase dated before Card.openingDate is
   * excluded from outstanding, so a later refund against it must be too).
   */
  purchaseDate: IsoDate;
}

export interface RewardRuleInput {
  id: string;
  productId: string;
  kind: RuleKind;
  rewardType: RewardType;
  priority: number;
  merchantId: string | null;
  categoryId: string | null;
  channel: Channel | null;
  points: number;
  cashbackBps: number;
  perAmountPaise: number;
  capGroupId: string | null;
  afterCapPoints: number;
  /** CASHBACK-only: basis-point rate applied once the capGroup's remaining limit is hit. 0 means "earns nothing after the cap". Meaningless for POINTS rules -- see validateRewardRuleShape. */
  afterCapBps: number;
  validFrom: IsoDate;
  validTo: IsoDate | null;
}

export interface CapGroupInput {
  id: string;
  productId: string;
  limit: number;
  /** POINTS caps are compared against AccrualRecord.pointsEarned, PAISE caps against .cashbackPaise. */
  unit: CapUnit;
  period: CapPeriod;
}

/** The purchase-level facts a rule or offer is matched against. */
export interface PurchaseContext {
  merchantId: string | null;
  categoryId: string;
  channel: Channel;
  date: IsoDate;
}

/**
 * A frozen accrual record (mirrors RewardAccrual), used to compute cap
 * usage. pointsEarned/cashbackPaise are the original, never-rewritten
 * amounts earned at purchase time; reversedPointsEarned/reversedCashbackPaise
 * (always 0 unless a refund exists) are subtracted when computing net cap
 * usage -- see CLAUDE.md's refund-lifecycle design note. Both are an
 * ESTIMATE when nonzero, not a bank-confirmed figure.
 */
export interface AccrualRecord {
  cardId: string;
  ruleId: string | null;
  purchaseDate: IsoDate; // from the accrual's transaction's Purchase.date, never createdAt
  pointsEarned: number | null;
  cashbackPaise: number | null;
  reversedPointsEarned: number;
  reversedCashbackPaise: number;
}

export interface OfferInput {
  id: string;
  productId: string;
  merchantId: string;
  title: string;
  discountType: DiscountType;
  discountValue: number;
  maxDiscountPaise: number | null;
  minSpendPaise: Paise;
  usesPerMonth: number | null;
  requiredPastSpendPaise: Paise | null;
  requiredPastMonths: number | null;
  validFrom: IsoDate;
  validTo: IsoDate | null;
}

/** A past OfferRedemption, used to count this month's uses. */
export interface RedemptionRecord {
  offerId: string;
  purchaseDate: IsoDate;
  reversedAt: IsoDate | null;
}
