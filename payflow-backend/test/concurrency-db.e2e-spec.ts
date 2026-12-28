import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { UserRole, UserStatus } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ProblemDetailsFilter } from '../src/common/problem-details.filter';
import { createValidationPipe } from '../src/common/validation.pipe';
import { PrismaService } from '../src/prisma/prisma.service';

process.env.JWT_ACCESS_SECRET ??= 'test-secret-with-at-least-thirty-two-bytes';
process.env.NODE_ENV = 'test';

// WAL-22 (FR-TXN-10, BR-01..BR-05, BR-08): simultaneous requests never spend
// the same money twice. Real PostgreSQL, no mocks: every request runs through
// the full Nest app at once (Promise.all), and each request's database
// transaction runs on its own pooled connection. Skipped unless
// RUN_DB_E2E=true.
//
// All test money comes from the treasury through real allocations and
// cash-ins, so the ledger stays complete and the money invariants can be
// checked across the whole database after every test.
const describeWithDb =
  process.env.RUN_DB_E2E === 'true' ? describe : describe.skip;

jest.setTimeout(180_000);

const ROUNDS = 20;
const uniqueMobile = () => `016${randomInt(10_000_000, 99_999_999)}`;
const uniqueEmail = (label: string) =>
  `wal22-${label}-${Date.now()}-${randomInt(1_000_000)}@example.test`;
const cents = (amount: string) => BigInt(amount.replace('.', ''));

interface Account {
  id: bigint;
  mobile: string;
  walletId: bigint;
  token: string;
}

interface Invariants {
  total: string;
  negativeUserWallets: number;
  walletsOffLedger: number;
  unbalancedCompleted: number;
}

