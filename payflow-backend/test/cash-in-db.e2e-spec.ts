import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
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

// WAL-18 / FR-TXN-01 against real PostgreSQL (no mocks), after migrations and
// seed/seed.sql. Skipped unless RUN_DB_E2E=true. The agent's float comes from a
// real allocation, so the ledger still sums to 0.00 afterwards.
const describeWithDb =
  process.env.RUN_DB_E2E === 'true' ? describe : describe.skip;

const PASSWORD = 'Str0ng!Pass-cashin';

const uniqueMobile = () => `017${randomInt(10_000_000, 99_999_999)}`;
const uniqueEmail = (label: string) =>
  `cashin-${label}-${Date.now()}-${randomInt(100_000)}@example.test`;

describeWithDb('WAL-18 agent cash-in against PostgreSQL', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let passwordHash: string;

  const http = () => request(app.getHttpServer());

  async function createAccount(
    role: UserRole,
    status: UserStatus = UserStatus.ACTIVE,
  ) {
    const email = uniqueEmail(role.toLowerCase());
    const user = await prisma.user.create({
      data: {
        fullName: 'Rahim Uddin',
        mobile: uniqueMobile(),
        email,
        passwordHash,
        role,
        status,
      },
    });
    const wallet =
      role === UserRole.ADMIN
        ? null
        : await prisma.wallet.create({ data: { userId: user.id } });
    return { id: user.id, mobile: user.mobile, email, walletId: wallet?.id };
  }

  async function login(email: string): Promise<string> {
    const response = await http()
      .post('/api/v1/auth/login')
      .send({ identifier: email, password: PASSWORD })
      .expect(200);
    return response.body.accessToken as string;
  }

  /** An ACTIVE agent with the given float, allocated by the admin. */
  async function createAgent(float: string) {
    const agent = await createAccount(UserRole.AGENT);
    await http()
      .post('/api/v1/admin/allocations')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ agentId: agent.id.toString(), amount: float, note: 'Float' })
      .expect(201);
    return { ...agent, token: await login(agent.email) };
  }

  const cashIn = (
    token: string,
    body: object,
    key: string | null = randomUUID(),
  ) => {
    const call = http()
      .post('/api/v1/transactions/cash-in')
      .set('Authorization', `Bearer ${token}`);
    return (key === null ? call : call.set('Idempotency-Key', key)).send(body);
  };

  const balanceOf = async (walletId?: bigint) =>
    (
      await prisma.wallet.findUniqueOrThrow({ where: { id: walletId! } })
    ).balance.toFixed(2);

  const historyOf = async (token: string) =>
    (
      await http()
        .get('/api/v1/transactions?type=CASH_IN')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body.items as { reference: string; status: string }[];

  /** COMPLETED transactions into a wallet: a replay must not add one. */
  const completedTo = async (walletId?: bigint) =>
    Number(
      (
        await prisma.$queryRaw<{ count: bigint }[]>`
          SELECT count(*) AS count FROM transactions
          WHERE to_wallet_id = ${walletId!} AND status = 'COMPLETED'`
      )[0].count,
    );

  /** A token without a login, as in account-db.e2e-spec.ts. */
  const tokenFor = (id: bigint) =>
    app.get(JwtService, { strict: false }).signAsync({ sub: id.toString() });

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
    passwordHash = await hashPassword(PASSWORD);
    adminToken = await login((await createAccount(UserRole.ADMIN)).email);
  });

  afterAll(async () => {
    await app.close();
  });

  it('previews the customer then moves the money once with a shared reference', async () => {
    const agent = await createAgent('25000.00');
    const customer = await createAccount(UserRole.CUSTOMER);
    const key = randomUUID();
    const body = { toWalletNumber: customer.mobile, amount: '5000.00' };

    const preview = await http()
      .get('/api/v1/wallets/lookup')
      .query({ number: customer.mobile })
      .set('Authorization', `Bearer ${agent.token}`)
      .expect(200);
    expect(preview.body).toEqual({
      walletNumber: customer.mobile,
      name: 'Rahim U***',
      role: 'CUSTOMER',
    });

    const first = await cashIn(agent.token, body, key).expect(201);
    const again = await cashIn(agent.token, body, key).expect(201);

    expect(again.body).toEqual(first.body);
    expect(await balanceOf(agent.walletId)).toBe('20000.00');
    expect(await balanceOf(customer.walletId)).toBe('5000.00');

    const reference = first.body.reference as string;
    const customerToken = await login(customer.email);
    for (const token of [agent.token, customerToken]) {
      expect(await historyOf(token)).toEqual([
        expect.objectContaining({ reference, status: 'COMPLETED' }),
      ]);
    }
    const [record] = await prisma.$queryRaw<{ id: bigint; entries: number }[]>`
      SELECT t.id, count(l.*)::int AS entries
      FROM transactions t
      JOIN ledger_entries l ON l.transaction_id = t.id
      WHERE t.reference = ${reference}
      GROUP BY t.id`;
    expect(record.entries).toBe(2);
    expect(
      await prisma.auditLog.count({
        where: { action: 'CASH_IN_COMPLETED', entityId: record.id },
      }),
    ).toBe(1);
  });

  it('refuses a float that is too small and changes no balance', async () => {
    const agent = await createAgent('1000.00');
    const customer = await createAccount(UserRole.CUSTOMER);

    const response = await cashIn(agent.token, {
      toWalletNumber: customer.mobile,
      amount: '5000.00',
    }).expect(422);

    expect(response.body.code).toBe('INSUFFICIENT_BALANCE');
    expect(await balanceOf(agent.walletId)).toBe('1000.00');
    expect(await balanceOf(customer.walletId)).toBe('0.00');
    expect(await historyOf(agent.token)).toEqual([
      expect.objectContaining({ status: 'FAILED' }),
    ]);
  });

  it.each([
    ['a merchant', UserRole.MERCHANT, UserStatus.ACTIVE, 'INVALID_RECIPIENT'],
    [
      'an inactive customer',
      UserRole.CUSTOMER,
      UserStatus.INACTIVE,
      'RECIPIENT_INACTIVE',
    ],
  ])('rejects %s as a recipient', async (_, role, status, lookupCode) => {
    const agent = await createAgent('1000.00');
    const recipient = await createAccount(role, status);

    const lookup = await http()
      .get('/api/v1/wallets/lookup')
      .query({ number: recipient.mobile })
      .set('Authorization', `Bearer ${agent.token}`)
      .expect(422);
    expect(lookup.body.code).toBe(lookupCode);

    const response = await cashIn(agent.token, {
      toWalletNumber: recipient.mobile,
      amount: '500.00',
    }).expect(422);

    expect(response.body.code).toBe('INVALID_RECIPIENT');
    expect(await balanceOf(agent.walletId)).toBe('1000.00');
  });

  it('lets only one of two simultaneous cash-ins spend the float', async () => {
    const agent = await createAgent('900.00');
    const customer = await createAccount(UserRole.CUSTOMER);
    const body = { toWalletNumber: customer.mobile, amount: '900.00' };

    const responses = await Promise.all([
      cashIn(agent.token, body),
      cashIn(agent.token, body),
    ]);

    expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      201, 422,
    ]);
    expect(await balanceOf(agent.walletId)).toBe('0.00');
    expect(await balanceOf(customer.walletId)).toBe('900.00');
  });

  it('refuses other roles and a missing Idempotency-Key', async () => {
    const agent = await createAgent('1000.00');
    const customer = await createAccount(UserRole.CUSTOMER);
    const body = { toWalletNumber: customer.mobile, amount: '500.00' };

    const forbidden = await cashIn(await login(customer.email), body).expect(
      403,
    );
    expect(forbidden.body.code).toBe('FORBIDDEN_ROLE');
    const merchant = await createAccount(UserRole.MERCHANT);
    const merchantToken = await login(merchant.email);
    const forbiddenLookup = await http()
      .get('/api/v1/wallets/lookup')
      .query({ number: customer.mobile })
      .set('Authorization', `Bearer ${merchantToken}`)
      .expect(403);
    expect(forbiddenLookup.body.code).toBe('FORBIDDEN_ROLE');
    const noKey = await cashIn(agent.token, body, null).expect(400);
    expect(noKey.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  describe('idempotency (FR-TXN-09, BR-09, WAL-23)', () => {
    // One agent for the whole block, with a signed token instead of a
    // login: logins are rate limited to 10 a minute (NFR-SEC).
    let agent: Awaited<ReturnType<typeof createAccount>> & { token: string };
    const poisha = (amount: string) => BigInt(amount.replace('.', ''));
    const floatSpent = async (before: string) =>
      poisha(before) - poisha(await balanceOf(agent.walletId));

    beforeAll(async () => {
      const account = await createAccount(UserRole.AGENT);
      await http()
        .post('/api/v1/admin/allocations')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          agentId: account.id.toString(),
          amount: '20000.00',
          note: 'Float',
        })
        .expect(201);
      agent = { ...account, token: await tokenFor(account.id) };
    });

    it('answers 422 IDEMPOTENCY_KEY_REUSED for the same key with another amount', async () => {
      const customer = await createAccount(UserRole.CUSTOMER);
      const before = await balanceOf(agent.walletId);
      const key = randomUUID();
      await cashIn(
        agent.token,
        { toWalletNumber: customer.mobile, amount: '3000.00' },
        key,
      ).expect(201);

      const reused = await cashIn(
        agent.token,
        { toWalletNumber: customer.mobile, amount: '3500.00' },
        key,
      ).expect(422);

      expect(reused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(await floatSpent(before)).toBe(300_000n);
      expect(await balanceOf(customer.walletId)).toBe('3000.00');
      expect(await completedTo(customer.walletId)).toBe(1);
    });

    it('moves the money once when one key is replayed 5 times (SRS 7)', async () => {
      const customer = await createAccount(UserRole.CUSTOMER);
      const before = await balanceOf(agent.walletId);
      const key = randomUUID();
      const body = { toWalletNumber: customer.mobile, amount: '1000.00' };

      const first = await cashIn(agent.token, body, key).expect(201);
      for (let replay = 0; replay < 5; replay += 1) {
        const again = await cashIn(agent.token, body, key).expect(201);
        expect(again.body).toEqual(first.body);
      }

      expect(await floatSpent(before)).toBe(100_000n);
      expect(await balanceOf(customer.walletId)).toBe('1000.00');
      expect(await completedTo(customer.walletId)).toBe(1);
    });

    it('processes two simultaneous requests with one key at most once', async () => {
      const customer = await createAccount(UserRole.CUSTOMER);
      const before = await balanceOf(agent.walletId);
      const key = randomUUID();
      const body = { toWalletNumber: customer.mobile, amount: '700.00' };

      const statuses = (
        await Promise.all([
          cashIn(agent.token, body, key),
          cashIn(agent.token, body, key),
        ])
      ).map((response) => response.status);

      expect(statuses).toContain(201);
      expect(statuses.every((status) => [201, 409].includes(status))).toBe(
        true,
      );
      expect(await floatSpent(before)).toBe(70_000n);
      expect(await balanceOf(customer.walletId)).toBe('700.00');
      expect(await completedTo(customer.walletId)).toBe(1);
    });
  });
});
