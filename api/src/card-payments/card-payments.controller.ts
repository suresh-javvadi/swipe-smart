import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CardPaymentsService } from './card-payments.service';
import { CreateCardPaymentDto } from './dto/create-card-payment.dto';
import { UpdateCardPaymentDto } from './dto/update-card-payment.dto';

@Controller('card-payments')
export class CardPaymentsController {
  constructor(private readonly payments: CardPaymentsService) {}

  @Post()
  create(@Body() dto: CreateCardPaymentDto) {
    return this.payments.create(dto);
  }

  @Get()
  findAll(@Query('cardId') cardId?: string) {
    return this.payments.findAll(cardId);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateCardPaymentDto) {
    return this.payments.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string, @Query('confirmOverLimit') confirmOverLimit?: string) {
    return this.payments.remove(id, confirmOverLimit === 'true');
  }
}
