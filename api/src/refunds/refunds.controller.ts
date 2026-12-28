import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { CreateRefundDto } from './dto/create-refund.dto';
import { RefundsService } from './refunds.service';

@Controller('refunds')
export class RefundsController {
  constructor(private readonly refunds: RefundsService) {}

  @Post()
  create(@Body() dto: CreateRefundDto) {
    return this.refunds.create(dto);
  }

  @Get()
  findAll(@Query('transactionId') transactionId?: string) {
    return this.refunds.findAll(transactionId);
  }
}
