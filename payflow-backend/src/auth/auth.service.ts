import { HttpException, Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, UserRole, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { type AuditContext, writeAudit } from '../audit/audit';
import { PrismaService } from '../prisma/prisma.service';
import type { ChangePasswordDto } from './change-password.dto';
import { LoginDto } from './login.dto';
import { ARGON2_OPTIONS, hashPassword } from './password';
import { requiresPasswordReset } from './password-reset.policy';
import { RegisterDto } from './register.dto';

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_FAILURE_LIMIT = 5;
// Marks a refresh refused because the account is PENDING or INACTIVE.
const ACCOUNT_NOT_ACTIVE = Symbol('ACCOUNT_NOT_ACTIVE');

export interface LoginResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: {
    id: string;
    fullName: string;
    mobile: string;
    email: string;
    role: UserRole;
    // FR-ADM-03: true only for an admin-created agent who has not yet set
    // their own password; always false for other roles.
    mustResetPw: boolean;
  };
}

export interface LoginResult {
  response: LoginResponse;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface RegisterResponse {
  id: string;
  fullName: string;
  mobile: string;
  email: string;
  role: UserRole;
  status: UserStatus;
}

interface LoginAttemptState {
  lockedUntil: Date | null;
}

/** Where a request came from, for its audit rows (BR-16). */
export type RequestOrigin = Omit<AuditContext, 'actorId'>;

const unknownOrigin = (): RequestOrigin => ({
  ipAddress: null,
  requestId: randomUUID(),
});

@Injectable()
export class AuthService implements OnModuleInit {
  private dummyPasswordHash: string | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.dummyPasswordHash = await argon2.hash(
      randomBytes(32).toString('hex'),
      ARGON2_OPTIONS,
    );
  }

  async register(
    registration: RegisterDto,
    origin: RequestOrigin = unknownOrigin(),
  ): Promise<RegisterResponse> {
    const mobile = registration.mobile.trim();
    const email = registration.email.trim().toLowerCase();

    if (await this.prisma.user.findUnique({ where: { mobile } })) {
      throw this.problem(
        409,
        'MOBILE_TAKEN',
        'Mobile number is already in use',
      );
    }

    if (await this.prisma.user.findUnique({ where: { email } })) {
      throw this.problem(409, 'EMAIL_TAKEN', 'Email address is already in use');
    }

    const passwordHash = await hashPassword(registration.password);

    try {
      const user = await this.prisma.$transaction(async (transaction) => {
        const created = await transaction.user.create({
          data: {
            fullName: registration.fullName.trim(),
            mobile,
            email,
            passwordHash,
            role: registration.role,
            status: UserStatus.PENDING,
          },
        });
        // BR-16: the new account is its own actor. The password is never
        // written to the audit log.
        await writeAudit(
          transaction,
          { ...origin, actorId: created.id },
          {
            action: 'ACCOUNT_REGISTERED',
            entityType: 'USER',
            entityId: created.id,
            after: {
              fullName: created.fullName,
              mobile: created.mobile,
              email: created.email,
              role: created.role,
              status: created.status,
            },
          },
        );
        return created;
      });

      return {
        id: user.id.toString(),
        fullName: user.fullName,
        mobile: user.mobile,
        email: user.email,
        role: user.role,
        status: user.status,
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const target = error.meta?.target;
        const targetFields = Array.isArray(target) ? target : [target];

        if (targetFields.some((field) => field === 'mobile')) {
          throw this.problem(
            409,
            'MOBILE_TAKEN',
            'Mobile number is already in use',
          );
        }

        if (targetFields.some((field) => field === 'email')) {
          throw this.problem(
            409,
            'EMAIL_TAKEN',
            'Email address is already in use',
          );
        }
      }

      throw error;
    }
  }

