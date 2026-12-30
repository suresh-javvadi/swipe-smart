// Mirrors api/src/card-payments/dto/create-card-payment.dto.ts.
export interface CreateCardPaymentInput {
  cardId: string;
  amountPaise: number;
  date: string; // "YYYY-MM-DD"
}

// Mirrors api/src/card-payments/dto/update-card-payment.dto.ts -- cardId
// is not editable (moving a payment to a different card is a
// delete-and-recreate, not an edit).
export type UpdateCardPaymentInput = Omit<CreateCardPaymentInput, 'cardId'> & { confirmOverLimit?: boolean };

// Mirrors api/src/card-payments/card-payments.service.ts's toDetail().
export interface CardPayment {
  id: string;
  cardId: string;
  amountPaise: number;
  date: string;
}
