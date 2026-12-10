import { Module } from '@nestjs/common';
import { AllocationController } from './allocation.controller';
import { AllocationService } from './allocation.service';
import { IdempotencyService } from './idempotency.service';

// SRS 2.3: the transaction engine is the only module that writes balances.
@Module({
  controllers: [AllocationController],
  providers: [AllocationService, IdempotencyService],
})
export class TransactionsModule {}
