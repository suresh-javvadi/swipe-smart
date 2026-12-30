import { ArrayMaxSize, ArrayUnique, IsArray, IsEnum, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { MAX_PAISE } from '../../cards/dto/create-card.dto';
import { CapPeriod, CapUnit, CardNetwork, Channel, DiscountType, RewardType, RuleKind } from '../../generated/prisma/enums';

const IsIsoDate = (field: string) => Matches(/^\d{4}-\d{2}-\d{2}$/, { message: `${field} must be in YYYY-MM-DD format` });
/** Omitting the field leaves it unset; null is not accepted. */
const Omittable = () => ValidateIf((_, value) => value !== undefined);

export class UpdateCardProductDto {
  @Matches(/\S/, { message: 'bank must not be blank' })
  @MaxLength(60)
  bank!: string;

  @Matches(/\S/, { message: 'name must not be blank' })
  @MaxLength(60)
  name!: string;

  /** Suggested when a card of this product is added; never applied to existing cards. */
  @IsOptional()
  @IsEnum(CardNetwork)
  network?: CardNetwork | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;
}

/** A product with its basic earning set up in one step; everything after the reward type is optional. */
export class CreateCardProductDto extends UpdateCardProductDto {
  @IsEnum(RewardType)
  rewardType!: RewardType;

  @IsIsoDate('effectiveFrom')
  effectiveFrom!: string;

  /** Base rate for POINTS: `points` for every `perAmountPaise` spent. */
  @Omittable()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  points?: number;

  @Omittable()
  @IsInt()
  @Min(1)
  @Max(MAX_PAISE)
  perAmountPaise?: number;

  /** Base rate for CASHBACK, in basis points. */
  @Omittable()
  @IsInt()
  @Min(1)
  @Max(10_000)
  cashbackBps?: number;

  @Omittable()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  paisePerPoint?: number;

  @Omittable()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  excludedCategoryIds?: string[];
}

export class UpsertRuleDto {
  @IsEnum(RuleKind)
  kind!: RuleKind;

  /** Defaults to the product's reward type. */
  @Omittable()
  @IsEnum(RewardType)
  rewardType?: RewardType;

  /** Lower wins when several rates match. Defaults by how specific the rule is. */
  @Omittable()
  @IsInt()
  @Min(0)
  @Max(1000)
  priority?: number;

  @Omittable()
  @IsUUID()
  merchantId?: string;

  @Omittable()
  @IsUUID()
  categoryId?: string;

  @Omittable()
  @IsEnum(Channel)
  channel?: Channel;

  @Omittable()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  points?: number;

  @Omittable()
  @IsInt()
  @Min(1)
  @Max(MAX_PAISE)
  perAmountPaise?: number;

  @Omittable()
  @IsInt()
  @Min(0)
  @Max(10_000)
  cashbackBps?: number;

  @Omittable()
  @IsUUID()
  capGroupId?: string;

  @Omittable()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  afterCapPoints?: number;

  @Omittable()
  @IsInt()
  @Min(0)
  @Max(10_000)
  afterCapBps?: number;

  @IsIsoDate('effectiveFrom')
  effectiveFrom!: string;

  @Omittable()
  @IsIsoDate('validTo')
  validTo?: string;
}

/** Ends a rule or offer; `lastDay` is the last date it still applies. */
export class EndDto {
  @IsIsoDate('lastDay')
  lastDay!: string;
}

/** The complete list of categories that earn nothing from `effectiveFrom` on. */
export class SetExclusionsDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  categoryIds!: string[];

  @IsIsoDate('effectiveFrom')
  effectiveFrom!: string;
}

export class CreateCapDto {
  @Matches(/\S/, { message: 'name must not be blank' })
  @MaxLength(80)
  name!: string;

  @IsEnum(CapUnit)
  unit!: CapUnit;

  @IsInt()
  @Min(1)
  @Max(MAX_PAISE)
  limit!: number;

  @IsEnum(CapPeriod)
  period!: CapPeriod;
}

export class ChangeCapLimitDto {
  @IsInt()
  @Min(1)
  @Max(MAX_PAISE)
  limit!: number;

  @IsIsoDate('effectiveFrom')
  effectiveFrom!: string;
}

export class UpsertOfferDto {
  @IsUUID()
  merchantId!: string;

  @Matches(/\S/, { message: 'title must not be blank' })
  @MaxLength(120)
  title!: string;

  @IsEnum(DiscountType)
  discountType!: DiscountType;

  /** Paise for FLAT, whole percent for PERCENT. */
  @IsInt()
  @Min(1)
  @Max(MAX_PAISE)
  discountValue!: number;

  @Omittable()
  @IsInt()
  @Min(1)
  @Max(MAX_PAISE)
  maxDiscountPaise?: number;

  @Omittable()
  @IsInt()
  @Min(0)
  @Max(MAX_PAISE)
  minSpendPaise?: number;

  @Omittable()
  @IsInt()
  @Min(1)
  @Max(1000)
  usesPerMonth?: number;

  @Omittable()
  @IsInt()
  @Min(1)
  @Max(MAX_PAISE)
  requiredPastSpendPaise?: number;

  @Omittable()
  @IsInt()
  @Min(1)
  @Max(24)
  requiredPastMonths?: number;

  @IsIsoDate('effectiveFrom')
  effectiveFrom!: string;

  @Omittable()
  @IsIsoDate('validTo')
  validTo?: string;
}

export class SetPointValueDto {
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  paisePerPoint!: number;

  @IsIsoDate('effectiveFrom')
  effectiveFrom!: string;
}
