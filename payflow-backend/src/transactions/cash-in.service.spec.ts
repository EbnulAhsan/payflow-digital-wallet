import { HttpException, Logger } from '@nestjs/common';
import type { AuditContext } from '../audit/audit';
import type { PrismaService } from '../prisma/prisma.service';
import { CashInService } from './cash-in.service';
import type { IdempotencyService } from './idempotency.service';

const KEY = '6f1c2b7e-3a0d-4f5e-9b1a-0c2d4e6f8a10';
const audit: AuditContext = {
  actorId: 30n,
  ipAddress: '203.0.113.7',
  requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
};
const body = { toWalletNumber: '01711000001', amount: '5000' };
const createdAt = new Date('2026-11-10T08:15:02.114Z');

const agentRow = {
  id: 30n,
  role: 'AGENT',
  fullName: 'Agent Mirpur',
  mobile: '01811000001',
  walletId: 31n,
};
const customerRow = (overrides: Record<string, unknown> = {}) => ({
  id: 40n,
  role: 'CUSTOMER',
  fullName: 'Rahim Uddin',
  mobile: '01711000001',
  walletId: 41n,
  ...overrides,
});

function setup() {
  const tx = {
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn().mockResolvedValue(2),
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: jest.fn((work: (client: typeof tx) => Promise<unknown>) =>
      work(tx),
    ),
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
  const idempotency = {
    begin: jest.fn().mockResolvedValue(null),
    complete: jest.fn().mockResolvedValue(undefined),
    release: jest.fn().mockResolvedValue(undefined),
  };
  const service = new CashInService(
    prisma as unknown as PrismaService,
    idempotency as unknown as IdempotencyService,
  );
  // The queries of a cash-in, in order.
  const queries = ({
    customer = customerRow(),
    agentStatus = 'ACTIVE',
    customerStatus = 'ACTIVE',
    enoughFloat = true,
  } = {}) => {
    tx.$queryRaw
      .mockResolvedValueOnce([agentRow])
      .mockResolvedValueOnce([customer])
      .mockResolvedValueOnce([{ id: 31n }, { id: 41n }]) // FOR UPDATE
      .mockResolvedValueOnce([
        { id: 30n, status: agentStatus },
        { id: 40n, status: customerStatus },
      ])
      .mockResolvedValueOnce(
        enoughFloat ? [{ before: '100000.00', after: '95000.00' }] : [],
      )
      .mockResolvedValueOnce([{ before: '0.00', after: '5000.00' }])
      .mockResolvedValueOnce([{ id: 900n, createdAt, completedAt: createdAt }]);
  };
  return { service, prisma, tx, idempotency, queries };
}

const sqlOf = (call: unknown[]) => (call[0] as string[]).join('?');

async function problemOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HttpException);
  return {
    status: (error as HttpException).getStatus(),
    ...((error as HttpException).getResponse() as object),
  };
}

describe('CashInService.cashIn (FR-TXN-01, SRS 2.2)', () => {
  it('debits the agent, credits the customer and writes ledger, audit and answer in one transaction', async () => {
    const { service, prisma, tx, idempotency, queries } = setup();
    queries();

    const result = await service.cashIn(30n, body, KEY, audit);

    expect(result).toEqual({
      reference: expect.stringMatching(/^PF-\d{8}-[A-Z0-9]{8}$/),
      type: 'CASH_IN',
      status: 'COMPLETED',
      amount: '5000.00',
      from: { walletNumber: '01811000001', name: 'Agent Mirpur' },
      to: { walletNumber: '01711000001', name: 'Rahim U***' },
      balanceAfter: '95000.00',
      createdAt: createdAt.toISOString(),
      completedAt: createdAt.toISOString(),
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(sqlOf(tx.$queryRaw.mock.calls[2])).toContain('ORDER BY id ASC');
    expect(sqlOf(tx.$queryRaw.mock.calls[2])).toContain('FOR UPDATE');
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    expect(idempotency.complete).toHaveBeenCalledWith(tx, 30n, KEY, {
      status: 201,
      body: result,
    });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a float that is too small',
      { enoughFloat: false },
      422,
      'INSUFFICIENT_BALANCE',
    ],
    [
      'an inactive agent',
      { agentStatus: 'INACTIVE' },
      403,
      'ACCOUNT_NOT_ACTIVE',
    ],
    [
      'an inactive customer',
      { customerStatus: 'INACTIVE' },
      422,
      'INVALID_RECIPIENT',
    ],
    [
      'a merchant',
      { customer: customerRow({ role: 'MERCHANT' }) },
      422,
      'INVALID_RECIPIENT',
    ],
  ])(
    'refuses %s and records a FAILED transaction',
    async (_, options, status, code) => {
      const { service, prisma, tx, idempotency, queries } = setup();
      queries(options);

      await expect(
        problemOf(service.cashIn(30n, body, KEY, audit)),
      ).resolves.toMatchObject({ status, code });
      expect(tx.$executeRaw).not.toHaveBeenCalled();
      expect(sqlOf(prisma.$executeRaw.mock.calls[0])).toContain("'FAILED'");
      expect(prisma.$executeRaw.mock.calls[0]).toContain(code);
      expect(idempotency.complete).toHaveBeenCalledWith(
        prisma,
        30n,
        KEY,
        expect.objectContaining({ status }),
      );
    },
  );

  it('refuses a number with no wallet, with nothing to record', async () => {
    const { service, prisma, tx } = setup();
    tx.$queryRaw.mockResolvedValueOnce([agentRow]).mockResolvedValueOnce([]);

    await expect(
      problemOf(service.cashIn(30n, body, KEY, audit)),
    ).resolves.toMatchObject({ status: 422, code: 'INVALID_RECIPIENT' });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it.each([
    ['0', 'AMOUNT_INVALID'],
    ['-50', 'AMOUNT_INVALID'],
    ['10.005', 'AMOUNT_INVALID'],
    ['9.99', 'AMOUNT_BELOW_MIN'],
    ['25000.01', 'AMOUNT_ABOVE_MAX'],
  ])('rejects the amount %s before claiming the key', async (amount, code) => {
    const { service, idempotency } = setup();

    await expect(
      problemOf(service.cashIn(30n, { ...body, amount }, KEY, audit)),
    ).resolves.toMatchObject({ status: 422, code });
    expect(idempotency.begin).not.toHaveBeenCalled();
  });

  it.each(['10.00', '25000.00'])('accepts the limit %s', async (amount) => {
    const { service, queries } = setup();
    queries();

    await expect(
      service.cashIn(30n, { ...body, amount }, KEY, audit),
    ).resolves.toMatchObject({ amount });
  });

  it('repeats the stored answer without moving money again', async () => {
    const { service, prisma, idempotency } = setup();
    idempotency.begin.mockResolvedValue({
      status: 201,
      body: { reference: 'PF-20261110-7Q2K9XAB' },
    });

    await expect(service.cashIn(30n, body, KEY, audit)).resolves.toEqual({
      reference: 'PF-20261110-7Q2K9XAB',
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('frees the key and records INTERNAL_ERROR after an unexpected failure', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, prisma, tx, idempotency, queries } = setup();
    queries();
    tx.$executeRaw.mockRejectedValue(new Error('disk full'));

    await expect(service.cashIn(30n, body, KEY, audit)).rejects.toThrow(
      'disk full',
    );
    expect(prisma.$executeRaw.mock.calls[0]).toContain('INTERNAL_ERROR');
    expect(idempotency.release).toHaveBeenCalledWith(30n, KEY);
  });
});
