import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, Matches, Min, MinLength, ValidateNested } from 'class-validator';
import { PurchaseLegDto } from './purchase-leg.dto';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Used for both create (POST) and edit (PATCH): per CLAUDE.md, a
// Purchase's legs are a complete replacement set, never patched one at a
// time, so edit takes the same full shape as create rather than a
// partial DTO.
export class UpsertPurchaseDto {
  @IsOptional()
  @IsString()
  merchantId?: string;

  @IsString()
  @MinLength(1)
  categoryId!: string;

  @IsIn(['ONLINE', 'OFFLINE'])
  channel!: 'ONLINE' | 'OFFLINE';

  @Matches(ISO_DATE, { message: 'date must be in YYYY-MM-DD format' })
  date!: string;

  @IsInt()
  @Min(1)
  totalAmountPaise!: number;

  @IsOptional()
  @IsString()
  note?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PurchaseLegDto)
  legs!: PurchaseLegDto[];

  /** Offer to redeem against this purchase, if any. Re-validated server-side regardless of what the client claims. */
  @IsOptional()
  @IsString()
  offerId?: string;

  /** Price before the offer's discount; required with offerId. totalAmountPaise is then what was actually paid. */
  @IsOptional()
  @IsInt()
  @Min(1)
  orderValuePaise?: number;
}
