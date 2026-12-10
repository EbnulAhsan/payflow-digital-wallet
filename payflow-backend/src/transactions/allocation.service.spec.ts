import { HttpException, Logger } from '@nestjs/common';
import type { AuditContext } from '../audit/audit';
import type { PrismaService } from '../prisma/prisma.service';
import { AllocationService } from './allocation.service';
import type { IdempotencyService } from './idempotency.service';

const KEY = '6f1c2b7e-3a0d-4f5e-9b1a-0c2d4e6f8a10';
const audit: AuditContext = {
  actorId: 1n,
  ipAddress: '203.0.113.7',
  requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
};
const body = { agentId: '30', amount: '100000', note: 'Opening float' };
const createdAt = new Date('2026-11-10T08:15:02.114Z');

const agentRow = (overrides: Record<string, unknown> = {}) => ({
  role: 'AGENT',
  fullName: 'Agent Mirpur',
  mobile: '01811000001',
  walletId: 31n,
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
    $queryRaw: jest.fn(),
  };
  const idempotency = {
    begin: jest.fn().mockResolvedValue(null),
    complete: jest.fn().mockResolvedValue(undefined),
    release: jest.fn().mockResolvedValue(undefined),
  };
  const service = new AllocationService(
    prisma as unknown as PrismaService,
    idempotency as unknown as IdempotencyService,
  );
  // The queries of a successful allocation, in order.
  const happyPath = (agent = agentRow(), status = 'ACTIVE') => {
    tx.$queryRaw
      .mockResolvedValueOnce([agent])
      .mockResolvedValueOnce([{ id: 1n }]) // treasury
      .mockResolvedValueOnce([{ id: 1n }, { id: 31n }]) // FOR UPDATE
      .mockResolvedValueOnce([{ status }])
      .mockResolvedValueOnce([{ before: '-200000.00', after: '-300000.00' }])
      .mockResolvedValueOnce([{ before: '0.00', after: '100000.00' }])
      .mockResolvedValueOnce([{ id: 900n, createdAt, completedAt: createdAt }]);
  };
  return { service, prisma, tx, idempotency, happyPath };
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

describe('AllocationService.allocate (FR-ADM-05, SRS 2.2)', () => {
  it('moves the money, writes the ledger and audit row, and stores the answer in the same transaction', async () => {
    const { service, tx, idempotency, happyPath } = setup();
    happyPath();

    const result = await service.allocate(1n, body, KEY, audit);

    expect(result).toMatchObject({
      type: 'ALLOCATION',
      status: 'COMPLETED',
      amount: '100000.00',
      from: { walletNumber: null, name: 'Treasury' },
      to: { walletNumber: '01811000001', name: 'Agent Mirpur' },
      balanceAfter: '100000.00',
      note: 'Opening float',
      createdAt: createdAt.toISOString(),
    });
    expect(result.reference).toMatch(/^PF-\d{8}-[A-Z0-9]{8}$/);

    const calls = tx.$queryRaw.mock.calls;
    // BR-08: both wallets locked, lowest ID first.
    expect(sqlOf(calls[2])).toMatch(/ORDER BY id ASC\s+FOR UPDATE/);
    expect(calls[2].slice(1)).toEqual([1n, 31n]);
    // BR-05: status read again under the lock.
    expect(sqlOf(calls[3])).toContain('FOR SHARE');
    // The database does the arithmetic on NUMERIC.
    expect(sqlOf(calls[4])).toContain('balance = balance -');
    expect(sqlOf(calls[5])).toContain('balance = balance +');
    expect(sqlOf(calls[6])).toContain("'ALLOCATION', 'COMPLETED'");

    // BR-02: a debit and a credit of the same amount.
    const ledger = tx.$executeRaw.mock.calls[0];
    expect(sqlOf(ledger)).toContain('INSERT INTO ledger_entries');
    expect(ledger.slice(1)).toEqual([
      900n,
      1n,
      '-100000.00',
      '-300000.00',
      900n,
      31n,
      '100000.00',
      '100000.00',
    ]);

    // BR-16
    expect(tx.auditLog.create.mock.calls[0][0].data).toMatchObject({
      actorId: 1n,
      action: 'FUND_ALLOCATED',
      entityType: 'TRANSACTION',
      entityId: 900n,
      beforeData: {
        agentWalletBalance: '0.00',
        treasuryBalance: '-200000.00',
      },
      afterData: expect.objectContaining({
        agentWalletBalance: '100000.00',
        treasuryBalance: '-300000.00',
        amount: '100000.00',
      }),
    });

    // SRS 2.2 step 7: stored with the transaction client, not outside it.
    expect(idempotency.complete).toHaveBeenCalledWith(tx, 1n, KEY, {
      status: 201,
      body: result,
    });
  });

  it('hashes the canonical amount, so "100000" and "100000.00" are one request', async () => {
    const { service, idempotency, happyPath } = setup();
    happyPath();
    await service.allocate(1n, body, KEY, audit);
    happyPath();
    await service.allocate(1n, { ...body, amount: '100000.00' }, KEY, audit);

    expect(idempotency.begin.mock.calls[0][2]).toBe(
      idempotency.begin.mock.calls[1][2],
    );
  });

  it('replays a finished success without touching the database', async () => {
    const { service, prisma, idempotency } = setup();
    idempotency.begin.mockResolvedValue({
      status: 201,
      body: { reference: 'PF-20261110-AAAAAAAA' },
    });

    await expect(service.allocate(1n, body, KEY, audit)).resolves.toEqual({
      reference: 'PF-20261110-AAAAAAAA',
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('replays a stored error as the same Problem Details', async () => {
    const { service, idempotency } = setup();
    idempotency.begin.mockResolvedValue({
      status: 422,
      body: { code: 'NOT_AN_AGENT', title: 'Not an agent', detail: 'x' },
    });

    expect(
      await problemOf(service.allocate(1n, body, KEY, audit)),
    ).toMatchObject({ status: 422, code: 'NOT_AN_AGENT' });
  });

  it('answers 422 AMOUNT_INVALID before claiming the key', async () => {
    const { service, idempotency } = setup();

    expect(
      await problemOf(
        service.allocate(1n, { ...body, amount: '10.005' }, KEY, audit),
      ),
    ).toMatchObject({ status: 422, code: 'AMOUNT_INVALID' });
    expect(idempotency.begin).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown user', [], 404, 'NOT_FOUND'],
    ['a customer', [agentRow({ role: 'CUSTOMER' })], 422, 'NOT_AN_AGENT'],
    [
      'an admin',
      [agentRow({ role: 'ADMIN', walletId: null })],
      422,
      'NOT_AN_AGENT',
    ],
  ])(
    'refuses %s, stores the answer and records no transaction',
    async (_label, rows, status, code) => {
      const { service, prisma, tx, idempotency } = setup();
      tx.$queryRaw.mockResolvedValueOnce(rows);

      expect(
        await problemOf(service.allocate(1n, body, KEY, audit)),
      ).toMatchObject({ status, code });
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
      expect(idempotency.complete).toHaveBeenCalledWith(prisma, 1n, KEY, {
        status,
        body: expect.objectContaining({ code }),
      });
    },
  );

  it('refuses an agent that is no longer ACTIVE under the lock and records a FAILED transaction (FR-TXN-11)', async () => {
    const { service, prisma, tx, idempotency, happyPath } = setup();
    happyPath(agentRow(), 'INACTIVE');

    expect(
      await problemOf(service.allocate(1n, body, KEY, audit)),
    ).toMatchObject({ status: 422, code: 'RECIPIENT_INACTIVE' });
    // Nothing moved inside the rolled-back transaction.
    expect(tx.$executeRaw).not.toHaveBeenCalled();
    const [sql, ...values] = prisma.$executeRaw.mock.calls[0];
    expect((sql as string[]).join('?')).toContain("'ALLOCATION', 'FAILED'");
    expect(values).toEqual([
      expect.stringMatching(/^PF-/),
      '100000.00',
      1n,
      31n,
      1n,
      'Opening float',
      'RECIPIENT_INACTIVE',
    ]);
    expect(idempotency.complete).toHaveBeenCalledWith(prisma, 1n, KEY, {
      status: 422,
      body: expect.objectContaining({ code: 'RECIPIENT_INACTIVE' }),
    });
  });

  it('frees the key and records INTERNAL_ERROR on an unexpected failure', async () => {
    const { service, prisma, tx, idempotency } = setup();
    const failure = new Error('connection lost');
    tx.$queryRaw
      .mockResolvedValueOnce([agentRow()])
      .mockResolvedValueOnce([{ id: 1n }])
      .mockRejectedValueOnce(failure);

    await expect(service.allocate(1n, body, KEY, audit)).rejects.toBe(failure);
    expect(prisma.$executeRaw.mock.calls[0].at(-1)).toBe('INTERNAL_ERROR');
    expect(idempotency.release).toHaveBeenCalledWith(1n, KEY);
    expect(idempotency.complete).not.toHaveBeenCalled();
  });

  it('fails without a FAILED row when the treasury is missing', async () => {
    const { service, prisma, tx, idempotency } = setup();
    tx.$queryRaw.mockResolvedValueOnce([agentRow()]).mockResolvedValueOnce([]);

    await expect(service.allocate(1n, body, KEY, audit)).rejects.toThrow(
      'Allocation needs the treasury and an agent wallet',
    );
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(idempotency.release).toHaveBeenCalled();
  });

  it('keeps the original error when the FAILED row cannot be written', async () => {
    const { service, prisma, idempotency, happyPath } = setup();
    const logged = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    happyPath(agentRow(), 'PENDING');
    prisma.$executeRaw.mockRejectedValue(new Error('db down'));

    expect(
      await problemOf(service.allocate(1n, body, KEY, audit)),
    ).toMatchObject({ code: 'RECIPIENT_INACTIVE' });
    expect(idempotency.complete).toHaveBeenCalled();
    expect(logged).toHaveBeenCalledWith(
      'Could not record a FAILED allocation',
      expect.any(String),
    );
    logged.mockRestore();
  });
});

describe('AllocationService.listAllocations', () => {
  const row = {
    reference: 'PF-20261110-AAAAAAAA',
    status: 'COMPLETED',
    amount: '100000.00',
    note: 'Opening float',
    failureCode: null,
    agentId: 30n,
    agentName: 'Agent Mirpur',
    agentMobile: '01811000001',
    adminId: 1n,
    adminName: 'Admin',
    createdAt,
    completedAt: createdAt,
  };

  it('maps one page with the total and the treasury balance', async () => {
    const { service, prisma } = setup();
    prisma.$queryRaw
      .mockResolvedValueOnce([{ total: 45 }])
      .mockResolvedValueOnce([
        row,
        { ...row, status: 'FAILED', completedAt: null },
      ])
      .mockResolvedValueOnce([{ balance: '-200000.00' }]);

    const page = await service.listAllocations({
      agentId: '30',
      from: '2026-11-01',
      to: '2026-11-30',
      page: 2,
      size: 20,
    });

    expect(page).toMatchObject({
      page: 2,
      size: 20,
      total: 45,
      totalPages: 3,
      treasuryBalance: '-200000.00',
    });
    expect(page.items[0]).toEqual({
      reference: 'PF-20261110-AAAAAAAA',
      status: 'COMPLETED',
      amount: '100000.00',
      note: 'Opening float',
      failureCode: null,
      agent: { id: '30', fullName: 'Agent Mirpur', mobile: '01811000001' },
      allocatedBy: { id: '1', fullName: 'Admin' },
      createdAt: createdAt.toISOString(),
      completedAt: createdAt.toISOString(),
    });
    expect(page.items[1].completedAt).toBeNull();

    // The day boundaries are Dhaka midnights (SRS 2.5); the filter lives in
    // nested Prisma.sql fragments, so serialise the whole call.
    const listCall = JSON.stringify(
      prisma.$queryRaw.mock.calls[1],
      (_key, value: unknown) =>
        typeof value === 'bigint' ? value.toString() : value,
    );
    expect(listCall).toContain("AT TIME ZONE 'Asia/Dhaka'");
    expect(listCall).toContain('2026-11-30');
  });

  it('searches reference, agent name, mobile and note as a literal substring', async () => {
    const { service, prisma } = setup();
    prisma.$queryRaw
      .mockResolvedValueOnce([{ total: 0 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await service.listAllocations({ q: '50%_off', page: 1, size: 20 });

    for (const call of prisma.$queryRaw.mock.calls.slice(0, 2)) {
      const text = JSON.stringify(call);
      expect(text).toContain('t.reference ILIKE');
      expect(text).toContain('agent.full_name ILIKE');
      expect(text).toContain('agent.mobile LIKE');
      expect(text).toContain('t.note ILIKE');
      // % and _ are escaped, so they match themselves.
      expect(text).toContain(JSON.stringify('%50\\%\\_off%'));
    }
  });

  it('works with no filters and no treasury row', async () => {
    const { service, prisma } = setup();
    prisma.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await expect(
      service.listAllocations({ page: 1, size: 20 }),
    ).resolves.toMatchObject({ items: [], total: 0, treasuryBalance: '0.00' });
  });

  it.each([
    [{ from: '2024-01-01', to: '2025-01-02' }, 'RANGE_TOO_LONG'],
    [{ from: '2026-02-01', to: '2026-01-01' }, 'VALIDATION_FAILED'],
    [{ from: '2026-02-30' }, 'VALIDATION_FAILED'],
    [{ to: '2026-13-01' }, 'VALIDATION_FAILED'],
  ])('answers 422 for %p', async (range, code) => {
    const { service, prisma } = setup();

    expect(
      await problemOf(service.listAllocations({ ...range, page: 1, size: 20 })),
    ).toMatchObject({ status: 422, code });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('allows exactly 366 days', async () => {
    const { service, prisma } = setup();
    prisma.$queryRaw.mockResolvedValue([]);

    await expect(
      service.listAllocations({
        from: '2024-01-01',
        to: '2024-12-31',
        page: 1,
        size: 20,
      }),
    ).resolves.toBeDefined();
  });
});
