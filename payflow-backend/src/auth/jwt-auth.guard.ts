import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { UserRole, UserStatus } from '@prisma/client';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { ALLOW_DURING_PASSWORD_RESET_KEY } from './password-reset.decorator';
import { requiresPasswordReset } from './password-reset.policy';
import { IS_PUBLIC_KEY } from './public.decorator';

interface AccessTokenClaims {
  sub?: unknown;
}

interface AuthenticatedRequest extends Request {
  authUser?: {
    id: string;
    role: UserRole;
  };
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const authorizationParts =
      typeof authorization === 'string'
        ? authorization.trim().split(/\s+/)
        : [];
    const token =
      authorizationParts.length === 2 && authorizationParts[0] === 'Bearer'
        ? authorizationParts[1]
        : undefined;

    if (!token) {
      throw this.unauthorized();
    }

    let claims: AccessTokenClaims;
    try {
      claims = await this.jwtService.verifyAsync<AccessTokenClaims>(token);
    } catch {
      throw this.unauthorized();
    }

    if (typeof claims.sub !== 'string' || !/^[1-9]\d*$/.test(claims.sub)) {
      throw this.unauthorized();
    }

    const user = await this.prisma.user.findUnique({
      where: { id: BigInt(claims.sub) },
      select: { id: true, role: true, status: true, mustResetPw: true },
    });

    if (!user || user.status !== UserStatus.ACTIVE) {
      throw this.unauthorized(
        user ? 'ACCOUNT_NOT_ACTIVE' : 'UNAUTHENTICATED',
        user ? 'Account not active' : 'Unauthenticated',
      );
    }

    // FR-ADM-03: until an admin-created agent sets a new password, only the
    // routes that flow needs are open. The database, not the token claim,
    // decides, so a token issued before the reset is not locked out after.
    if (
      requiresPasswordReset(user) &&
      !this.reflector.getAllAndOverride<boolean>(
        ALLOW_DURING_PASSWORD_RESET_KEY,
        [context.getHandler(), context.getClass()],
      )
    ) {
      throw new ForbiddenException({
        code: 'PASSWORD_RESET_REQUIRED',
        title: 'Password reset required',
        detail: 'You must set a new password before accessing your account.',
      });
    }

    request.authUser = { id: user.id.toString(), role: user.role };
    return true;
  }

  private unauthorized(
    code = 'UNAUTHENTICATED',
    detail = 'Unauthenticated',
  ): UnauthorizedException {
    return new UnauthorizedException({ code, title: detail, detail });
  }
}