  async login(
    credentials: LoginDto,
    origin: RequestOrigin = unknownOrigin(),
  ): Promise<LoginResult> {
    const identifier = credentials.identifier.trim();
    const where = identifier.includes('@')
      ? { email: identifier.toLowerCase() }
      : { mobile: identifier };
    const user = await this.prisma.user.findUnique({ where });
    const now = new Date();
    if (user?.lockedUntil && user.lockedUntil > now) {
      throw this.temporarilyLocked(user.lockedUntil, now);
    }

    const passwordHash = user?.passwordHash ?? this.dummyPasswordHash;

    if (!passwordHash) {
      throw new Error('Dummy password hash was not initialized');
    }

    const passwordMatches = await argon2.verify(
      passwordHash,
      credentials.password,
    );

    if (!user || !passwordMatches) {
      if (user) {
        await this.recordFailedLogin(user.id, now, origin);
      }
      throw this.problem(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
    }

    if (user.status !== UserStatus.ACTIVE) {
      throw this.problem(403, 'ACCOUNT_NOT_ACTIVE', 'Account not active');
    }

    await this.clearFailedLogins(user.id, now);

    const accessToken = await this.createAccessToken(
      user.id,
      user.role,
      requiresPasswordReset(user),
    );
    const refreshToken = randomBytes(32).toString('base64url');
    const refreshExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);
    const tokenHash = createHash('sha256').update(refreshToken).digest('hex');

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId: randomUUID(),
        tokenHash,
        expiresAt: refreshExpiresAt,
      },
    });

    return {
      response: {
        accessToken,
        tokenType: 'Bearer',
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        user: {
          id: user.id.toString(),
          fullName: user.fullName,
          mobile: user.mobile,
          email: user.email,
          role: user.role,
          mustResetPw: requiresPasswordReset(user),
        },
      },
      refreshToken,
      refreshExpiresAt,
    };
  }

  /**
   * FR-AUTH-05 and FR-ADM-03: change the password with the current one. It
   * clears must_reset_pw, revokes every refresh token of the user and starts
   * one new session for this browser, so the caller carries on signed in.
   * (The refresh cookie is only sent to /auth/*, so this endpoint cannot tell
   * which session is "this one"; revoking all and issuing one new session has
   * the same effect as revoking all the others.)
   */
  async changePassword(
    userId: bigint,
    body: ChangePasswordDto,
    audit: AuditContext,
  ): Promise<LoginResult> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw this.problem(404, 'NOT_FOUND', 'User not found');
    }
    if (!(await argon2.verify(user.passwordHash, body.currentPassword))) {
      throw this.problem(
        400,
        'CURRENT_PASSWORD_WRONG',
        'The current password is wrong',
      );
    }
    if (await argon2.verify(user.passwordHash, body.newPassword)) {
      throw new HttpException(
        {
          code: 'VALIDATION_FAILED',
          title: 'Validation failed',
          detail: 'Request validation failed',
          message: [
            'newPassword: the new password must be different from the current password',
          ],
        },
        422,
      );
    }

    const passwordHash = await hashPassword(body.newPassword);
    const now = new Date();
    const refreshToken = randomBytes(32).toString('base64url');
    const refreshExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);
    const tokenHash = createHash('sha256').update(refreshToken).digest('hex');

    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: userId },
        data: { passwordHash, mustResetPw: false, updatedAt: now },
      });
      const revoked = await transaction.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await transaction.refreshToken.create({
        data: {
          userId,
          familyId: randomUUID(),
          tokenHash,
          expiresAt: refreshExpiresAt,
        },
      });
      // BR-16. The password and its hash are never written to the audit log.
      await writeAudit(transaction, audit, {
        action: 'PASSWORD_CHANGED',
        entityType: 'USER',
        entityId: userId,
        before: { mustResetPw: requiresPasswordReset(user) },
        after: { mustResetPw: false, revokedSessions: revoked.count },
      });
    });

    return {
      response: {
        accessToken: await this.createAccessToken(user.id, user.role, false),
        tokenType: 'Bearer',
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        user: {
          id: user.id.toString(),
          fullName: user.fullName,
          mobile: user.mobile,
          email: user.email,
          role: user.role,
          mustResetPw: false,
        },
      },
      refreshToken,
      refreshExpiresAt,
    };
  }

  private async recordFailedLogin(
    userId: bigint,
    now: Date,
    origin: RequestOrigin,
  ): Promise<void> {
    const windowStartedAt = new Date(now.getTime() - LOGIN_FAILURE_WINDOW_MS);
    const existingLock = await this.prisma.$transaction(async (transaction) => {
      const [state] = await transaction.$queryRaw<LoginAttemptState[]>`
        SELECT locked_until AS "lockedUntil"
        FROM users
        WHERE id = ${userId}
        FOR UPDATE
      `;

      if (!state) {
        throw new Error('Unable to load login state for user');
      }

      if (state.lockedUntil && state.lockedUntil > now) {
        return state.lockedUntil;
      }

      await transaction.loginFailure.deleteMany({
        where: { userId, failedAt: { lte: windowStartedAt } },
      });
      await transaction.loginFailure.create({
        data: { userId, failedAt: now },
      });
      const failedLogins = await transaction.loginFailure.count({
        where: {
          userId,
          failedAt: { gt: windowStartedAt, lte: now },
        },
      });
      const lockedUntil =
        failedLogins >= LOGIN_FAILURE_LIMIT
          ? new Date(now.getTime() + LOGIN_FAILURE_WINDOW_MS)
          : null;

      await transaction.user.update({
        where: { id: userId },
        data: { failedLogins, lockedUntil },
      });
      if (lockedUntil) {
        // BR-16: the system, not a person, locked the account (FR-AUTH-06).
        await writeAudit(
          transaction,
          { ...origin, actorId: null },
          {
            action: 'ACCOUNT_LOCKED',
            entityType: 'USER',
            entityId: userId,
            before: { lockedUntil: null },
            after: { lockedUntil: lockedUntil.toISOString(), failedLogins },
          },
        );
      }

      return null;
    });

    if (existingLock) {
      throw this.temporarilyLocked(existingLock, now);
    }
  }

  private async clearFailedLogins(userId: bigint, now: Date): Promise<void> {
    const existingLock = await this.prisma.$transaction(async (transaction) => {
      const [state] = await transaction.$queryRaw<LoginAttemptState[]>`
        SELECT locked_until AS "lockedUntil"
        FROM users
        WHERE id = ${userId}
        FOR UPDATE
      `;

      if (!state) {
        throw new Error('Unable to load login state for user');
      }

      if (state.lockedUntil && state.lockedUntil > now) {
        return state.lockedUntil;
      }

      await transaction.loginFailure.deleteMany({ where: { userId } });
      await transaction.user.update({
        where: { id: userId },
        data: { failedLogins: 0, lockedUntil: null },
      });

      return null;
    });

    if (existingLock) {
      throw this.temporarilyLocked(existingLock, now);
    }
  }

  private temporarilyLocked(lockedUntil: Date, now: Date): HttpException {
    return this.problem(
      429,
      'TEMPORARILY_LOCKED',
      'Account temporarily locked',
      {
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000),
        ),
      },
    );
  }

  async refresh(refreshToken: string | undefined): Promise<LoginResult> {
    if (!refreshToken || !/^[A-Za-z0-9_-]{43}$/.test(refreshToken)) {
      throw this.problem(401, 'INVALID_REFRESH_TOKEN', 'Invalid refresh token');
    }

    const now = new Date();
    const tokenHash = createHash('sha256').update(refreshToken).digest('hex');
    const rotated = await this.prisma.$transaction(async (transaction) => {
      const current = await transaction.refreshToken.findUnique({
        where: { tokenHash },
        include: { user: true },
      });

      if (!current) {
        return null;
      }

      if (current.revokedAt) {
        await transaction.refreshToken.updateMany({
          where: { familyId: current.familyId, revokedAt: null },
          data: { revokedAt: now },
        });
        return null;
      }

      if (current.expiresAt <= now) {
        return null;
      }

      if (current.user.status !== UserStatus.ACTIVE) {
        // FR-AUTH-03: a deactivated account loses every session at once.
        // Return instead of throwing so the revocation commits.
        await transaction.refreshToken.updateMany({
          where: { userId: current.userId, revokedAt: null },
          data: { revokedAt: now },
        });
        return ACCOUNT_NOT_ACTIVE;
      }

      const revoked = await transaction.refreshToken.updateMany({
        where: {
          id: current.id,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { revokedAt: now },
      });

      if (revoked.count !== 1) {
        await transaction.refreshToken.updateMany({
          where: { familyId: current.familyId, revokedAt: null },
          data: { revokedAt: now },
        });
        return null;
      }

      const nextRefreshToken = randomBytes(32).toString('base64url');
      const refreshExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);
      const nextTokenHash = createHash('sha256')
        .update(nextRefreshToken)
        .digest('hex');

      await transaction.refreshToken.create({
        data: {
          userId: current.userId,
          familyId: current.familyId,
          tokenHash: nextTokenHash,
          expiresAt: refreshExpiresAt,
        },
      });

      return {
        user: current.user,
        refreshToken: nextRefreshToken,
        refreshExpiresAt,
      };
    });

    if (rotated === ACCOUNT_NOT_ACTIVE) {
      throw this.problem(403, 'ACCOUNT_NOT_ACTIVE', 'Account not active');
    }

    if (!rotated) {
      throw this.problem(401, 'INVALID_REFRESH_TOKEN', 'Invalid refresh token');
    }

    return {
      response: {
        accessToken: await this.createAccessToken(
          rotated.user.id,
          rotated.user.role,
          requiresPasswordReset(rotated.user),
        ),
        tokenType: 'Bearer',
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        user: {
          id: rotated.user.id.toString(),
          fullName: rotated.user.fullName,
          mobile: rotated.user.mobile,
          email: rotated.user.email,
          role: rotated.user.role,
          mustResetPw: requiresPasswordReset(rotated.user),
        },
      },
      refreshToken: rotated.refreshToken,
      refreshExpiresAt: rotated.refreshExpiresAt,
    };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken || !/^[A-Za-z0-9_-]{43}$/.test(refreshToken)) {
      return;
    }

    const tokenHash = createHash('sha256').update(refreshToken).digest('hex');
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async createAccessToken(
    userId: bigint,
    role: UserRole,
    mustResetPw: boolean,
  ): Promise<string> {
    const jwtSecret = this.configService.get<string>('JWT_ACCESS_SECRET');
    if (!jwtSecret || Buffer.byteLength(jwtSecret, 'utf8') < 32) {
      throw new Error('JWT_ACCESS_SECRET must contain at least 32 bytes');
    }

    return this.jwtService.signAsync(
      // mustResetPw tells clients the state at once; JwtAuthGuard still reads
      // the database, so the claim never grants access on its own.
      { role, mustResetPw },
      {
        algorithm: 'HS256',
        expiresIn: '15m',
        secret: jwtSecret,
        subject: userId.toString(),
      },
    );
  }

  private problem(
    status: number,
    code: string,
    detail: string,
    extra: Record<string, unknown> = {},
  ): HttpException {
    return new HttpException(
      {
        code,
        title: detail,
        detail,
        ...extra,
      },
      status,
    );
  }
}
