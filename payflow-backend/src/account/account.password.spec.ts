import { HttpException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import * as argon2 from 'argon2';
import type { AuditContext } from '../audit/audit';
import { hashPassword } from '../auth/password';
import type { PrismaService } from '../prisma/prisma.service';
import { ChangePasswordDto } from './account.dto';
import { AccountService } from './account.service';

const audit: AuditContext = {
  actorId: 7n,
  ipAddress: '203.0.113.7',
  requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
};

const OLD = 'OldPass123';
const NEW = 'BrandNew987';

async function setup(found = true) {
  const passwordHash = await hashPassword(OLD);
  const tx = {
    user: { update: jest.fn().mockResolvedValue({}) },
    refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue(found ? { passwordHash } : null),
    },
    $transaction: jest.fn((work: (client: typeof tx) => Promise<unknown>) =>
      work(tx),
    ),
  };
  const service = new AccountService(prisma as unknown as PrismaService);
  return { service, prisma, tx };
}

async function problemOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    const exception = error as HttpException;
    return {
      status: exception.getStatus(),
      ...(exception.getResponse() as object),
    };
  }
  throw new Error('expected the call to fail');
}

describe('AccountService.changePassword (FR-AUTH-05)', () => {
  it('stores a new argon2id hash, revokes every session and audits it', async () => {
    const { service, tx } = await setup();

    await service.changePassword(
      7n,
      { currentPassword: OLD, newPassword: NEW },
      audit,
    );

    const { data } = tx.user.update.mock.calls[0][0];
    expect(data.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await argon2.verify(data.passwordHash, NEW)).toBe(true);
    expect(await argon2.verify(data.passwordHash, OLD)).toBe(false);

    expect(tx.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 7n, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });

    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    const row = tx.auditLog.create.mock.calls[0][0].data;
    expect(row).toMatchObject({
      actorId: 7n,
      action: 'PASSWORD_CHANGED',
      entityType: 'USER',
      entityId: 7n,
    });
    // The audit row never carries a password or a hash.
    expect(
      JSON.stringify(row, (_key, v) => (typeof v === 'bigint' ? '' : v)),
    ).not.toMatch(/OldPass123|BrandNew987|argon2/);
  });

  it('answers 400 CURRENT_PASSWORD_WRONG and changes nothing', async () => {
    const { service, prisma } = await setup();

    expect(
      await problemOf(
        service.changePassword(
          7n,
          { currentPassword: 'WrongPass1', newPassword: NEW },
          audit,
        ),
      ),
    ).toMatchObject({ status: 400, code: 'CURRENT_PASSWORD_WRONG' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('answers 422 when the new password equals the current one', async () => {
    const { service, prisma } = await setup();

    expect(
      await problemOf(
        service.changePassword(
          7n,
          { currentPassword: OLD, newPassword: OLD },
          audit,
        ),
      ),
    ).toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown user', async () => {
    const { service } = await setup(false);

    expect(
      await problemOf(
        service.changePassword(
          99n,
          { currentPassword: OLD, newPassword: NEW },
          audit,
        ),
      ),
    ).toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});

describe('ChangePasswordDto', () => {
  const check = (body: object) =>
    validate(plainToInstance(ChangePasswordDto, body)).then((errors) =>
      errors.map((e) => e.property),
    );

  it('accepts a valid pair', async () => {
    expect(await check({ currentPassword: OLD, newPassword: NEW })).toEqual([]);
  });

  it.each([
    ['too short', 'Ab1'],
    ['no digit', 'OnlyLetters'],
    ['no letter', '1234567890'],
    ['too long', 'A1'.repeat(33)],
    ['a common password', 'password123'],
  ])('rejects a new password that is %s', async (_label, newPassword) => {
    expect(await check({ currentPassword: OLD, newPassword })).toEqual([
      'newPassword',
    ]);
  });

  it('rejects a missing current password', async () => {
    expect(await check({ newPassword: NEW })).toEqual(['currentPassword']);
  });
});
