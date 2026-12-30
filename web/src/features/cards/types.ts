import type { CardNetwork } from '../../components/cardNetwork';

// Mirrors api/src/cards/cards.service.ts's CardWithFinancials response.
export interface Card {
  id: string;
  userId: string;
  productId: string | null;
  name: string;
  bank: string;
  /** Canonical bank id: cards can share a limit only when these match. */
  bankKey: string;
  network: CardNetwork | null;
  creditLimitPaise: number;
  openingOutstandingPaise: number;
  openingDate: string; // "YYYY-MM-DD"
  /** True once the opening balance and date can only be changed by recording a correction. */
  openingBalanceLocked: boolean;
  billingDay: number;
  dueDay: number;
  archivedAt: string | null;
  outstandingPaise: number;
  availableCreditPaise: number;
  utilisationPercent: number;
  isOverWarning: boolean;
  /** Set when the card uses a shared limit (otherCards is empty once the others have left); available credit and utilisation then cover all of them. */
  sharedLimit: { otherCards: { id: string; name: string; bank: string }[]; totalOutstandingPaise: number } | null;
  nextBillDate: string; // "YYYY-MM-DD"
  daysUntilBill: number;
  nextDueDate: string; // "YYYY-MM-DD"
  daysUntilDue: number;
}

// Mirrors api/src/cards/dto/create-card.dto.ts.
export interface CreateCardInput {
  name: string;
  bank: string;
  network?: CardNetwork | null;
  productId?: string;
  /** Omitted when sharedLimitWithCardId is set: the card then uses that card's limit. */
  creditLimitPaise?: number;
  sharedLimitWithCardId?: string;
  openingOutstandingPaise?: number;
  openingDate: string;
  billingDay: number;
  dueDay: number;
}

// Mirrors api/src/cards/dto/update-card.dto.ts: productId is widened to
// allow an explicit null (unlink the card's product), distinct from
// omitting the field entirely (leave the current link unchanged).
// Sharing a limit has its own operations (see cardsApi), never this one.
export type UpdateCardInput = Partial<Omit<CreateCardInput, 'productId' | 'sharedLimitWithCardId'>> & {
  productId?: string | null;
};

// Mirrors api/src/cards/dto/shared-limit.dto.ts's UnlinkSharedLimitDto.
export interface UnlinkSharedLimitInput {
  creditLimitPaise: number;
  confirmCreditLimitPaise: number;
  remainingSharedLimitPaise?: number;
  confirmIncreasePaise?: number;
}

// Mirrors api/src/cards/dto/adjust-opening-balance.dto.ts.
export interface AdjustOpeningBalanceInput {
  openingOutstandingPaise: number;
  openingDate: string;
  reason: string;
  confirmOverLimit?: boolean;
}

export interface OpeningBalanceAdjustment {
  id: string;
  previousOutstandingPaise: number;
  newOutstandingPaise: number;
  previousOpeningDate: string;
  newOpeningDate: string;
  reason: string;
  createdAt: string;
}

// Mirrors api/src/catalogue/catalogue.controller.ts's GET /card-products.
export interface CardProduct {
  id: string;
  bank: string;
  name: string;
  pointsUnitName: string | null;
  /** Only a suggestion for a new card of this product. */
  network: CardNetwork | null;
  archivedAt: string | null;
}
