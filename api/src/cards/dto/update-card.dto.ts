import { IsInt, IsOptional, IsString, Matches, Max, Min, MinLength } from 'class-validator';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Every field optional (a PATCH may change just one thing). Not derived
// from CreateCardDto via @nestjs/mapped-types to avoid adding a new
// dependency for one DTO -- the duplication here is small and static.
export class UpdateCardDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  bank?: string;

  // Undefined (omitted) means "leave unchanged"; null means "unlink the
  // product" -- @IsOptional() treats both null and undefined as "skip
  // further validators", so an explicit null reaches the service below
  // without ever failing @IsString(). CardsService only calls
  // assertProductExists() when this is a truthy string, so null never
  // triggers the "product not found" check it doesn't need.
  @IsOptional()
  @IsString()
  productId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  creditLimitPaise?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  openingOutstandingPaise?: number;

  @IsOptional()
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
