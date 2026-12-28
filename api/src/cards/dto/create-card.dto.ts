import { IsInt, IsOptional, IsString, Matches, Max, Min, MinLength } from 'class-validator';

// "YYYY-MM-DD" only -- this is the exact format @swipe-smart/rules-engine
// requires (see dates.ts). A Date object or any other format is rejected
// here with a clear 400, before it ever reaches a Prisma write or the
// rules engine.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class CreateCardDto {
  @IsString()
  @MinLength(1)
  name!: string;

  @IsString()
  @MinLength(1)
  bank!: string;

  /** CardProduct.id, if this card is linked to a known catalogue entry. */
  @IsOptional()
  @IsString()
  productId?: string;

  @IsInt()
  @Min(1)
  creditLimitPaise!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  openingOutstandingPaise?: number;

  @Matches(ISO_DATE, { message: 'openingDate must be in YYYY-MM-DD format' })
  openingDate!: string;

  @IsInt()
  @Min(1)
  @Max(31)
  billingDay!: number;

  @IsInt()
  @Min(1)
  @Max(31)
  dueDay!: number;
}
