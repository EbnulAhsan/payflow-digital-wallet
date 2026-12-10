import { HttpException } from '@nestjs/common';
import { Prisma, UserRole, UserStatus } from '@prisma/client';
import type { AuditContext } from '../audit/audit';
import type { PrismaService } from '../prisma/prisma.service';
import { AccountService } from './account.service';

const audit: AuditContext = {
  actorId: 7n,
  ipAddress: '203.0.113.7',
  requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
};

const current = {
  fullName: 'Rahim Uddin',
  mobile: '01711000001',
  email: 'rahim@example.com',
  role: UserRole.CUSTOMER,
  status: UserStatus.ACTIVE,
  mustResetPw: false,
};

function setup(found: typeof current | null = current) {
  const tx = {
    user: {
      findUnique: jest.fn().mockResolvedValue(found),
      update: jest.fn(),
    },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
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

describe('AccountService.updateProfile (FR-AUTH-04)', () => {
  it('changes the name and the email and writes one audit row', async () => {
    const { service, tx } = setup();
    tx.user.update.mockResolvedValue({
      ...current,
      fullName: 'Rahim U.',
      email: 'new@example.com',
    });

    await expect(
      service.updateProfile(
        7n,
        { fullName: 'Rahim U.', email: 'new@example.com' },
        audit,
      ),
    ).resolves.toEqual({
      id: '7',
      fullName: 'Rahim U.',
      mobile: '01711000001',
      email: 'new@example.com',
      role: 'CUSTOMER',
      status: 'ACTIVE',
      mustResetPw: false,
    });

    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 7n },
        data: {
          fullName: 'Rahim U.',
          email: 'new@example.com',
          updatedAt: expect.any(Date),
        },
      }),
    );
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    expect(tx.auditLog.create.mock.calls[0][0].data).toMatchObject({
      actorId: 7n,
      action: 'PROFILE_UPDATED',
      entityType: 'USER',
      entityId: 7n,
      beforeData: { fullName: 'Rahim Uddin', email: 'rahim@example.com' },
      afterData: { fullName: 'Rahim U.', email: 'new@example.com' },
      ipAddress: '203.0.113.7',
      requestId: audit.requestId,
    });
  });

  it('records only the fields that really changed', async () => {
    const { service, tx } = setup();
    tx.user.update.mockResolvedValue({
      ...current,
      email: 'other@example.com',
    });

    await service.updateProfile(
      7n,
      { fullName: 'Rahim Uddin', email: 'other@example.com' },
      audit,
    );

    expect(tx.user.update.mock.calls[0][0].data).toEqual({
      email: 'other@example.com',
      updatedAt: expect.any(Date),
    });
    expect(tx.auditLog.create.mock.calls[0][0].data).toMatchObject({
      beforeData: { email: 'rahim@example.com' },
      afterData: { email: 'other@example.com' },
    });
  });

  it('writes and audits nothing when nothing changed', async () => {
    const { service, tx } = setup();

    await expect(
      service.updateProfile(7n, { fullName: 'Rahim Uddin' }, audit),
    ).resolves.toMatchObject({ id: '7', fullName: 'Rahim Uddin' });

    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it.each([
    ['mobile', { mobile: '01811000009' }],
    ['role', { role: 'ADMIN' }],
    ['status', { status: 'ACTIVE' }],
    ['balance', { balance: '999999.00' }],
    ['id', { id: '1' }],
  ])(
    'answers 422 FIELD_IMMUTABLE for %s before touching the database',
    async (field, body) => {
      const { service, prisma } = setup();

      expect(
        await problemOf(
          service.updateProfile(7n, { fullName: 'Rahim', ...body }, audit),
        ),
      ).toMatchObject({
        status: 422,
        code: 'FIELD_IMMUTABLE',
        message: [`${field}: ${field} cannot be changed`],
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('answers 422 VALIDATION_FAILED when there is nothing to change', async () => {
    const { service, prisma } = setup();

    expect(await problemOf(service.updateProfile(7n, {}, audit))).toMatchObject(
      { status: 422, code: 'VALIDATION_FAILED' },
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown user', async () => {
    const { service, tx } = setup(null);

    expect(
      await problemOf(service.updateProfile(99n, { fullName: 'X' }, audit)),
    ).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('maps a unique-constraint clash on the email to 409 EMAIL_TAKEN', async () => {
    const { service, tx } = setup();
    tx.user.update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('duplicate', {
        code: 'P2002',
        clientVersion: '5.22.0',
        meta: { target: ['email'] },
      }),
    );

    expect(
      await problemOf(
        service.updateProfile(7n, { email: 'taken@example.com' }, audit),
      ),
    ).toMatchObject({ status: 409, code: 'EMAIL_TAKEN' });
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('rethrows any other database error', async () => {
    const { service, tx } = setup();
    const failure = new Error('connection lost');
    tx.user.update.mockRejectedValue(failure);

    await expect(
      service.updateProfile(7n, { fullName: 'New Name' }, audit),
    ).rejects.toBe(failure);
  });
});
