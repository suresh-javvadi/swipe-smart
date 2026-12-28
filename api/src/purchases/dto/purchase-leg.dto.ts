import { IsInt, IsString, Min, MinLength } from 'class-validator';

export class PurchaseLegDto {
  @IsString()
  @MinLength(1)
  cardId!: string;

  @IsInt()
  @Min(1)
  amountPaise!: number;
}
