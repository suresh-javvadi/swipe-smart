import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateMerchantDto {
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name!: string;

  @IsUUID()
  defaultCategoryId!: string;
}
