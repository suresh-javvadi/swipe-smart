import { Module } from '@nestjs/common';
import { CardPaymentsController } from './card-payments.controller';
import { CardPaymentsService } from './card-payments.service';

@Module({
  controllers: [CardPaymentsController],
  providers: [CardPaymentsService],
})
export class CardPaymentsModule {}
