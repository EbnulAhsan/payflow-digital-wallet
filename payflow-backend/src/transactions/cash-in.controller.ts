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
import { CashInDto } from './cash-in.dto';
import { CashInService, type CashInResult } from './cash-in.service';
import { IdempotencyService } from './idempotency.service';

type AgentRequest = Request & { authUser?: AuthUser; requestId?: string };

@ApiTags('Transactions')
@ApiBearerAuth()
@ApiResponse({ status: 401, description: 'Not authenticated.' })
@Controller('transactions')
export class CashInController {
  constructor(private readonly cashIns: CashInService) {}

  @Post('cash-in')
  @Roles(UserRole.AGENT)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Agent Deposit (FR-TXN-01)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'UUID' })
  @ApiResponse({ status: 201, description: 'Cash-in completed.' })
  @ApiResponse({ status: 400, description: 'IDEMPOTENCY_KEY_REQUIRED.' })
  @ApiResponse({
    status: 403,
    description: 'FORBIDDEN_ROLE (agents only) or ACCOUNT_NOT_ACTIVE.',
  })
  @ApiResponse({ status: 409, description: 'IDEMPOTENCY_IN_PROGRESS.' })
  @ApiResponse({
    status: 422,
    description:
      'INSUFFICIENT_BALANCE, INVALID_RECIPIENT, AMOUNT_INVALID, AMOUNT_BELOW_MIN, AMOUNT_ABOVE_MAX, IDEMPOTENCY_KEY_REUSED or VALIDATION_FAILED.',
  })
  cashIn(
    @Body() body: CashInDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() request: AgentRequest,
  ): Promise<CashInResult> {
    const key = IdempotencyService.requireKey(idempotencyKey);
    // JwtAuthGuard always sets authUser before an @Roles route runs.
    const agentId = BigInt(request.authUser!.id);
    return this.cashIns.cashIn(
      agentId,
      body,
      key,
      auditContextFrom(request, agentId),
    );
  }
}
