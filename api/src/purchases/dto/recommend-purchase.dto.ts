import { IsIn, IsInt, IsOptional, IsString, Matches, Min, MinLength } from 'class-validator';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class RecommendPurchaseDto {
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
  amountPaise!: number;

  /** The purchase being edited, so its own charge, rewards and offer use don't count against it. */
  @IsOptional()
  @IsString()
  excludePurchaseId?: string;
}
