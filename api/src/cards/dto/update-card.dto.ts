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

  @IsOptional()
  @IsString()
  productId?: string;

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
