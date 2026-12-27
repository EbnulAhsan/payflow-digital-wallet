import { HttpException, Logger } from '@nestjs/common';
import type { AuditContext } from '../audit/audit';
import type { PrismaService } from '../prisma/prisma.service';
import { SendMoneyService } from './send-money.service';
import type { IdempotencyService } from './idempotency.service';

const KEY = '6f1c2b7e-3a0d-4f5e-9b1a-0c2d4e6f8a10';
const audit: AuditContext = {
  actorId: 30n,
  ipAddress: '203.0.113.7',
  requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
};
const body = {
  toWalletNumber: '01711000002',
  amount: '3000',
  note: 'Rent share',
};
const createdAt = new Date('2026-11-10T08:15:02.114Z');

const senderRow = {
  id: 30n,
  role: 'CUSTOMER',
  fullName: 'Rahim Uddin',
  mobile: '01711000001',
  walletId: 31n,
};
const recipientRow = (overrides: Record<string, unknown> = {}) => ({
  id: 40n,
  role: 'CUSTOMER',
  fullName: 'Karim Hossain',
  mobile: '01711000002',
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
  const service = new SendMoneyService(
    prisma as unknown as PrismaService,
    idempotency as unknown as IdempotencyService,
  );
  const queries = ({
    recipient = recipientRow(),
    senderStatus = 'ACTIVE',
    recipientStatus = 'ACTIVE',
    enoughBalance = true,
  } = {}) => {
    tx.$queryRaw
      .mockResolvedValueOnce([senderRow])
      .mockResolvedValueOnce([recipient])
      .mockResolvedValueOnce([{ id: 31n }, { id: 41n }])
      .mockResolvedValueOnce([
        { id: 30n, status: senderStatus },
        { id: 40n, status: recipientStatus },
      ])
      .mockResolvedValueOnce(
        enoughBalance ? [{ before: '8000.00', after: '5000.00' }] : [],
      )
      .mockResolvedValueOnce([{ before: '0.00', after: '3000.00' }])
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

describe('SendMoneyService.send (FR-TXN-02, SRS 2.2)', () => {
  it('moves the example amount and commits the ledger, audit and response together', async () => {
    const { service, prisma, tx, idempotency, queries } = setup();
    queries();

    const result = await service.send(30n, body, KEY, audit);

    expect(result).toEqual({
      reference: expect.stringMatching(/^PF-\d{8}-[A-Z0-9]{8}$/),
      type: 'SEND_MONEY',
      status: 'COMPLETED',
      amount: '3000.00',
      from: { walletNumber: '01711000001', name: 'Rahim Uddin' },
      to: { walletNumber: '01711000002', name: 'Karim H***' },
      balanceAfter: '5000.00',
      note: 'Rent share',
      createdAt: createdAt.toISOString(),
      completedAt: createdAt.toISOString(),
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(sqlOf(tx.$queryRaw.mock.calls[2])).toContain('ORDER BY id ASC');
    expect(sqlOf(tx.$queryRaw.mock.calls[2])).toContain('FOR UPDATE');
    expect(sqlOf(tx.$queryRaw.mock.calls[4])).toContain('balance >=');
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    expect(idempotency.complete).toHaveBeenCalledWith(
      tx,
      30n,
      KEY,
      expect.objectContaining({ status: 201 }),
    );
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it.each([
    [
      'an inactive sender',
      { senderStatus: 'INACTIVE' },
      403,
      'ACCOUNT_NOT_ACTIVE',
    ],
    [
      'an inactive recipient',
      { recipientStatus: 'INACTIVE' },
      422,
      'RECIPIENT_INACTIVE',
    ],
    [
      'an agent recipient',
      { recipient: recipientRow({ role: 'AGENT' }) },
      422,
      'INVALID_RECIPIENT',
    ],
    [
      'an insufficient balance',
      { enoughBalance: false },
      422,
      'INSUFFICIENT_BALANCE',
    ],
  ])(
    'refuses %s and records the failed transfer',
    async (_, options, status, code) => {
      const { service, prisma, tx, idempotency, queries } = setup();
      queries(options);

      await expect(
        problemOf(service.send(30n, body, KEY, audit)),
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

  it('rejects a self-transfer without attempting an invalid same-wallet failure record', async () => {
    const { service, prisma, tx, idempotency } = setup();
    tx.$queryRaw
      .mockResolvedValueOnce([senderRow])
      .mockResolvedValueOnce([
        recipientRow({ id: 30n, mobile: senderRow.mobile, walletId: 31n }),
      ]);

    await expect(
      problemOf(
        service.send(
          30n,
          { ...body, toWalletNumber: senderRow.mobile },
          KEY,
          audit,
        ),
      ),
    ).resolves.toMatchObject({ status: 422, code: 'SELF_TRANSFER' });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(idempotency.complete).toHaveBeenCalledWith(
      prisma,
      30n,
      KEY,
      expect.objectContaining({ status: 422 }),
    );
  });

  it('rejects invalid amounts before claiming the idempotency key', async () => {
    const { service, idempotency } = setup();
    for (const [amount, code] of [
      ['0', 'AMOUNT_INVALID'],
      ['-50', 'AMOUNT_INVALID'],
      ['10.005', 'AMOUNT_INVALID'],
      ['9.99', 'AMOUNT_BELOW_MIN'],
      ['25000.01', 'AMOUNT_ABOVE_MAX'],
    ]) {
      await expect(
        problemOf(service.send(30n, { ...body, amount }, KEY, audit)),
      ).resolves.toMatchObject({ status: 422, code });
    }
    expect(idempotency.begin).not.toHaveBeenCalled();
  });

  it('replays a stored result without opening a transaction', async () => {
    const { service, prisma, idempotency } = setup();
    idempotency.begin.mockResolvedValue({
      status: 201,
      body: { reference: 'PF-20261110-7Q2K9XAB' },
    });

    await expect(service.send(30n, body, KEY, audit)).resolves.toEqual({
      reference: 'PF-20261110-7Q2K9XAB',
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('releases the key and records INTERNAL_ERROR after a mid-transfer database failure', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, prisma, tx, idempotency } = setup();
    tx.$queryRaw
      .mockResolvedValueOnce([senderRow])
      .mockResolvedValueOnce([recipientRow()])
      .mockResolvedValueOnce([{ id: 31n }, { id: 41n }])
      .mockResolvedValueOnce([
        { id: 30n, status: 'ACTIVE' },
        { id: 40n, status: 'ACTIVE' },
      ])
      .mockResolvedValueOnce([{ before: '8000.00', after: '5000.00' }])
      .mockRejectedValueOnce(new Error('credit step failed'));

    await expect(service.send(30n, body, KEY, audit)).rejects.toThrow(
      'credit step failed',
    );
    expect(tx.$executeRaw).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
    expect(prisma.$executeRaw.mock.calls[0]).toContain('INTERNAL_ERROR');
    expect(idempotency.release).toHaveBeenCalledWith(30n, KEY);
  });
});
