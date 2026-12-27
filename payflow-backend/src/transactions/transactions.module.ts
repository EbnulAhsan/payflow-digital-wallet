import { Module } from '@nestjs/common';
import { AllocationController } from './allocation.controller';
import { AllocationService } from './allocation.service';
import { CashInController } from './cash-in.controller';
import { CashInService } from './cash-in.service';
import { IdempotencyService } from './idempotency.service';
import { PaymentController } from './payment.controller';
import { PaymentService } from './payment.service';
import { SendMoneyController } from './send-money.controller';
import { SendMoneyService } from './send-money.service';

// SRS 2.3: the transaction engine is the only module that writes balances.
@Module({
  controllers: [
    AllocationController,
    CashInController,
    SendMoneyController,
    PaymentController,
  ],
  providers: [
    AllocationService,
    CashInService,
    SendMoneyService,
    PaymentService,
    IdempotencyService,
  ],
})
export class TransactionsModule {}
