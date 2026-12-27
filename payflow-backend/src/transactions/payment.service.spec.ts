import { HttpException, Logger } from '@nestjs/common';
import type { AuditContext } from '../audit/audit';
import type { PrismaService } from '../prisma/prisma.service';
import type { IdempotencyService } from './idempotency.service';
import { PaymentService } from './payment.service';

const KEY = '6f1c2b7e-3a0d-4f5e-9b1a-0c2d4e6f8a10';
const audit: AuditContext = {
  actorId: 40n,
  ipAddress: '203.0.113.7',
  requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
};
const body = { toWalletNumber: '01911000001', amount: '1200' };
const createdAt = new Date('2026-11-10T08:15:02.114Z');

const customerRow = {
  id: 40n,
  role: 'CUSTOMER',
  status: 'ACTIVE',
  fullName: 'Rahim Uddin',
  mobile: '01711000001',
  walletId: 41n,
};
const merchantRow = (overrides: Record<string, unknown> = {}) => ({
  id: 50n,
  role: 'MERCHANT',
  status: 'ACTIVE',
  fullName: 'Dhaka Bites',
  mobile: '01911000001',
  walletId: 51n,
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
  const service = new PaymentService(
    prisma as unknown as PrismaService,
    idempotency as unknown as IdempotencyService,
  );
  // The queries of a payment, in order.
  const queries = ({
    merchant = merchantRow(),
    customerStatus = 'ACTIVE',
    merchantStatus = 'ACTIVE',
    enoughBalance = true,
  } = {}) => {
    tx.$queryRaw
      .mockResolvedValueOnce([customerRow])
      .mockResolvedValueOnce([merchant])
      .mockResolvedValueOnce([{ id: 41n }, { id: 51n }]) // FOR UPDATE
      .mockResolvedValueOnce([
        { id: 40n, status: customerStatus },
        { id: 50n, status: merchantStatus },
      ])
      .mockResolvedValueOnce(
        enoughBalance ? [{ before: '2000.00', after: '800.00' }] : [],
      )
      .mockResolvedValueOnce([{ before: '0.00', after: '1200.00' }])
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

describe('PaymentService.pay (FR-TXN-03, SRS 2.2)', () => {
  it('debits the customer, credits the merchant and writes ledger, audit and answer in one transaction', async () => {
    const { service, prisma, tx, idempotency, queries } = setup();
    queries();

    const result = await service.pay(
      40n,
      { ...body, note: 'Lunch' },
      KEY,
      audit,
    );

    expect(result).toEqual({
      reference: expect.stringMatching(/^PF-\d{8}-[A-Z0-9]{8}$/),
      type: 'PAYMENT',
      status: 'COMPLETED',
      amount: '1200.00',
      from: { walletNumber: '01711000001', name: 'Rahim Uddin' },
      to: { walletNumber: '01911000001', name: 'Dhaka B***' },
      balanceAfter: '800.00',
      note: 'Lunch',
      createdAt: createdAt.toISOString(),
      completedAt: createdAt.toISOString(),
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(sqlOf(tx.$queryRaw.mock.calls[2])).toContain('ORDER BY id ASC');
    expect(sqlOf(tx.$queryRaw.mock.calls[2])).toContain('FOR UPDATE');
    // The debit only succeeds while the balance covers the amount (BR-01).
    expect(sqlOf(tx.$queryRaw.mock.calls[4])).toContain('balance >=');
    expect(sqlOf(tx.$queryRaw.mock.calls[6])).toContain("'PAYMENT'");
    expect(tx.$queryRaw.mock.calls[6]).toContain(result.reference);
    // One debit and one credit of the same amount (BR-02).
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw.mock.calls[0]).toEqual(
      expect.arrayContaining(['-1200.00', '1200.00', '800.00']),
    );
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'PAYMENT_COMPLETED',
        entityType: 'TRANSACTION',
        entityId: 900n,
      }),
    });
    expect(idempotency.complete).toHaveBeenCalledWith(tx, 40n, KEY, {
      status: 201,
      body: result,
    });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a balance that is too small',
      { enoughBalance: false },
      422,
      'INSUFFICIENT_BALANCE',
    ],
    [
      'an inactive customer',
      { customerStatus: 'INACTIVE' },
      403,
      'ACCOUNT_NOT_ACTIVE',
    ],
    [
      'an inactive merchant',
      { merchantStatus: 'INACTIVE' },
      422,
      'RECIPIENT_INACTIVE',
    ],
  ])(
    'refuses %s and records a FAILED transaction',
    async (_, options, status, code) => {
      const { service, prisma, tx, idempotency, queries } = setup();
      queries(options);

      await expect(
        problemOf(service.pay(40n, body, KEY, audit)),
      ).resolves.toMatchObject({ status, code });
      expect(tx.$executeRaw).not.toHaveBeenCalled();
      expect(tx.auditLog.create).not.toHaveBeenCalled();
      expect(sqlOf(prisma.$executeRaw.mock.calls[0])).toContain("'FAILED'");
      expect(sqlOf(prisma.$executeRaw.mock.calls[0])).toContain("'PAYMENT'");
      expect(prisma.$executeRaw.mock.calls[0]).toContain(code);
      expect(idempotency.complete).toHaveBeenCalledWith(
        prisma,
        40n,
        KEY,
        expect.objectContaining({ status }),
      );
    },
  );

  it.each([
    ['a customer', merchantRow({ role: 'CUSTOMER' })],
    ['an agent', merchantRow({ role: 'AGENT' })],
  ])('refuses to pay %s, with nothing to record', async (_, recipient) => {
    const { service, prisma, tx } = setup();
    tx.$queryRaw
      .mockResolvedValueOnce([customerRow])
      .mockResolvedValueOnce([recipient]);

    await expect(
      problemOf(service.pay(40n, body, KEY, audit)),
    ).resolves.toMatchObject({ status: 422, code: 'INVALID_RECIPIENT' });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('refuses an unknown number', async () => {
    const { service, tx } = setup();
    tx.$queryRaw.mockResolvedValueOnce([customerRow]).mockResolvedValueOnce([]);

    await expect(
      problemOf(service.pay(40n, body, KEY, audit)),
    ).resolves.toMatchObject({ status: 422, code: 'INVALID_RECIPIENT' });
  });

  it('refuses a merchant who was never activated (no wallet)', async () => {
    const { service, prisma, tx } = setup();
    tx.$queryRaw
      .mockResolvedValueOnce([customerRow])
      .mockResolvedValueOnce([
        merchantRow({ status: 'PENDING', walletId: null }),
      ]);

    await expect(
      problemOf(service.pay(40n, body, KEY, audit)),
    ).resolves.toMatchObject({ status: 422, code: 'RECIPIENT_INACTIVE' });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it.each([
    ['0', 'AMOUNT_INVALID'],
    ['0.00', 'AMOUNT_INVALID'],
    ['-50', 'AMOUNT_INVALID'],
    ['10.005', 'AMOUNT_INVALID'],
    ['abc', 'AMOUNT_INVALID'],
    ['', 'AMOUNT_INVALID'],
    [1200, 'AMOUNT_INVALID'],
    [null, 'AMOUNT_INVALID'],
    [undefined, 'AMOUNT_INVALID'],
    ['9.99', 'AMOUNT_BELOW_MIN'],
    ['25000.01', 'AMOUNT_ABOVE_MAX'],
  ])('rejects the amount %p before claiming the key', async (amount, code) => {
    const { service, prisma, idempotency } = setup();

    await expect(
      problemOf(service.pay(40n, { ...body, amount }, KEY, audit)),
    ).resolves.toMatchObject({ status: 422, code });
    expect(idempotency.begin).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each(['10.00', '25000.00'])('accepts the limit %s', async (amount) => {
    const { service, queries } = setup();
    queries();

    await expect(
      service.pay(40n, { ...body, amount }, KEY, audit),
    ).resolves.toMatchObject({ amount });
  });

  it('repeats the stored answer without moving money again', async () => {
    const { service, prisma, idempotency } = setup();
    idempotency.begin.mockResolvedValue({
      status: 201,
      body: { reference: 'PF-20261110-7Q2K9XAB' },
    });

    await expect(service.pay(40n, body, KEY, audit)).resolves.toEqual({
      reference: 'PF-20261110-7Q2K9XAB',
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('repeats a stored refusal without trying again', async () => {
    const { service, prisma, idempotency } = setup();
    idempotency.begin.mockResolvedValue({
      status: 422,
      body: { code: 'INSUFFICIENT_BALANCE' },
    });

    await expect(
      problemOf(service.pay(40n, body, KEY, audit)),
    ).resolves.toMatchObject({ status: 422, code: 'INSUFFICIENT_BALANCE' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('hashes the note into the request, so a changed note is another request', async () => {
    const { service, idempotency, queries } = setup();
    queries();
    await service.pay(40n, body, KEY, audit);
    queries();
    await service.pay(40n, { ...body, note: 'Lunch' }, KEY, audit);

    const [first, second] = idempotency.begin.mock.calls.map(
      (call: unknown[]) => call[2],
    );
    expect(first).not.toBe(second);
  });

  it('frees the key and records INTERNAL_ERROR after an unexpected failure', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, prisma, tx, idempotency, queries } = setup();
    queries();
    tx.$executeRaw.mockRejectedValue(new Error('disk full'));

    await expect(service.pay(40n, body, KEY, audit)).rejects.toThrow(
      'disk full',
    );
    expect(prisma.$executeRaw.mock.calls[0]).toContain('INTERNAL_ERROR');
    expect(idempotency.release).toHaveBeenCalledWith(40n, KEY);
    expect(idempotency.complete).not.toHaveBeenCalled();
  });
});
