import { Module } from '@nestjs/common';
import { TransactionsModule } from '../transactions/transactions.module';
import { CardsController } from './cards.controller';
import { CardsService } from './cards.service';

@Module({
  imports: [TransactionsModule],
  controllers: [CardsController],
  providers: [CardsService],
})
export class CardsModule {}
