import { Module } from '@nestjs/common';
import { TransactionsModule } from '../transactions/transactions.module';
import { RefundsController } from './refunds.controller';
import { RefundsService } from './refunds.service';

@Module({
  imports: [TransactionsModule],
  controllers: [RefundsController],
  providers: [RefundsService],
})
export class RefundsModule {}
