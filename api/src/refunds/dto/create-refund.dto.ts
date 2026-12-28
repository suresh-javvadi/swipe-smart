import { IsInt, IsString, Matches, Min, MinLength } from 'class-validator';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class CreateRefundDto {
  /** The specific card's leg being refunded -- a Refund always links to one Transaction, never the whole Purchase. */
  @IsString()
  @MinLength(1)
  transactionId!: string;

  @IsInt()
  @Min(1)
  amountPaise!: number;

  @Matches(ISO_DATE, { message: 'date must be in YYYY-MM-DD format' })
  date!: string;
}
