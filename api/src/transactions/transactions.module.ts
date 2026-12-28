import { Module } from '@nestjs/common';
import { TransactionsService } from './transactions.service';

// No controller: per CLAUDE.md, a Transaction (one card's leg of a
// Purchase) is never created, edited or deleted in isolation, only as
// part of its Purchase. This module exists purely so CardsModule and
// PurchasesModule can share the same activity/evaluation queries.
@Module({
  providers: [TransactionsService],
  exports: [TransactionsService],
})
export class TransactionsModule {}
