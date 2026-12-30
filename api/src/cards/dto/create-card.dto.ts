import { IsEnum, IsInt, IsOptional, IsString, Matches, Max, Min, MinLength, ValidateIf } from 'class-validator';
import { CardNetwork } from '../../generated/prisma/enums';

// "YYYY-MM-DD" only -- this is the exact format @swipe-smart/rules-engine
// requires (see dates.ts). A Date object or any other format is rejected
// here with a clear 400, before it ever reaches a Prisma write or the
// rules engine.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Largest amount the database's integer columns hold. */
export const MAX_PAISE = 2_147_483_647;

export class CreateCardDto {
  @IsString()
  @MinLength(1)
  name!: string;

  @Matches(/\S/, { message: 'bank must not be blank' })
  bank!: string;

  /** The physical card's own network; null when not known. Never taken from the linked product. */
  @IsOptional()
  @IsEnum(CardNetwork)
  network?: CardNetwork | null;

  /** CardProduct.id, if this card is linked to a known catalogue entry. */
  @IsOptional()
  @IsString()
  productId?: string;

  /** Required for a card with its own limit; must be omitted when sharedLimitWithCardId is set. */
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(MAX_PAISE)
  creditLimitPaise?: number;

  /** Another of the user's cards, from the same bank, whose limit this card uses too. */
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  sharedLimitWithCardId?: string;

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
