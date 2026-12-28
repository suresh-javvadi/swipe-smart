// Mirrors api/src/cards/cards.service.ts's CardWithFinancials response.
export interface Card {
  id: string;
  userId: string;
  productId: string | null;
  name: string;
  bank: string;
  creditLimitPaise: number;
  openingOutstandingPaise: number;
  openingDate: string; // "YYYY-MM-DD"
  billingDay: number;
  dueDay: number;
  archivedAt: string | null;
  outstandingPaise: number;
  availableCreditPaise: number;
  utilisationPercent: number;
  isOverWarning: boolean;
}

// Mirrors api/src/cards/dto/create-card.dto.ts.
export interface CreateCardInput {
  name: string;
  bank: string;
  productId?: string;
  creditLimitPaise: number;
  openingOutstandingPaise?: number;
  openingDate: string;
  billingDay: number;
  dueDay: number;
}

export type UpdateCardInput = Partial<CreateCardInput>;
