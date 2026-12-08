import { Controller, Get, Query, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { Request } from 'express';
import type { AuthUser } from '../auth/ownership';
import { AllowDuringPasswordReset } from '../auth/password-reset.decorator';
import { Roles } from '../auth/roles.decorator';
import { ListTransactionsQueryDto } from './account.dto';
import {
  AccountService,
  type Profile,
  type TransactionPage,
  type WalletView,
} from './account.service';

type AccountRequest = Request & { authUser?: AuthUser };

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

  @Get('wallet')
  @Roles(...WALLET_OWNERS)
  @ApiOperation({ summary: 'Your own balance (FR-WAL-02)' })
  @ApiResponse({ status: 404, description: 'The account has no wallet.' })
  getWallet(@Req() request: AccountRequest): Promise<WalletView> {
    return this.accountService.getWallet(callerId(request));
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
