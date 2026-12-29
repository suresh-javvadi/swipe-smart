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
  nextBillDate: string; // "YYYY-MM-DD"
  daysUntilBill: number;
  nextDueDate: string; // "YYYY-MM-DD"
  daysUntilDue: number;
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

// Mirrors api/src/cards/dto/update-card.dto.ts: productId is widened to
// allow an explicit null (unlink the card's product), distinct from
// omitting the field entirely (leave the current link unchanged).
export type UpdateCardInput = Partial<Omit<CreateCardInput, 'productId'>> & { productId?: string | null };

// Mirrors api/src/catalogue/catalogue.controller.ts's GET /card-products.
export interface CardProduct {
  id: string;
  bank: string;
  name: string;
  pointsUnitName: string | null;
}
