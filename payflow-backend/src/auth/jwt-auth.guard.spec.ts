import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { UserRole, UserStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { ALLOW_DURING_PASSWORD_RESET_KEY } from './password-reset.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';

type FakeRequest = {
  headers: { authorization?: string };
  authUser?: { id: string; role: UserRole };
};

function setup(options: {
  isPublic?: boolean;
  allowDuringReset?: boolean;
  claims?: unknown;
  verifyFails?: boolean;
  user?: {
    id: bigint;
    role: UserRole;
    status: UserStatus;
    mustResetPw?: boolean;
  } | null;
}) {
  const verifyAsync = jest.fn(() =>
    options.verifyFails
      ? Promise.reject(new Error('bad token'))
      : Promise.resolve(options.claims),
  );
  const findUnique = jest.fn().mockResolvedValue(options.user ?? null);
  const guard = new JwtAuthGuard(
    {
      getAllAndOverride: (key: string) =>
        key === IS_PUBLIC_KEY
          ? options.isPublic
          : key === ALLOW_DURING_PASSWORD_RESET_KEY
            ? options.allowDuringReset
            : undefined,
    } as unknown as Reflector,
    { verifyAsync } as unknown as JwtService,
    { user: { findUnique } } as unknown as PrismaService,
  );
  const run = (authorization?: string) => {
    const request: FakeRequest = { headers: { authorization } };
    const context = {
      getHandler: () => 'handler',
      getClass: () => 'class',
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return { request, result: guard.canActivate(context) };
  };
  return { run, verifyAsync, findUnique };
}

const activeCustomer = {
  id: 7n,
  role: UserRole.CUSTOMER,
  status: UserStatus.ACTIVE,
};

describe('JwtAuthGuard (NFR-SEC-02)', () => {
  it('skips public routes', async () => {
    const { run, verifyAsync } = setup({ isPublic: true });
    await expect(run().result).resolves.toBe(true);
    expect(verifyAsync).not.toHaveBeenCalled();
  });

  it.each([undefined, '', 'Bearer', 'Basic abc', 'Bearer a b'])(
    'rejects a missing or malformed Authorization header (%s)',
    async (header) => {
      const { run } = setup({});
      await expect(run(header).result).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    },
  );

  it('rejects a token that fails verification', async () => {
    const { run } = setup({ verifyFails: true });
    await expect(run('Bearer token').result).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it.each([undefined, 5, '0', 'abc', '-1'])(
    'rejects a token whose subject is %s',
    async (sub) => {
      const { run } = setup({ claims: { sub } });
      await expect(run('Bearer token').result).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    },
  );

  it('rejects a token for a user that no longer exists', async () => {
    const { run } = setup({ claims: { sub: '7' }, user: null });
    await expect(run('Bearer token').result).rejects.toMatchObject({
      response: { code: 'UNAUTHENTICATED' },
    });
  });

  it('rejects a deactivated user (FR-AUTH-03)', async () => {
    const { run } = setup({
      claims: { sub: '7' },
      user: { ...activeCustomer, status: UserStatus.INACTIVE },
    });
    await expect(run('Bearer token').result).rejects.toMatchObject({
      response: { code: 'ACCOUNT_NOT_ACTIVE' },
    });
  });

  it('attaches the active user to the request', async () => {
    const { run, findUnique } = setup({
      claims: { sub: '7' },
      user: activeCustomer,
    });
    const { request, result } = run('Bearer token');

    await expect(result).resolves.toBe(true);
    expect(request.authUser).toEqual({ id: '7', role: UserRole.CUSTOMER });
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 7n } }),
    );
  });
});

describe('JwtAuthGuard first-login reset (FR-ADM-03)', () => {
  const agentToReset = {
    id: 30n,
    role: UserRole.AGENT,
    status: UserStatus.ACTIVE,
    mustResetPw: true,
  };

  it('answers 403 PASSWORD_RESET_REQUIRED on an ordinary protected route', async () => {
    const { run, findUnique } = setup({
      claims: { sub: '30' },
      user: agentToReset,
    });
    const { request, result } = run('Bearer token');

    await expect(result).rejects.toBeInstanceOf(ForbiddenException);
    await expect(result).rejects.toMatchObject({
      response: {
        code: 'PASSWORD_RESET_REQUIRED',
        detail: 'You must set a new password before accessing your account.',
      },
    });
    expect(request.authUser).toBeUndefined();
    // The flag is read from the database on every request.
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ mustResetPw: true }),
      }),
    );
  });

  it('lets the user through on a route marked for the reset flow', async () => {
    const { run } = setup({
      claims: { sub: '30' },
      user: agentToReset,
      allowDuringReset: true,
    });
    const { request, result } = run('Bearer token');

    await expect(result).resolves.toBe(true);
    expect(request.authUser).toEqual({ id: '30', role: UserRole.AGENT });
  });

  it('trusts the database, not a stale token claim, once the reset is done', async () => {
    const { run } = setup({
      // A token issued before the reset still says mustResetPw: true.
      claims: { sub: '30', mustResetPw: true },
      user: { ...agentToReset, mustResetPw: false },
    });

    await expect(run('Bearer token').result).resolves.toBe(true);
  });

  it('still answers 401 first for an inactive account', async () => {
    const { run } = setup({
      claims: { sub: '30' },
      user: { ...agentToReset, status: UserStatus.INACTIVE },
    });

    await expect(run('Bearer token').result).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});

describe('JwtAuthGuard reset is for agents only (FR-ADM-03)', () => {
  it.each([UserRole.ADMIN, UserRole.CUSTOMER, UserRole.MERCHANT])(
    'never blocks an %s, even with must_reset_pw set',
    async (role) => {
      const { run } = setup({
        claims: { sub: '5' },
        user: { id: 5n, role, status: UserStatus.ACTIVE, mustResetPw: true },
      });
      const { request, result } = run('Bearer token');

      await expect(result).resolves.toBe(true);
      expect(request.authUser).toEqual({ id: '5', role });
    },
  );
});
