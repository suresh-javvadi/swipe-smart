import { IsInt, IsString, Matches, Min, MinLength } from 'class-validator';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class CreateCardPaymentDto {
  @IsString()
  @MinLength(1)
  cardId!: string;

  @IsInt()
  @Min(1)
  amountPaise!: number;

  @Matches(ISO_DATE, { message: 'date must be in YYYY-MM-DD format' })
  date!: string;
}
