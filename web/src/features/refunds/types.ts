// Mirrors api/src/refunds/dto/create-refund.dto.ts.
export interface CreateRefundInput {
  transactionId: string;
  amountPaise: number;
  date: string; // "YYYY-MM-DD"
}

// Mirrors api/src/refunds/refunds.service.ts's findAll() row.
export interface Refund {
  id: string;
  transactionId: string;
  amountPaise: number;
  date: string;
}

// Mirrors api/src/refunds/refunds.service.ts's create() response. The
// reward figures are always an estimate, never a bank-confirmed amount --
// see CLAUDE.md's refund-lifecycle design note.
export interface RefundResult {
  id: string;
  transactionId: string;
  amountPaise: number;
  date: string;
  legAmountPaise: number;
  totalRefundedPaise: number;
  fullyRefunded: boolean;
  reward: {
    originalPointsEarned: number | null;
    originalCashbackPaise: number | null;
    estimatedReversedPointsEarned: number;
    estimatedReversedCashbackPaise: number;
    note: string;
  } | null;
  offerRedemptionReversed: boolean;
}
