import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CardProductsService } from './card-products.service';
import {
  ChangeCapLimitDto,
  CreateCapDto,
  CreateCardProductDto,
  EndDto,
  SetExclusionsDto,
  SetPointValueDto,
  UpdateCardProductDto,
  UpsertOfferDto,
  UpsertRuleDto,
} from './dto/card-product.dto';

/** Every write returns the whole updated product, so a client never has to merge partial changes. */
@Controller('catalogue/products')
export class CardProductsController {
  constructor(private readonly products: CardProductsService) {}

  @Get()
  list(@Query('includeArchived') includeArchived?: string) {
    return this.products.list(includeArchived === 'true');
  }

  @Post()
  create(@Body() dto: CreateCardProductDto) {
    return this.products.create(dto);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.products.get(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateCardProductDto) {
    return this.products.update(id, dto);
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(@Param('id') id: string) {
    return this.products.setArchived(id, true);
  }

  @Post(':id/restore')
  @HttpCode(200)
  restore(@Param('id') id: string) {
    return this.products.setArchived(id, false);
  }

  @Post(':id/rules')
  addRule(@Param('id') id: string, @Body() dto: UpsertRuleDto) {
    return this.products.addRule(id, dto);
  }

  /** Changes a rule from a date on: the old version ends the day before, the new one starts. */
  @Post(':id/rules/:ruleId/replace')
  replaceRule(@Param('id') id: string, @Param('ruleId') ruleId: string, @Body() dto: UpsertRuleDto) {
    return this.products.replaceRule(id, ruleId, dto);
  }

  @Post(':id/rules/:ruleId/end')
  @HttpCode(200)
  endRule(@Param('id') id: string, @Param('ruleId') ruleId: string, @Body() dto: EndDto) {
    return this.products.endRule(id, ruleId, dto);
  }

  /** Only for a rule no purchase has used yet. */
  @Delete(':id/rules/:ruleId')
  removeRule(@Param('id') id: string, @Param('ruleId') ruleId: string) {
    return this.products.removeRule(id, ruleId);
  }

  @Put(':id/exclusions')
  setExclusions(@Param('id') id: string, @Body() dto: SetExclusionsDto) {
    return this.products.setExclusions(id, dto);
  }

  @Post(':id/caps')
  addCap(@Param('id') id: string, @Body() dto: CreateCapDto) {
    return this.products.addCap(id, dto);
  }

  @Post(':id/caps/:capId/limit')
  changeCapLimit(@Param('id') id: string, @Param('capId') capId: string, @Body() dto: ChangeCapLimitDto) {
    return this.products.changeCapLimit(id, capId, dto);
  }

  /** Only for a cap no rule refers to. */
  @Delete(':id/caps/:capId')
  removeCap(@Param('id') id: string, @Param('capId') capId: string) {
    return this.products.removeCap(id, capId);
  }

  @Post(':id/offers')
  addOffer(@Param('id') id: string, @Body() dto: UpsertOfferDto) {
    return this.products.addOffer(id, dto);
  }

  @Post(':id/offers/:offerId/replace')
  replaceOffer(@Param('id') id: string, @Param('offerId') offerId: string, @Body() dto: UpsertOfferDto) {
    return this.products.replaceOffer(id, offerId, dto);
  }

  @Post(':id/offers/:offerId/end')
  @HttpCode(200)
  endOffer(@Param('id') id: string, @Param('offerId') offerId: string, @Body() dto: EndDto) {
    return this.products.endOffer(id, offerId, dto);
  }

  /** Only for an offer that was never used. */
  @Delete(':id/offers/:offerId')
  removeOffer(@Param('id') id: string, @Param('offerId') offerId: string) {
    return this.products.removeOffer(id, offerId);
  }

  @Post(':id/point-values')
  setPointValue(@Param('id') id: string, @Body() dto: SetPointValueDto) {
    return this.products.setPointValue(id, dto);
  }
}
