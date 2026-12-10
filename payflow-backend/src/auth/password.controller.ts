import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { AuthService, type LoginResponse } from './auth.service';
import { ChangePasswordDto } from './change-password.dto';
import type { AuthUser } from './ownership';
import { AllowDuringPasswordReset } from './password-reset.decorator';
import { setRefreshCookie } from './refresh-cookie';
import { Roles } from './roles.decorator';

type PasswordRequest = Request & { authUser?: AuthUser; requestId?: string };

@ApiTags('Account')
@ApiBearerAuth()
@Controller('me')
export class PasswordController {
  constructor(private readonly authService: AuthService) {}

  @Post('password')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.ADMIN, UserRole.AGENT, UserRole.CUSTOMER, UserRole.MERCHANT)
  // FR-ADM-03: the one action open while a new password is required.
  @AllowDuringPasswordReset()
  @ApiOperation({
    summary: 'Change your password (FR-AUTH-05); clears the first-login reset',
  })
  @ApiBody({ type: ChangePasswordDto })
  @ApiResponse({
    status: 200,
    description:
      'Password changed; a new access token is returned and a new refresh cookie set. Every other session is signed out.',
  })
  @ApiResponse({ status: 400, description: 'CURRENT_PASSWORD_WRONG.' })
  @ApiResponse({
    status: 422,
    description:
      'The new password breaks NFR-SEC-01 or equals the current one.',
  })
  async changePassword(
    @Body() body: ChangePasswordDto,
    @Req() request: PasswordRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    // JwtAuthGuard always sets authUser before an @Roles route runs.
    const userId = BigInt(request.authUser!.id);
    const result = await this.authService.changePassword(userId, body, {
      actorId: userId,
      ipAddress: request.ip ?? null,
      requestId: request.requestId ?? randomUUID(),
    });
    setRefreshCookie(response, result.refreshToken, result.refreshExpiresAt);
    return result.response;
  }
}
