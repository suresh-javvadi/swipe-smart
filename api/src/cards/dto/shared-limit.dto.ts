import { IsInt, IsOptional, IsString, Max, Min, MinLength, ValidateIf } from 'class-validator';
import { MAX_PAISE } from './create-card.dto';

export class LinkSharedLimitDto {
  @IsString()
  @MinLength(1)
  withCardId!: string;
}

export class ChangeSharedLimitDto {
  @IsInt()
  @Min(1)
  @Max(MAX_PAISE)
  limitPaise!: number;
}

export class UnlinkSharedLimitDto {
  /** The card's new own limit. Never defaulted from the shared one: that would invent credit. */
  @IsInt()
  @Min(1)
  @Max(MAX_PAISE)
  creditLimitPaise!: number;

  /** Must repeat creditLimitPaise: the user's explicit confirmation of that figure. */
  @IsInt()
  confirmCreditLimitPaise!: number;

  /** What the bank leaves on the shared limit. Omitted keeps it as it is. */
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(MAX_PAISE)
  remainingSharedLimitPaise?: number;

  /**
   * Needed only when both limits together exceed the shared limit before
   * the split, and must then be exactly that increase: a figure confirmed
   * against an outdated screen is refused.
   */
  @IsOptional()
  @IsInt()
  confirmIncreasePaise?: number;
}
