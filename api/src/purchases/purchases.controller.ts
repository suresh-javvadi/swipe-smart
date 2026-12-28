import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { RecommendPurchaseDto } from './dto/recommend-purchase.dto';
import { UpsertPurchaseDto } from './dto/upsert-purchase.dto';
import { PurchasesService } from './purchases.service';

@Controller('purchases')
export class PurchasesController {
  constructor(private readonly purchasesService: PurchasesService) {}

  // Read-only: never creates a Purchase or Transaction. Placed before
  // the create route in this file purely for readability; Nest matches
  // '/purchases/recommend' before '/purchases/:id' regardless of
  // declaration order since the literal segment is more specific.
  @Post('recommend')
  recommend(@Body() dto: RecommendPurchaseDto) {
    return this.purchasesService.recommend(dto);
  }

  @Post()
  create(@Body() dto: UpsertPurchaseDto) {
    return this.purchasesService.create(dto);
  }

  @Get()
  findAll() {
    return this.purchasesService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.purchasesService.findOne(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpsertPurchaseDto) {
    return this.purchasesService.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string) {
    return this.purchasesService.remove(id);
  }
}
