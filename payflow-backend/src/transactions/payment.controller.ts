import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { Request } from 'express';
import { auditContextFrom } from '../audit/audit';
import type { AuthUser } from '../auth/ownership';
import { Roles } from '../auth/roles.decorator';
import { IdempotencyService } from './idempotency.service';
import { PaymentDto } from './payment.dto';
import { PaymentService, type PaymentResult } from './payment.service';

type CustomerRequest = Request & { authUser?: AuthUser; requestId?: string };

@ApiTags('Transactions')
@ApiBearerAuth()
@ApiResponse({ status: 401, description: 'Not authenticated.' })
@Controller('transactions')
export class PaymentController {
  constructor(private readonly payments: PaymentService) {}

  @Post('payment')
  @Roles(UserRole.CUSTOMER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Merchant Payment (FR-TXN-03)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'UUID' })
  @ApiResponse({ status: 201, description: 'Payment completed.' })
  @ApiResponse({ status: 400, description: 'IDEMPOTENCY_KEY_REQUIRED.' })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_ROLE (customers only) or ACCOUNT_NOT_ACTIVE.',
  })
  @ApiResponse({ status: 409, description: 'IDEMPOTENCY_IN_PROGRESS.' })
  @ApiResponse({
    status: 422,
    description:
      'INSUFFICIENT_BALANCE, INVALID_RECIPIENT, RECIPIENT_INACTIVE, AMOUNT_INVALID, AMOUNT_BELOW_MIN, AMOUNT_ABOVE_MAX, IDEMPOTENCY_KEY_REUSED or VALIDATION_FAILED.',
  })
  pay(
    @Body() body: PaymentDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() request: CustomerRequest,
  ): Promise<PaymentResult> {
    const key = IdempotencyService.requireKey(idempotencyKey);
    // JwtAuthGuard always sets authUser before an @Roles route runs.
    const customerId = BigInt(request.authUser!.id);
    return this.payments.pay(
      customerId,
      body,
      key,
      auditContextFrom(request, customerId),
    );
  }
}
