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
import { SendMoneyDto } from './send-money.dto';
import { SendMoneyService, type SendMoneyResult } from './send-money.service';
import { IdempotencyService } from './idempotency.service';

type CustomerRequest = Request & { authUser?: AuthUser; requestId?: string };

@ApiTags('Transactions')
@ApiBearerAuth()
@ApiResponse({ status: 401, description: 'Not authenticated.' })
@Controller('transactions')
export class SendMoneyController {
  constructor(private readonly sendMoney: SendMoneyService) {}

  @Post('send')
  @Roles(UserRole.CUSTOMER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Send money to an active customer (FR-TXN-02)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'UUID' })
  @ApiResponse({ status: 201, description: 'Transfer completed.' })
  @ApiResponse({ status: 400, description: 'IDEMPOTENCY_KEY_REQUIRED.' })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_ROLE or ACCOUNT_NOT_ACTIVE.',
  })
  @ApiResponse({ status: 409, description: 'IDEMPOTENCY_IN_PROGRESS.' })
  @ApiResponse({
    status: 422,
    description:
      'INSUFFICIENT_BALANCE, INVALID_RECIPIENT, RECIPIENT_INACTIVE, SELF_TRANSFER, AMOUNT_INVALID, AMOUNT_BELOW_MIN, AMOUNT_ABOVE_MAX or IDEMPOTENCY_KEY_REUSED.',
  })
  send(
    @Body() body: SendMoneyDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() request: CustomerRequest,
  ): Promise<SendMoneyResult> {
    const key = IdempotencyService.requireKey(idempotencyKey);
    const senderId = BigInt(request.authUser!.id);
    return this.sendMoney.send(
      senderId,
      body,
      key,
      auditContextFrom(request, senderId),
    );
  }
}
