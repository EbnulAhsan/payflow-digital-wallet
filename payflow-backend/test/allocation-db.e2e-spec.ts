import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { UserRole, UserStatus } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { hashPassword } from '../src/auth/password';
import { ProblemDetailsFilter } from '../src/common/problem-details.filter';
import { createValidationPipe } from '../src/common/validation.pipe';
import { PrismaService } from '../src/prisma/prisma.service';

process.env.JWT_ACCESS_SECRET ??= 'test-secret-with-at-least-thirty-two-bytes';
process.env.NODE_ENV = 'test';

// WAL-16 / FR-ADM-05 against real PostgreSQL (no mocks), after migrations and
// seed/seed.sql. Skipped unless RUN_DB_E2E=true. Every allocation debits the
// treasury by what it credits, so the ledger still sums to 0.00 afterwards
// (seed-db.e2e-spec.ts checks BR-03 and BR-04 after this file runs).
const describeWithDb =
  process.env.RUN_DB_E2E === 'true' ? describe : describe.skip;

const PASSWORD = 'Str0ng!Pass-alloc';
const REFERENCE = /^PF-\d{8}-[A-Z0-9]{8}$/;

const uniqueMobile = () => `018${randomInt(10_000_000, 99_999_999)}`;
const uniqueEmail = (label: string) =>
  `alloc-${label}-${Date.now()}-${randomInt(100_000)}@example.test`;
// Today in Dhaka, as YYYY-MM-DD (SRS 2.5).
const dhakaToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(
    new Date(),
  );

