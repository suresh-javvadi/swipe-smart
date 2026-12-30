import { IsBoolean, IsInt, IsOptional, Matches, Min } from 'class-validator';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// cardId is deliberately not editable here -- moving a payment to a
// different card is a delete-and-recreate, not an edit, so there is no
// ambiguity about which card's outstanding a given payment reduces.
export class UpdateCardPaymentDto {
  @IsInt()
  @Min(1)
  amountPaise!: number;

  @Matches(ISO_DATE, { message: 'date must be in YYYY-MM-DD format' })
  date!: string;

  /** Needed only when the change leaves the card's limit overspent. */
  @IsOptional()
  @IsBoolean()
  confirmOverLimit?: boolean;
}
