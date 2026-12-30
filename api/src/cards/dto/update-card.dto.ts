import { IsEnum, IsInt, IsOptional, IsString, Matches, Max, Min, MinLength, ValidateIf } from 'class-validator';
import { CardNetwork } from '../../generated/prisma/enums';
import { MAX_PAISE } from './create-card.dto';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Every field optional (a PATCH may change just one thing). Not derived
// from CreateCardDto via @nestjs/mapped-types to avoid adding a new
// dependency for one DTO -- the duplication here is small and static.
export class UpdateCardDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ValidateIf((_, value) => value !== undefined)
  @Matches(/\S/, { message: 'bank must not be blank' })
  bank?: string;

  /** Omitted leaves it unchanged, whatever else changes; null means not known. */
  @IsOptional()
  @IsEnum(CardNetwork)
  network?: CardNetwork | null;

  // Undefined (omitted) means "leave unchanged"; null means "unlink the
  // product" -- @IsOptional() treats both null and undefined as "skip
  // further validators", so an explicit null reaches the service below
  // without ever failing @IsString(). CardsService only calls
  // assertProductExists() when this is a truthy string, so null never
  // triggers the "product not found" check it doesn't need.
  @IsOptional()
  @IsString()
  productId?: string | null;

  /** The card's own limit. Rejected for a card on a shared limit -- see shared-limit.dto.ts. */
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(MAX_PAISE)
  creditLimitPaise?: number;

  // The opening balance and date can be edited here only until the card has
  // activity, shares a limit or is archived -- see AdjustOpeningBalanceDto.
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(MAX_PAISE)
  openingOutstandingPaise?: number;

  @ValidateIf((_, value) => value !== undefined)
  @Matches(ISO_DATE, { message: 'openingDate must be in YYYY-MM-DD format' })
  openingDate?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  billingDay?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  dueDay?: number;
}
