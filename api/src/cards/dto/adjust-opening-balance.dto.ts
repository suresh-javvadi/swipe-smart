import { IsBoolean, IsInt, IsOptional, Matches, Max, MaxLength, Min } from 'class-validator';
import { MAX_PAISE } from './create-card.dto';

export class AdjustOpeningBalanceDto {
  @IsInt()
  @Min(0)
  @Max(MAX_PAISE)
  openingOutstandingPaise!: number;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'openingDate must be in YYYY-MM-DD format' })
  openingDate!: string;

  @Matches(/\S/, { message: 'reason must not be blank' })
  @MaxLength(500)
  reason!: string;

  /** Needed only when the correction leaves the card's limit overspent. */
  @IsOptional()
  @IsBoolean()
  confirmOverLimit?: boolean;
}
