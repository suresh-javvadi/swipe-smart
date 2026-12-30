import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CardsService } from './cards.service';
import { AdjustOpeningBalanceDto } from './dto/adjust-opening-balance.dto';
import { CreateCardDto } from './dto/create-card.dto';
import { ChangeSharedLimitDto, LinkSharedLimitDto, UnlinkSharedLimitDto } from './dto/shared-limit.dto';
import { UpdateCardDto } from './dto/update-card.dto';

// NestJS concept: @Controller('cards') prefixes every route here with
// /cards (and, via main.ts's global prefix, /api). There's no auth guard
// yet (Phase 1's "Login (last)" isn't built) -- CardsService resolves
// "the current user" itself via CurrentUserService.
@Controller('cards')
export class CardsController {
  constructor(private readonly cardsService: CardsService) {}

  @Post()
  create(@Body() dto: CreateCardDto) {
    return this.cardsService.create(dto);
  }

  @Get()
  findAll(@Query('includeArchived') includeArchived?: string) {
    return this.cardsService.findAll(includeArchived === 'true');
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateCardDto) {
    return this.cardsService.update(id, dto);
  }

  @Post(':id/shared-limit/link')
  linkSharedLimit(@Param('id') id: string, @Body() dto: LinkSharedLimitDto) {
    return this.cardsService.linkSharedLimit(id, dto);
  }

  @Post(':id/shared-limit/unlink')
  unlinkSharedLimit(@Param('id') id: string, @Body() dto: UnlinkSharedLimitDto) {
    return this.cardsService.unlinkSharedLimit(id, dto);
  }

  @Patch(':id/shared-limit')
  changeSharedLimit(@Param('id') id: string, @Body() dto: ChangeSharedLimitDto) {
    return this.cardsService.changeSharedLimit(id, dto);
  }

  @Post(':id/opening-balance-adjustments')
  adjustOpeningBalance(@Param('id') id: string, @Body() dto: AdjustOpeningBalanceDto) {
    return this.cardsService.adjustOpeningBalance(id, dto);
  }

  @Get(':id/opening-balance-adjustments')
  listOpeningBalanceAdjustments(@Param('id') id: string) {
    return this.cardsService.listOpeningBalanceAdjustments(id);
  }

  @Get(':id/usage')
  getUsage(@Param('id') id: string) {
    return this.cardsService.getUsage(id);
  }

  @Post(':id/archive')
  archive(@Param('id') id: string) {
    return this.cardsService.archive(id);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string) {
    return this.cardsService.remove(id);
  }
}