describeWithDb('WAL-16 admin fund allocation against PostgreSQL', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminId: bigint;
  let adminToken: string;

  const http = () => request(app.getHttpServer());
  const allocate = (body: object, key: string | null = randomUUID()) => {
    const call = http()
      .post('/api/v1/admin/allocations')
      .set('Authorization', `Bearer ${adminToken}`);
    return (key === null ? call : call.set('Idempotency-Key', key)).send(body);
  };
  const list = (query = '') =>
    http()
      .get(`/api/v1/admin/allocations${query}`)
      .set('Authorization', `Bearer ${adminToken}`);

  async function createAgent(label: string) {
    const response = await http()
      .post('/api/v1/admin/agents')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: `Agent ${label}`,
        mobile: uniqueMobile(),
        email: uniqueEmail(label),
        password: PASSWORD,
      })
      .expect(201);
    return {
      id: response.body.id as string,
      mobile: response.body.mobile as string,
      walletId: BigInt(response.body.wallet.id as string),
    };
  }

  const balanceOf = async (walletId: bigint) =>
    (
      await prisma.wallet.findUniqueOrThrow({ where: { id: walletId } })
    ).balance.toFixed(2);
  const treasury = () =>
    prisma.wallet.findFirstOrThrow({ where: { kind: 'TREASURY' } });
  const transactionsTo = (walletId: bigint) =>
    prisma.$queryRaw<
      { id: bigint; status: string; failureCode: string | null }[]
    >`
      SELECT id, status::text AS status, failure_code AS "failureCode"
      FROM transactions
      WHERE to_wallet_id = ${walletId} AND type = 'ALLOCATION'
      ORDER BY id`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(createValidationPipe());
    app.useGlobalFilters(new ProblemDetailsFilter());
    await app.init();
    prisma = app.get(PrismaService);

    const email = uniqueEmail('admin');
    const admin = await prisma.user.create({
      data: {
        fullName: 'Allocation Test Admin',
        mobile: uniqueMobile(),
        email,
        passwordHash: await hashPassword(PASSWORD),
        role: UserRole.ADMIN,
        status: UserStatus.ACTIVE,
      },
    });
    adminId = admin.id;
    const login = await http()
      .post('/api/v1/auth/login')
      .send({ identifier: email, password: PASSWORD })
      .expect(200);
    adminToken = login.body.accessToken as string;
  });

  afterAll(async () => {
    await app.close();
  });

  it('allocates atomically: treasury debit, agent credit, 1 transaction, 2 ledger entries, 1 audit row', async () => {
    const agent = await createAgent('opening');
    const treasuryBefore = (await treasury()).balance;

    // FR-TXN-07: allocations are exempt from the 25,000.00 limit.
    const response = await allocate({
      agentId: agent.id,
      amount: '100000.00',
      note: 'Opening float',
    }).expect(201);

    expect(response.body).toMatchObject({
      type: 'ALLOCATION',
      status: 'COMPLETED',
      amount: '100000.00',
      from: { walletNumber: null, name: 'Treasury' },
      to: { walletNumber: agent.mobile, name: 'Agent opening' },
      balanceAfter: '100000.00',
      note: 'Opening float',
    });
    expect(response.body.reference).toMatch(REFERENCE);
    expect(response.body.reference.slice(3, 11)).toBe(
      dhakaToday().replaceAll('-', ''),
    );

    expect(await balanceOf(agent.walletId)).toBe('100000.00');
    const treasuryAfter = await treasury();
    expect(treasuryAfter.balance.toFixed(2)).toBe(
      treasuryBefore.minus('100000').toFixed(2),
    );
    // BR-01: only the treasury goes below zero.
    expect(treasuryAfter.balance.isNegative()).toBe(true);

    const [record] = await prisma.$queryRaw<
      {
        id: bigint;
        type: string;
        status: string;
        fromWalletId: bigint;
        initiatedBy: bigint;
        note: string;
        completedAt: Date | null;
      }[]
    >`
      SELECT id, type::text AS type, status::text AS status,
             from_wallet_id AS "fromWalletId", initiated_by AS "initiatedBy",
             note, completed_at AS "completedAt"
      FROM transactions WHERE reference = ${response.body.reference as string}`;
    expect(record).toMatchObject({
      type: 'ALLOCATION',
      status: 'COMPLETED',
      fromWalletId: treasuryAfter.id,
      initiatedBy: adminId,
      note: 'Opening float',
    });
    expect(record.completedAt).toBeInstanceOf(Date);

    // BR-02: one debit and one credit of the same amount, with balances after.
    const entries = await prisma.$queryRaw<
      { walletId: bigint; amount: string; balanceAfter: string }[]
    >`
      SELECT wallet_id AS "walletId", amount::text AS amount,
             balance_after::text AS "balanceAfter"
      FROM ledger_entries WHERE transaction_id = ${record.id}
      ORDER BY amount`;
    expect(entries).toEqual([
      {
        walletId: treasuryAfter.id,
        amount: '-100000.00',
        balanceAfter: treasuryAfter.balance.toFixed(2),
      },
      {
        walletId: agent.walletId,
        amount: '100000.00',
        balanceAfter: '100000.00',
      },
    ]);

    // BR-16
    const audit = await prisma.auditLog.findMany({
      where: { entityType: 'TRANSACTION', entityId: record.id },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorId: adminId,
      action: 'FUND_ALLOCATED',
      beforeData: { agentWalletBalance: '0.00' },
      afterData: expect.objectContaining({
        agentWalletBalance: '100000.00',
        reference: response.body.reference,
        amount: '100000.00',
        note: 'Opening float',
      }),
    });
    expect(audit[0].requestId).toMatch(/^[0-9a-f-]{36}$/);

    // BR-03 and BR-04 still hold across the whole ledger.
    const [sum] = await prisma.$queryRaw<{ total: string }[]>`
      SELECT COALESCE(SUM(balance), 0)::text AS total FROM wallets`;
    expect(Number(sum.total)).toBe(0);
    const drift = await prisma.$queryRaw<{ id: bigint }[]>`
      SELECT w.id FROM wallets w
      LEFT JOIN ledger_entries l ON l.wallet_id = w.id
      WHERE w.id IN (${agent.walletId}, ${treasuryAfter.id})
      GROUP BY w.id, w.balance
      HAVING w.balance <> COALESCE(SUM(l.amount), 0)`;
    expect(drift).toEqual([]);
  });

  describe('idempotency (FR-TXN-09, BR-09)', () => {
    it('answers a retry with the same key once, with the same reference', async () => {
      const agent = await createAgent('retry');
      const key = randomUUID();
      const body = { agentId: agent.id, amount: '5000', note: 'Top-up' };

      const first = await allocate(body, key).expect(201);
      const second = await allocate(body, key).expect(201);

      expect(second.body).toEqual(first.body);
      expect(first.body.amount).toBe('5000.00');
      expect(await balanceOf(agent.walletId)).toBe('5000.00');
      expect(await transactionsTo(agent.walletId)).toHaveLength(1);
    });

    it('answers 422 IDEMPOTENCY_KEY_REUSED for the same key with another body', async () => {
      const agent = await createAgent('reused');
      const key = randomUUID();
      await allocate(
        { agentId: agent.id, amount: '3000.00', note: 'Top-up' },
        key,
      ).expect(201);

      const reused = await allocate(
        { agentId: agent.id, amount: '3500.00', note: 'Top-up' },
        key,
      ).expect(422);

      expect(reused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(await balanceOf(agent.walletId)).toBe('3000.00');
    });

    it.each([
      ['missing', null],
      ['not a UUID', 'abc-123'],
    ])(
      'answers 400 IDEMPOTENCY_KEY_REQUIRED when the key is %s',
      async (_label, key) => {
        const agent = await createAgent('nokey');
        const response = await allocate(
          { agentId: agent.id, amount: '100.00', note: 'x' },
          key,
        ).expect(400);

        expect(response.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
        expect(await transactionsTo(agent.walletId)).toEqual([]);
      },
    );

    it('processes two simultaneous requests with one key at most once', async () => {
      const agent = await createAgent('race');
      const key = randomUUID();
      const body = { agentId: agent.id, amount: '700.00', note: 'Race' };

      const statuses = (
        await Promise.all([allocate(body, key), allocate(body, key)])
      ).map((response) => response.status);

      expect(statuses).toContain(201);
      expect(statuses.every((status) => [201, 409].includes(status))).toBe(
        true,
      );
      expect(await balanceOf(agent.walletId)).toBe('700.00');
      expect(await transactionsTo(agent.walletId)).toHaveLength(1);
    });
  });

  it('locks correctly: parallel allocations with different keys all land (BR-08)', async () => {
    const agent = await createAgent('parallel');
    const treasuryBefore = (await treasury()).balance;

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        allocate({ agentId: agent.id, amount: '1000.00', note: 'Batch' }),
      ),
    );

    expect(responses.map((response) => response.status)).toEqual(
      Array(5).fill(201),
    );
    expect(await balanceOf(agent.walletId)).toBe('5000.00');
    expect((await treasury()).balance.toFixed(2)).toBe(
      treasuryBefore.minus('5000').toFixed(2),
    );
    const references = new Set(
      responses.map((response) => response.body.reference as string),
    );
    expect(references.size).toBe(5);
  });

  describe('recipient rules (BR-05, BR-06)', () => {
    it('answers 422 NOT_AN_AGENT for a customer and records nothing', async () => {
      const customer = await prisma.user.findUniqueOrThrow({
        where: { email: 'customer01@payflow.test' },
        include: { wallet: true },
      });
      const before = customer.wallet!.balance.toFixed(2);

      const response = await allocate({
        agentId: customer.id.toString(),
        amount: '100.00',
        note: 'Wrong person',
      }).expect(422);

      expect(response.body.code).toBe('NOT_AN_AGENT');
      expect(await balanceOf(customer.wallet!.id)).toBe(before);
    });

    it('answers 422 NOT_AN_AGENT for an admin', async () => {
      const response = await allocate({
        agentId: adminId.toString(),
        amount: '100.00',
        note: 'Myself',
      }).expect(422);
      expect(response.body.code).toBe('NOT_AN_AGENT');
    });

    it('answers 404 for an unknown user', async () => {
      const response = await allocate({
        agentId: '999999999',
        amount: '100.00',
        note: 'Nobody',
      }).expect(404);
      expect(response.body.code).toBe('NOT_FOUND');
    });

    it('answers 422 RECIPIENT_INACTIVE for an inactive agent, changes no balance and records a FAILED transaction (FR-TXN-11)', async () => {
      const agent = await createAgent('inactive');
      await http()
        .post(`/api/v1/admin/users/${agent.id}/deactivate`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason: 'WAL-16 test' })
        .expect(200);
      const treasuryBefore = (await treasury()).balance.toFixed(2);

      const response = await allocate({
        agentId: agent.id,
        amount: '2500.00',
        note: 'Should fail',
      }).expect(422);

      expect(response.body.code).toBe('RECIPIENT_INACTIVE');
      expect(await balanceOf(agent.walletId)).toBe('0.00');
      expect((await treasury()).balance.toFixed(2)).toBe(treasuryBefore);
      const failed = await transactionsTo(agent.walletId);
      expect(failed).toEqual([
        expect.objectContaining({
          status: 'FAILED',
          failureCode: 'RECIPIENT_INACTIVE',
        }),
      ]);
      const entries = await prisma.$queryRaw<{ id: bigint }[]>`
        SELECT id FROM ledger_entries WHERE transaction_id = ${failed[0].id}`;
      expect(entries).toEqual([]);
    });
  });

  describe('input rules (BR-07, FR-ADM-05)', () => {
    it.each([
      ['0', '0'],
      ['0.00', '0.00'],
      ['negative', '-50'],
      ['three decimals', '10.005'],
      ['text', 'abc'],
      ['a JSON number', 100],
    ])('answers 422 AMOUNT_INVALID for %s', async (_label, amount) => {
      const agent = await createAgent('amount');
      const response = await allocate({
        agentId: agent.id,
        amount,
        note: 'x',
      }).expect(422);

      expect(response.body.code).toBe('AMOUNT_INVALID');
      expect(await transactionsTo(agent.walletId)).toEqual([]);
    });

    it.each([
      ['missing', undefined],
      ['blank', '   '],
      ['over 140 characters', 'x'.repeat(141)],
    ])('answers 422 naming "note" when it is %s', async (_label, note) => {
      const agent = await createAgent('note');
      const response = await allocate({
        agentId: agent.id,
        amount: '100.00',
        note,
      }).expect(422);

      expect(response.body.code).toBe('VALIDATION_FAILED');
      expect(response.body.errors[0].message).toMatch(/^note:/);
      expect(await transactionsTo(agent.walletId)).toEqual([]);
    });
  });

  describe('GET /admin/allocations', () => {
    it('filters by agent, newest first, with the treasury balance', async () => {
      const agent = await createAgent('history');
      await allocate({ agentId: agent.id, amount: '100.00', note: 'First' });
      await allocate({ agentId: agent.id, amount: '200.00', note: 'Second' });

      const response = await list(`?agentId=${agent.id}`).expect(200);

      expect(response.body.total).toBe(2);
      expect(
        response.body.items.map((item: { note: string }) => item.note),
      ).toEqual(['Second', 'First']);
      expect(response.body.items[0]).toMatchObject({
        status: 'COMPLETED',
        amount: '200.00',
        agent: {
          id: agent.id,
          fullName: 'Agent history',
          mobile: agent.mobile,
        },
        allocatedBy: {
          id: adminId.toString(),
          fullName: 'Allocation Test Admin',
        },
      });
      expect(response.body.treasuryBalance).toBe(
        (await treasury()).balance.toFixed(2),
      );
    });

    it('filters by Dhaka date range', async () => {
      const agent = await createAgent('dates');
      await allocate({ agentId: agent.id, amount: '100.00', note: 'Today' });
      const today = dhakaToday();

      const inRange = await list(
        `?agentId=${agent.id}&from=${today}&to=${today}`,
      ).expect(200);
      expect(inRange.body.total).toBe(1);

      const past = await list(
        `?agentId=${agent.id}&from=2020-01-01&to=2020-12-31`,
      ).expect(200);
      expect(past.body.total).toBe(0);
    });

    it('searches by reference, agent name, mobile and note', async () => {
      const agent = await createAgent('searchable');
      await allocate({
        agentId: agent.id,
        amount: '100.00',
        note: 'Eid float 50%',
      });
      const [item] = (await list(`?agentId=${agent.id}`).expect(200)).body
        .items as { reference: string }[];

      for (const q of [
        item.reference.toLowerCase(),
        'agent SEARCHABLE',
        agent.mobile.slice(-6),
        'eid float',
      ]) {
        const found = await list(
          `?agentId=${agent.id}&q=${encodeURIComponent(q)}`,
        ).expect(200);
        expect(found.body.total).toBe(1);
      }

      // % is a literal character, not a wildcard.
      const literal = await list(
        `?agentId=${agent.id}&q=${encodeURIComponent('float 50%')}`,
      ).expect(200);
      expect(literal.body.total).toBe(1);
      const none = await list(
        `?agentId=${agent.id}&q=${encodeURIComponent('Eid%50')}`,
      ).expect(200);
      expect(none.body.total).toBe(0);

      // A blank search is no search.
      const blank = await list(`?agentId=${agent.id}&q=%20`).expect(200);
      expect(blank.body.total).toBe(1);
    });

    it('answers 422 RANGE_TOO_LONG past 366 days and 422 for from after to', async () => {
      const long = await list('?from=2024-01-01&to=2025-01-02').expect(422);
      expect(long.body.code).toBe('RANGE_TOO_LONG');
      await list('?from=2024-01-01&to=2024-12-31').expect(200);

      const backwards = await list('?from=2026-02-01&to=2026-01-01').expect(
        422,
      );
      expect(backwards.body.code).toBe('VALIDATION_FAILED');
      await list('?from=2026-02-30').expect(422);
    });

    it('pages the seeded allocations', async () => {
      const response = await list('?size=2&page=1').expect(200);
      expect(response.body.items).toHaveLength(2);
      expect(response.body.totalPages).toBe(Math.ceil(response.body.total / 2));
    });
  });
});
