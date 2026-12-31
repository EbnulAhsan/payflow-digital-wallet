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

const describeWithDb =
  process.env.RUN_DB_E2E === 'true' ? describe : describe.skip;

const PASSWORD = 'Str0ng!Pass-sendmoney';
const uniqueMobile = () => `017${randomInt(10_000_000, 99_999_999)}`;
const uniqueEmail = (label: string) =>
  `send-${label}-${Date.now()}-${randomInt(100_000)}@example.test`;

describeWithDb('WAL-20 send money against PostgreSQL', () => {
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

  async function fundCustomer(amount: string) {
    const agent = await createAccount(UserRole.AGENT);
    await http()
      .post('/api/v1/admin/allocations')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ agentId: agent.id.toString(), amount, note: 'Test float' })
      .expect(201);
    const agentToken = await login(agent.email);
    const customer = await createAccount(UserRole.CUSTOMER);
    await http()
      .post('/api/v1/transactions/cash-in')
      .set('Authorization', `Bearer ${agentToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ toWalletNumber: customer.mobile, amount })
      .expect(201);
    return customer;
  }

  const send = (
    token: string,
    body: object,
    key: string | null = randomUUID(),
  ) => {
    const call = http()
      .post('/api/v1/transactions/send')
      .set('Authorization', `Bearer ${token}`);
    return (key === null ? call : call.set('Idempotency-Key', key)).send(body);
  };

  /** COMPLETED transactions into a wallet: a replay must not add one. */
  const completedTo = async (walletId?: bigint) =>
    Number(
      (
        await prisma.$queryRaw<{ count: bigint }[]>`
          SELECT count(*) AS count FROM transactions
          WHERE to_wallet_id = ${walletId!} AND status = 'COMPLETED'`
      )[0].count,
    );

  const balanceOf = async (walletId?: bigint) =>
    (
      await prisma.wallet.findUniqueOrThrow({ where: { id: walletId! } })
    ).balance.toFixed(2);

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

  it('transfers 3,000 from an 8,000 balance once, with one shared reference', async () => {
    const sender = await fundCustomer('8000.00');
    const recipient = await createAccount(UserRole.CUSTOMER);
    const senderToken = await login(sender.email);
    const recipientToken = await login(recipient.email);
    const key = randomUUID();
    const body = {
      toWalletNumber: recipient.mobile,
      amount: '3000.00',
      note: 'Rent share',
    };

    const first = await send(senderToken, body, key).expect(201);
    const replay = await send(senderToken, body, key).expect(201);

    expect(replay.body).toEqual(first.body);
    expect(first.body).toMatchObject({
      type: 'SEND_MONEY',
      status: 'COMPLETED',
      amount: '3000.00',
      balanceAfter: '5000.00',
      note: 'Rent share',
      from: { walletNumber: sender.mobile },
      to: { walletNumber: recipient.mobile },
    });
    expect(first.body.reference).toMatch(/^PF-\d{8}-[A-Z0-9]{8}$/);
    expect(await balanceOf(sender.walletId)).toBe('5000.00');
    expect(await balanceOf(recipient.walletId)).toBe('3000.00');

    const reference = first.body.reference as string;
    for (const token of [senderToken, recipientToken]) {
      const history = await http()
        .get('/api/v1/transactions?type=SEND_MONEY')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(history.body.items).toContainEqual(
        expect.objectContaining({ reference, status: 'COMPLETED' }),
      );
    }

    const entries = await prisma.$queryRaw<
      { amount: string; balanceAfter: string }[]
    >`
      SELECT le.amount::text AS amount,
             le.balance_after::text AS "balanceAfter"
      FROM ledger_entries le
      JOIN transactions t ON t.id = le.transaction_id
      WHERE t.reference = ${reference}
      ORDER BY le.wallet_id`;
    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.amount).sort()).toEqual([
      '-3000.00',
      '3000.00',
    ]);
    const [transaction] = await prisma.$queryRaw<{ id: bigint }[]>`
      SELECT id FROM transactions WHERE reference = ${reference}`;
    expect(
      await prisma.auditLog.count({
        where: {
          action: 'SEND_MONEY_COMPLETED',
          entityId: transaction.id,
        },
      }),
    ).toBe(1);
  });

  it('rejects self, non-customer and inactive recipients without changing balances', async () => {
    const sender = await fundCustomer('100.00');
    const senderToken = await login(sender.email);
    const inactive = await createAccount(
      UserRole.CUSTOMER,
      UserStatus.INACTIVE,
    );
    const agent = await createAccount(UserRole.AGENT);

    const self = await send(senderToken, {
      toWalletNumber: sender.mobile,
      amount: '20.00',
    }).expect(422);
    expect(self.body.code).toBe('SELF_TRANSFER');

    const wrongRole = await send(senderToken, {
      toWalletNumber: agent.mobile,
      amount: '20.00',
    }).expect(422);
    expect(wrongRole.body.code).toBe('INVALID_RECIPIENT');

    const inactiveRecipient = await send(senderToken, {
      toWalletNumber: inactive.mobile,
      amount: '20.00',
    }).expect(422);
    expect(inactiveRecipient.body.code).toBe('RECIPIENT_INACTIVE');

    expect(await balanceOf(sender.walletId)).toBe('100.00');
    expect(await balanceOf(inactive.walletId)).toBe('0.00');
  });

  it('returns insufficient balance and rolls back both wallet balances', async () => {
    const sender = await fundCustomer('100.00');
    const recipient = await createAccount(UserRole.CUSTOMER);
    const senderToken = await login(sender.email);

    const response = await send(senderToken, {
      toWalletNumber: recipient.mobile,
      amount: '200.00',
    }).expect(422);

    expect(response.body.code).toBe('INSUFFICIENT_BALANCE');
    expect(await balanceOf(sender.walletId)).toBe('100.00');
    expect(await balanceOf(recipient.walletId)).toBe('0.00');
  });

  it('allows only one of two simultaneous 900 sends from 1,000', async () => {
    const sender = await fundCustomer('1000.00');
    const firstRecipient = await createAccount(UserRole.CUSTOMER);
    const secondRecipient = await createAccount(UserRole.CUSTOMER);
    const senderToken = await login(sender.email);

    const responses = await Promise.all([
      send(senderToken, {
        toWalletNumber: firstRecipient.mobile,
        amount: '900.00',
      }),
      send(senderToken, {
        toWalletNumber: secondRecipient.mobile,
        amount: '900.00',
      }),
    ]);

    expect(
      responses
        .map((response) => response.status)
        .sort((left, right) => left - right),
    ).toEqual([201, 422]);
    expect(await balanceOf(sender.walletId)).toBe('100.00');
    const firstBalance = await balanceOf(firstRecipient.walletId);
    const secondBalance = await balanceOf(secondRecipient.walletId);
    expect(
      BigInt(firstBalance.replace('.', '')) +
        BigInt(secondBalance.replace('.', '')),
    ).toBe(90_000n);
  });

  describe('idempotency (FR-TXN-09, BR-09, WAL-23)', () => {
    // One sender for the whole block, with a signed token instead of a
    // login: logins are rate limited to 10 a minute (NFR-SEC).
    let sender: Awaited<ReturnType<typeof createAccount>>;
    let senderToken: string;
    const poisha = (amount: string) => BigInt(amount.replace('.', ''));
    const debited = async (before: string) =>
      poisha(before) - poisha(await balanceOf(sender.walletId));

    beforeAll(async () => {
      const agent = await createAccount(UserRole.AGENT);
      await http()
        .post('/api/v1/admin/allocations')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          agentId: agent.id.toString(),
          amount: '20000.00',
          note: 'Test float',
        })
        .expect(201);
      sender = await createAccount(UserRole.CUSTOMER);
      await http()
        .post('/api/v1/transactions/cash-in')
        .set('Authorization', `Bearer ${await tokenFor(agent.id)}`)
        .set('Idempotency-Key', randomUUID())
        .send({ toWalletNumber: sender.mobile, amount: '20000.00' })
        .expect(201);
      senderToken = await tokenFor(sender.id);
    });

    it('answers 422 IDEMPOTENCY_KEY_REUSED for the same key with another amount', async () => {
      const recipient = await createAccount(UserRole.CUSTOMER);
      const before = await balanceOf(sender.walletId);
      const key = randomUUID();
      await send(
        senderToken,
        { toWalletNumber: recipient.mobile, amount: '3000.00' },
        key,
      ).expect(201);

      const reused = await send(
        senderToken,
        { toWalletNumber: recipient.mobile, amount: '3500.00' },
        key,
      ).expect(422);

      expect(reused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(await debited(before)).toBe(300_000n);
      expect(await balanceOf(recipient.walletId)).toBe('3000.00');
      expect(await completedTo(recipient.walletId)).toBe(1);
    });

    it('debits once when one key is replayed 5 times (SRS 7)', async () => {
      const recipient = await createAccount(UserRole.CUSTOMER);
      const before = await balanceOf(sender.walletId);
      const key = randomUUID();
      const body = { toWalletNumber: recipient.mobile, amount: '1000.00' };

      const first = await send(senderToken, body, key).expect(201);
      for (let replay = 0; replay < 5; replay += 1) {
        const again = await send(senderToken, body, key).expect(201);
        expect(again.body).toEqual(first.body);
      }

      expect(await debited(before)).toBe(100_000n);
      expect(await balanceOf(recipient.walletId)).toBe('1000.00');
      expect(await completedTo(recipient.walletId)).toBe(1);
    });

    it('processes two simultaneous requests with one key at most once', async () => {
      const recipient = await createAccount(UserRole.CUSTOMER);
      const before = await balanceOf(sender.walletId);
      const key = randomUUID();
      const body = { toWalletNumber: recipient.mobile, amount: '700.00' };

      const statuses = (
        await Promise.all([
          send(senderToken, body, key),
          send(senderToken, body, key),
        ])
      ).map((response) => response.status);

      expect(statuses).toContain(201);
      expect(statuses.every((status) => [201, 409].includes(status))).toBe(
        true,
      );
      expect(await debited(before)).toBe(70_000n);
      expect(await balanceOf(recipient.walletId)).toBe('700.00');
      expect(await completedTo(recipient.walletId)).toBe(1);
    });

    it.each([
      ['missing', null],
      ['not a UUID', 'abc-123'],
    ])(
      'answers 400 IDEMPOTENCY_KEY_REQUIRED when the key is %s',
      async (_label, key) => {
        const recipient = await createAccount(UserRole.CUSTOMER);
        const before = await balanceOf(sender.walletId);

        const response = await send(
          senderToken,
          { toWalletNumber: recipient.mobile, amount: '50.00' },
          key,
        ).expect(400);

        expect(response.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
        expect(await debited(before)).toBe(0n);
        expect(await completedTo(recipient.walletId)).toBe(0);
      },
    );
  });
});