describeWithDb('WAL-22 no double spending under concurrent requests', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let adminToken: string;
  let agent: Account;
  let totalBefore: string;

  const http = () => request(app.getHttpServer());

  // The same token login issues. Login itself allows 10 requests a minute
  // per IP (FR-AUTH-06), which these tests would exceed; JwtAuthGuard still
  // reads each user's role and status from the database.
  const tokenFor = (id: bigint, role: UserRole) =>
    jwt.signAsync(
      { role, mustResetPw: false },
      {
        algorithm: 'HS256',
        expiresIn: '15m',
        secret: process.env.JWT_ACCESS_SECRET,
        subject: id.toString(),
      },
    );

  async function createAccount(role: UserRole): Promise<Account> {
    const user = await prisma.user.create({
      data: {
        fullName: `WAL-22 ${role.toLowerCase()}`,
        mobile: uniqueMobile(),
        email: uniqueEmail(role.toLowerCase()),
        passwordHash: 'not-used-tokens-are-minted',
        role,
        status: UserStatus.ACTIVE,
      },
    });
    const wallet =
      role === UserRole.ADMIN
        ? null
        : await prisma.wallet.create({ data: { userId: user.id } });
    return {
      id: user.id,
      mobile: user.mobile,
      walletId: wallet?.id ?? 0n,
      token: await tokenFor(user.id, role),
    };
  }

  // A customer whose balance came from the treasury via a real cash-in.
  async function fundedCustomer(amount: string): Promise<Account> {
    const customer = await createAccount(UserRole.CUSTOMER);
    await http()
      .post('/api/v1/transactions/cash-in')
      .set('Authorization', `Bearer ${agent.token}`)
      .set('Idempotency-Key', randomUUID())
      .send({ toWalletNumber: customer.mobile, amount })
      .expect(201);
    return customer;
  }

  const send = (from: Account, to: Account, amount: string) =>
    http()
      .post('/api/v1/transactions/send')
      .set('Authorization', `Bearer ${from.token}`)
      .set('Idempotency-Key', randomUUID())
      .send({ toWalletNumber: to.mobile, amount });

  const balanceOf = async (account: Account) =>
    (
      await prisma.wallet.findUniqueOrThrow({
        where: { id: account.walletId },
      })
    ).balance.toFixed(2);

  const completedSends = async (from: Account) =>
    prisma.$queryRaw<{ id: bigint; entries: number }[]>`
      SELECT t.id, count(l.id)::int AS entries
      FROM transactions t
      LEFT JOIN ledger_entries l ON l.transaction_id = t.id
      WHERE t.from_wallet_id = ${from.walletId}
        AND t.type = 'SEND_MONEY' AND t.status = 'COMPLETED'
      GROUP BY t.id`;

  async function invariants(): Promise<Invariants> {
    const [row] = await prisma.$queryRaw<Invariants[]>`
      SELECT
        (SELECT coalesce(sum(balance), 0)::text FROM wallets) AS total,
        (SELECT count(*)::int FROM wallets
          WHERE kind = 'USER' AND balance < 0) AS "negativeUserWallets",
        (SELECT count(*)::int FROM (
          SELECT w.id FROM wallets w
          LEFT JOIN ledger_entries l ON l.wallet_id = w.id
          GROUP BY w.id, w.balance
          HAVING w.balance <> coalesce(sum(l.amount), 0)) off)
          AS "walletsOffLedger",
        (SELECT count(*)::int FROM (
          SELECT t.id FROM transactions t
          LEFT JOIN ledger_entries l ON l.transaction_id = t.id
          WHERE t.status = 'COMPLETED'
          GROUP BY t.id
          HAVING count(l.id) FILTER (WHERE l.amount < 0) <> 1
              OR count(l.id) FILTER (WHERE l.amount > 0) <> 1
              OR coalesce(sum(l.amount), 0) <> 0) bad)
          AS "unbalancedCompleted"`;
    return row;
  }

  // No overload, lock or deadlock error may reach a client: only a clean
  // 201 or a 422 INSUFFICIENT_BALANCE problem.
  function expectOnlySuccessOrInsufficient(
    responses: request.Response[],
  ): void {
    for (const response of responses) {
      if (response.status !== 201) {
        expect({ status: response.status, body: response.body }).toEqual({
          status: 422,
          body: expect.objectContaining({ code: 'INSUFFICIENT_BALANCE' }),
        });
      }
    }
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(createValidationPipe());
    app.useGlobalFilters(new ProblemDetailsFilter());
    // One real listening server, so parallel requests are real concurrent
    // HTTP connections to it.
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);

    // One agent with a large float funds every customer in this file.
    const admin = await createAccount(UserRole.ADMIN);
    adminToken = admin.token;
    agent = await createAccount(UserRole.AGENT);
    await http()
      .post('/api/v1/admin/allocations')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        agentId: agent.id.toString(),
        amount: '1000000.00',
        note: 'WAL-22 test float',
      })
      .expect(201);
  });

  beforeEach(async () => {
    totalBefore = (await invariants()).total;
  });

  // BR-01, BR-03, BR-04, BR-02 after every test, across the whole database.
  afterEach(async () => {
    expect(await invariants()).toEqual({
      total: totalBefore,
      negativeUserWallets: 0,
      walletsOffLedger: 0,
      unbalancedCompleted: 0,
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it(`two simultaneous 900 sends from 1,000: exactly one succeeds (${ROUNDS} fresh rounds)`, async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const sender = await fundedCustomer('1000.00');
      const first = await createAccount(UserRole.CUSTOMER);
      const second = await createAccount(UserRole.CUSTOMER);

      const responses = await Promise.all([
        send(sender, first, '900.00'),
        send(sender, second, '900.00'),
      ]);

      const statuses = responses
        .map((r) => r.status)
        .sort((left, right) => left - right);
      expect({ round, statuses }).toEqual({ round, statuses: [201, 422] });
      expectOnlySuccessOrInsufficient(responses);
      expect(await balanceOf(sender)).toBe('100.00');
      expect(
        cents(await balanceOf(first)) + cents(await balanceOf(second)),
      ).toBe(90_000n);
      // Credited once: one completed transfer with one debit and one credit.
      expect(await completedSends(sender)).toEqual([
        { id: expect.any(BigInt), entries: 2 },
      ]);
    }
  });

  it('50 simultaneous 100 sends from 1,000: exactly 10 succeed', async () => {
    const sender = await fundedCustomer('1000.00');
    const recipients = await Promise.all(
      Array.from({ length: 5 }, () => createAccount(UserRole.CUSTOMER)),
    );

    const responses = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        send(sender, recipients[index % recipients.length], '100.00'),
      ),
    );

    expectOnlySuccessOrInsufficient(responses);
    expect(responses.filter((r) => r.status === 201)).toHaveLength(10);
    expect(responses.filter((r) => r.status === 422)).toHaveLength(40);
    expect(await balanceOf(sender)).toBe('0.00');
    let received = 0n;
    for (const recipient of recipients) {
      received += cents(await balanceOf(recipient));
    }
    expect(received).toBe(100_000n);
    expect(await completedSends(sender)).toHaveLength(10);
  });

  it('opposite sends A→B and B→A in parallel: no deadlock, exact balances', async () => {
    const a = await fundedCustomer('1000.00');
    const b = await fundedCustomer('1000.00');

    // 30 × 20.00 from A and 30 × 10.00 from B, interleaved, all at once.
    const responses = await Promise.all(
      Array.from({ length: 60 }, (_, index) =>
        index % 2 === 0 ? send(a, b, '20.00') : send(b, a, '10.00'),
      ),
    );

    expect(responses.map((r) => r.status)).toEqual(Array(60).fill(201));
    expect(await balanceOf(a)).toBe('700.00');
    expect(await balanceOf(b)).toBe('1300.00');
  });
});
