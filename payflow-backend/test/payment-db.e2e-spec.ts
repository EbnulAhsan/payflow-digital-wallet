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

// WAL-24 / FR-TXN-03 against real PostgreSQL (no mocks), after migrations and
// seed/seed.sql. Skipped unless RUN_DB_E2E=true. The customer's money comes
// from a real allocation and cash-in, so the ledger still sums to 0.00.
const describeWithDb =
  process.env.RUN_DB_E2E === 'true' ? describe : describe.skip;

const PASSWORD = 'Str0ng!Pass-payment';

const uniqueMobile = () => `019${randomInt(10_000_000, 99_999_999)}`;
const uniqueEmail = (label: string) =>
  `payment-${label}-${Date.now()}-${randomInt(100_000)}@example.test`;

interface HistoryItem {
  reference: string;
  type: string;
  status: string;
  amount: string;
  direction: string;
  sender: { walletNumber: string | null; name: string };
  receiver: { walletNumber: string | null; name: string };
  balanceAfter: string | null;
  createdAt: string;
}

describeWithDb('WAL-24 merchant payment against PostgreSQL', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let passwordHash: string;

  const http = () => request(app.getHttpServer());

  async function createAccount(
    role: UserRole,
    status: UserStatus = UserStatus.ACTIVE,
    fullName = 'Rahim Uddin',
  ) {
    const email = uniqueEmail(role.toLowerCase());
    const user = await prisma.user.create({
      data: {
        fullName,
        mobile: uniqueMobile(),
        email,
        passwordHash,
        role,
        status,
      },
    });
    // Wallets are opened on activation, so a PENDING account has none.
    const wallet =
      role === UserRole.ADMIN || status === UserStatus.PENDING
        ? null
        : await prisma.wallet.create({ data: { userId: user.id } });
    return { id: user.id, mobile: user.mobile, email, walletId: wallet?.id };
  }

  // Signed directly, as in account-db, so the login rate limit is not hit;
  // JwtAuthGuard still loads the role and status from the database.
  const tokenFor = (id: bigint) =>
    app.get(JwtService, { strict: false }).signAsync({ sub: id.toString() });

  /** An ACTIVE customer holding `balance`, funded by a real cash-in. */
  async function createCustomer(balance: string) {
    const customer = await createAccount(UserRole.CUSTOMER);
    const agent = await createAccount(UserRole.AGENT);
    await http()
      .post('/api/v1/admin/allocations')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ agentId: agent.id.toString(), amount: balance, note: 'Float' })
      .expect(201);
    await http()
      .post('/api/v1/transactions/cash-in')
      .set('Authorization', `Bearer ${await tokenFor(agent.id)}`)
      .set('Idempotency-Key', randomUUID())
      .send({ toWalletNumber: customer.mobile, amount: balance })
      .expect(201);
    return { ...customer, token: await tokenFor(customer.id) };
  }

  const createMerchant = (status: UserStatus = UserStatus.ACTIVE) =>
    createAccount(UserRole.MERCHANT, status, 'Dhaka Bites');

  const pay = (
    token: string,
    body: object,
    key: string | null = randomUUID(),
  ) => {
    const call = http()
      .post('/api/v1/transactions/payment')
      .set('Authorization', `Bearer ${token}`);
    return (key === null ? call : call.set('Idempotency-Key', key)).send(body);
  };

  const balanceOf = async (walletId?: bigint) =>
    (
      await prisma.wallet.findUniqueOrThrow({ where: { id: walletId! } })
    ).balance.toFixed(2);

  const paymentsOf = async (token: string) =>
    (
      await http()
        .get('/api/v1/transactions?type=PAYMENT')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body.items as HistoryItem[];

  const paymentRows = (walletId?: bigint) =>
    prisma.$queryRaw<{ reference: string; status: string }[]>`
      SELECT reference, status::text AS status FROM transactions
      WHERE type = 'PAYMENT'
        AND (from_wallet_id = ${walletId!} OR to_wallet_id = ${walletId!})`;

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
    adminToken = await tokenFor((await createAccount(UserRole.ADMIN)).id);
  });

  afterAll(async () => {
    await app.close();
  });

  it('pays an active merchant, who sees it at once with its reference', async () => {
    const customer = await createCustomer('2000.00');
    const merchant = await createMerchant();

    const response = await pay(customer.token, {
      toWalletNumber: merchant.mobile,
      amount: '1200.00',
      note: 'Lunch',
    }).expect(201);

    expect(response.body).toEqual({
      reference: expect.stringMatching(/^PF-\d{8}-[A-Z0-9]{8}$/),
      type: 'PAYMENT',
      status: 'COMPLETED',
      amount: '1200.00',
      from: { walletNumber: customer.mobile, name: 'Rahim Uddin' },
      to: { walletNumber: merchant.mobile, name: 'Dhaka B***' },
      balanceAfter: '800.00',
      note: 'Lunch',
      createdAt: expect.any(String),
      completedAt: expect.any(String),
    });
    const reference = response.body.reference as string;

    // Customer debited, merchant credited, by exactly the amount.
    expect(await balanceOf(customer.walletId)).toBe('800.00');
    expect(await balanceOf(merchant.walletId)).toBe('1200.00');

    // The merchant sees it straight away, with the reference and the payer.
    const merchantToken = await tokenFor(merchant.id);
    expect(await paymentsOf(merchantToken)).toEqual([
      {
        reference,
        type: 'PAYMENT',
        status: 'COMPLETED',
        amount: '1200.00',
        direction: 'IN',
        sender: { walletNumber: customer.mobile, name: 'Rahim U***' },
        receiver: { walletNumber: merchant.mobile, name: 'Dhaka Bites' },
        balanceAfter: '1200.00',
        createdAt: response.body.createdAt,
      },
    ]);
    const wallet = await http()
      .get('/api/v1/wallet')
      .set('Authorization', `Bearer ${merchantToken}`)
      .expect(200);
    expect(wallet.body.balance).toBe('1200.00');
    expect(await paymentsOf(customer.token)).toEqual([
      expect.objectContaining({
        reference,
        direction: 'OUT',
        balanceAfter: '800.00',
      }),
    ]);

    // Stored once, with one debit, one credit and one audit row.
    const [record] = await prisma.$queryRaw<
      { id: bigint; note: string; entries: number; sum: string }[]
    >`
      SELECT t.id, t.note, count(l.*)::int AS entries, sum(l.amount)::text AS sum
      FROM transactions t
      JOIN ledger_entries l ON l.transaction_id = t.id
      WHERE t.reference = ${reference} AND t.type = 'PAYMENT'
        AND t.status = 'COMPLETED'
      GROUP BY t.id`;
    expect(record).toMatchObject({ note: 'Lunch', entries: 2, sum: '0.00' });
    expect(
      await prisma.auditLog.count({
        where: { action: 'PAYMENT_COMPLETED', entityId: record.id },
      }),
    ).toBe(1);
  });

  it('refuses insufficient funds, changes no balance and records a FAILED payment', async () => {
    const customer = await createCustomer('1000.00');
    const merchant = await createMerchant();

    const response = await pay(customer.token, {
      toWalletNumber: merchant.mobile,
      amount: '1800.00',
    }).expect(422);

    expect(response.body.code).toBe('INSUFFICIENT_BALANCE');
    expect(await balanceOf(customer.walletId)).toBe('1000.00');
    expect(await balanceOf(merchant.walletId)).toBe('0.00');
    expect(await paymentRows(customer.walletId)).toEqual([
      expect.objectContaining({ status: 'FAILED' }),
    ]);
    // The merchant sees only the FAILED attempt, never a COMPLETED payment.
    expect(await paymentsOf(await tokenFor(merchant.id))).toEqual([
      expect.objectContaining({ status: 'FAILED' }),
    ]);
  });

  it.each([UserStatus.INACTIVE, UserStatus.PENDING])(
    'refuses a %s merchant with RECIPIENT_INACTIVE and changes no balance',
    async (status) => {
      const customer = await createCustomer('1000.00');
      const merchant = await createMerchant(status);

      const response = await pay(customer.token, {
        toWalletNumber: merchant.mobile,
        amount: '500.00',
      }).expect(422);

      expect(response.body.code).toBe('RECIPIENT_INACTIVE');
      expect(await balanceOf(customer.walletId)).toBe('1000.00');
      if (merchant.walletId) {
        expect(await balanceOf(merchant.walletId)).toBe('0.00');
      }
    },
  );

  it('refuses a merchant deactivated by the admin', async () => {
    const customer = await createCustomer('1000.00');
    const merchant = await createMerchant();
    await http()
      .post(`/api/v1/admin/users/${merchant.id}/deactivate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Closed shop' })
      .expect(200);

    const response = await pay(customer.token, {
      toWalletNumber: merchant.mobile,
      amount: '500.00',
    }).expect(422);

    expect(response.body.code).toBe('RECIPIENT_INACTIVE');
    expect(await balanceOf(customer.walletId)).toBe('1000.00');
    expect(await balanceOf(merchant.walletId)).toBe('0.00');
  });

  it.each([
    ['a customer', UserRole.CUSTOMER],
    ['an agent', UserRole.AGENT],
  ])('refuses to pay %s with INVALID_RECIPIENT', async (_, role) => {
    const customer = await createCustomer('1000.00');
    const recipient = await createAccount(role);

    const response = await pay(customer.token, {
      toWalletNumber: recipient.mobile,
      amount: '500.00',
    }).expect(422);

    expect(response.body.code).toBe('INVALID_RECIPIENT');
    expect(await balanceOf(customer.walletId)).toBe('1000.00');
    expect(await balanceOf(recipient.walletId)).toBe('0.00');
  });

  it.each([
    ['zero', '0', 'AMOUNT_INVALID'],
    ['zero with decimals', '0.00', 'AMOUNT_INVALID'],
    ['negative', '-50', 'AMOUNT_INVALID'],
    ['missing', undefined, 'AMOUNT_INVALID'],
    ['not a number', 'abc', 'AMOUNT_INVALID'],
    ['a JSON number', 500, 'AMOUNT_INVALID'],
    ['three decimals', '10.005', 'AMOUNT_INVALID'],
    ['below the minimum', '9.99', 'AMOUNT_BELOW_MIN'],
    ['above the maximum', '25000.01', 'AMOUNT_ABOVE_MAX'],
  ])('refuses a %s amount', async (_, amount, code) => {
    const customer = await createCustomer('1000.00');
    const merchant = await createMerchant();

    const response = await pay(customer.token, {
      toWalletNumber: merchant.mobile,
      amount,
    }).expect(422);

    expect(response.body.code).toBe(code);
    expect(await balanceOf(customer.walletId)).toBe('1000.00');
    expect(await balanceOf(merchant.walletId)).toBe('0.00');
    expect(await paymentRows(customer.walletId)).toEqual([]);
  });

  it('pays once for a retried request with the same Idempotency-Key', async () => {
    const customer = await createCustomer('2000.00');
    const merchant = await createMerchant();
    const key = randomUUID();
    const body = { toWalletNumber: merchant.mobile, amount: '1200.00' };

    const first = await pay(customer.token, body, key).expect(201);
    const again = await pay(customer.token, body, key).expect(201);
    const parallel = await Promise.all([
      pay(customer.token, body, key),
      pay(customer.token, body, key),
    ]);

    expect(again.body).toEqual(first.body);
    for (const response of parallel) {
      expect(response.status).toBe(201);
      expect(response.body.reference).toBe(first.body.reference);
    }
    expect(await balanceOf(customer.walletId)).toBe('800.00');
    expect(await balanceOf(merchant.walletId)).toBe('1200.00');
    expect(await paymentRows(customer.walletId)).toEqual([
      { reference: first.body.reference, status: 'COMPLETED' },
    ]);

    const reused = await pay(
      customer.token,
      { ...body, amount: '500.00' },
      key,
    ).expect(422);
    expect(reused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await balanceOf(customer.walletId)).toBe('800.00');
  });

  it('lets only one of two simultaneous payments spend the balance', async () => {
    const customer = await createCustomer('1000.00');
    const merchant = await createMerchant();
    const body = { toWalletNumber: merchant.mobile, amount: '900.00' };

    const responses = await Promise.all([
      pay(customer.token, body),
      pay(customer.token, body),
    ]);

    expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      201, 422,
    ]);
    expect(await balanceOf(customer.walletId)).toBe('100.00');
    expect(await balanceOf(merchant.walletId)).toBe('900.00');
  });

  it('refuses other roles and a missing Idempotency-Key', async () => {
    const customer = await createCustomer('1000.00');
    const merchant = await createMerchant();
    const body = { toWalletNumber: merchant.mobile, amount: '500.00' };

    for (const role of [UserRole.AGENT, UserRole.MERCHANT, UserRole.ADMIN]) {
      const other = await createAccount(role);
      const forbidden = await pay(await tokenFor(other.id), body).expect(403);
      expect(forbidden.body.code).toBe('FORBIDDEN_ROLE');
    }
    await http()
      .post('/api/v1/transactions/payment')
      .set('Idempotency-Key', randomUUID())
      .send(body)
      .expect(401);
    const noKey = await pay(customer.token, body, null).expect(400);
    expect(noKey.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect(await balanceOf(customer.walletId)).toBe('1000.00');
  });

  it('leaves every payment balanced and every FAILED payment without ledger entries', async () => {
    const unbalanced = await prisma.$queryRaw<{ reference: string }[]>`
      SELECT t.reference
      FROM transactions t
      LEFT JOIN ledger_entries l ON l.transaction_id = t.id
      WHERE t.type = 'PAYMENT'
      GROUP BY t.id, t.reference, t.status
      HAVING COALESCE(sum(l.amount), 0) <> 0
          OR count(l.*) <> CASE WHEN t.status = 'COMPLETED' THEN 2 ELSE 0 END`;
    expect(unbalanced).toEqual([]);
  });
});
