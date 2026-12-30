import { Module } from '@nestjs/common';
import { TransactionsModule } from '../transactions/transactions.module';
import { CardPaymentsController } from './card-payments.controller';
import { CardPaymentsService } from './card-payments.service';

@Module({
  imports: [TransactionsModule],
  controllers: [CardPaymentsController],
  providers: [CardPaymentsService],
})
export class CardPaymentsModule {}
