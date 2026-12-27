import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import type { AuditContext } from '../audit/audit';
import type { AuthUser } from '../auth/ownership';
import { AllowDuringPasswordReset } from '../auth/password-reset.decorator';
import { Roles } from '../auth/roles.decorator';
import {
  ChangePasswordDto,
  ListTransactionsQueryDto,
  UpdateProfileDto,
  WalletLookupQueryDto,
} from './account.dto';
import {
  AccountService,
  type Profile,
  type TransactionPage,
  type WalletLookupView,
  type WalletView,
} from './account.service';

type AccountRequest = Request & { authUser?: AuthUser; requestId?: string };

// SRS 1.3: admins have no wallet.
const WALLET_OWNERS = [UserRole.CUSTOMER, UserRole.AGENT, UserRole.MERCHANT];

// JwtAuthGuard always sets authUser before an @Roles route runs.
const callerId = (request: AccountRequest) => BigInt(request.authUser!.id);

@ApiTags('Account')
@ApiBearerAuth()
@ApiResponse({ status: 401, description: 'Not authenticated.' })
@Controller()
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

  @Get('me')
  @Roles(UserRole.ADMIN, ...WALLET_OWNERS)
  // FR-ADM-03: the UI reads mustResetPw here during the forced reset.
  @AllowDuringPasswordReset()
  @ApiOperation({ summary: 'Your own profile (SRS 5.3)' })
  getProfile(@Req() request: AccountRequest): Promise<Profile> {
    return this.accountService.getProfile(callerId(request));
  }

  @Patch('me')
  @Roles(UserRole.ADMIN, ...WALLET_OWNERS)
  @ApiOperation({ summary: 'Update your own name and email (FR-AUTH-04)' })
  @ApiResponse({
    status: 409,
    description: 'EMAIL_TAKEN: the email belongs to another account.',
  })
  @ApiResponse({
    status: 422,
    description:
      'FIELD_IMMUTABLE (mobile, role, ...) or VALIDATION_FAILED (invalid or empty).',
  })
  updateProfile(
    @Body() body: UpdateProfileDto,
    @Req() request: AccountRequest,
  ): Promise<Profile> {
    return this.accountService.updateProfile(
      callerId(request),
      body,
      auditContext(request),
    );
  }

  @Post('me/password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Roles(UserRole.ADMIN, ...WALLET_OWNERS)
  @ApiOperation({ summary: 'Change your own password (FR-AUTH-05)' })
  @ApiResponse({ status: 204, description: 'Password changed.' })
  @ApiResponse({
    status: 400,
    description: 'CURRENT_PASSWORD_WRONG: the current password is not right.',
  })
  @ApiResponse({
    status: 422,
    description: 'VALIDATION_FAILED: the new password breaks the rules.',
  })
  changePassword(
    @Body() body: ChangePasswordDto,
    @Req() request: AccountRequest,
  ): Promise<void> {
    return this.accountService.changePassword(
      callerId(request),
      body,
      auditContext(request),
    );
  }

  @Get('wallet')
  @Roles(...WALLET_OWNERS)
  @ApiOperation({ summary: 'Your own balance (FR-WAL-02)' })
  @ApiResponse({ status: 404, description: 'The account has no wallet.' })
  getWallet(@Req() request: AccountRequest): Promise<WalletView> {
    return this.accountService.getWallet(callerId(request));
  }

  @Get('wallets/lookup')
  @Roles(UserRole.CUSTOMER, UserRole.AGENT)
  @ApiOperation({ summary: 'Preview an active customer wallet (FR-WAL-03)' })
  @ApiResponse({
    status: 422,
    description:
      'RECIPIENT_INACTIVE, INVALID_RECIPIENT or VALIDATION_FAILED.',
  })
  lookupWallet(
    @Query() query: WalletLookupQueryDto,
  ): Promise<WalletLookupView> {
    return this.accountService.lookupWallet(query.number);
  }

  @Get('transactions')
  @Roles(...WALLET_OWNERS)
  @ApiOperation({ summary: 'Your own transactions, newest first (FR-HIS-01)' })
  @ApiResponse({ status: 422, description: 'Invalid filter or page.' })
  listTransactions(
    @Query() query: ListTransactionsQueryDto,
    @Req() request: AccountRequest,
  ): Promise<TransactionPage> {
    return this.accountService.listTransactions(callerId(request), query);
  }
}

function auditContext(request: AccountRequest): AuditContext {
  return {
    actorId: BigInt(request.authUser!.id),
    ipAddress: request.ip ?? null,
    requestId: request.requestId ?? randomUUID(),
  };
}
