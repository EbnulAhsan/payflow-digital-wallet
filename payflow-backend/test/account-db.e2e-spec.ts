import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { UserRole, UserStatus } from '@prisma/client';
import { randomInt } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ProblemDetailsFilter } from '../src/common/problem-details.filter';
import { createValidationPipe } from '../src/common/validation.pipe';
import { PrismaService } from '../src/prisma/prisma.service';

process.env.JWT_ACCESS_SECRET ??= 'test-secret-with-at-least-thirty-two-bytes';
process.env.NODE_ENV = 'test';

// GET /me, /wallet and /transactions against the real PostgreSQL database,
// after migrations and seed. Skipped unless RUN_DB_E2E=true because it writes
// rows (all deleted again).
const describeWithDb =
  process.env.RUN_DB_E2E === 'true' ? describe : describe.skip;

describeWithDb('account read endpoints against PostgreSQL', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId: bigint;
  let token: string;
  const mobile = `017${randomInt(10_000_000, 99_999_999)}`;

  const get = (path: string, bearer = token) =>
    request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .set('Authorization', `Bearer ${bearer}`);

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

    const user = await prisma.user.create({
      data: {
        fullName: 'Account Test User',
        mobile,
        email: `account-${Date.now()}@example.test`,
        passwordHash: 'not-a-real-hash',
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        wallet: { create: {} },
      },
    });
    userId = user.id;
    token = await tokenFor(userId);
  }, 60_000);

  afterAll(async () => {
    await prisma.wallet.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } });
    await app.close();
  });

  it('shows a new customer their own name, number, 0.00 and no history', async () => {
    const me = await get('/me').expect(200);
    expect(me.body).toMatchObject({ fullName: 'Account Test User', mobile });

    const wallet = await get('/wallet').expect(200);
    expect(wallet.body).toEqual({ walletNumber: mobile, balance: '0.00' });

    const history = await get('/transactions?page=1&size=5').expect(200);
    expect(history.body).toEqual({
      items: [],
      page: 1,
      size: 5,
      total: 0,
      totalPages: 0,
    });
  });

  it('lists a seeded wallet newest first, with the filter and balance after', async () => {
    const entry = await prisma.$queryRaw<{ userId: bigint }[]>`
      SELECT w.user_id AS "userId"
      FROM ledger_entries le JOIN wallets w ON w.id = le.wallet_id
      JOIN users u ON u.id = w.user_id
      WHERE u.status = 'ACTIVE'
      LIMIT 1`;
    const userId = entry[0].userId;
    // Seeded accounts must set a new password first (must_reset_pw, FR-ADM-03),
    // which would answer 403 here. This test is about reading the ledger, so
    // it treats the user as having done that, and puts the flag back after.
    const { mustResetPw } = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { mustResetPw: true },
    });
    await prisma.user.update({
      where: { id: userId },
      data: { mustResetPw: false },
    });
    try {
      const seeded = await tokenFor(userId);

      const all = await get('/transactions?size=100', seeded).expect(200);
      expect(all.body.total).toBeGreaterThan(0);
      const times = all.body.items.map((item: { createdAt: string }) =>
        Date.parse(item.createdAt),
      );
      expect(times).toEqual([...times].sort((a, b) => b - a));
      expect(all.body.items[0]).toMatchObject({
        amount: expect.stringMatching(/^\d+\.\d{2}$/),
        direction: expect.stringMatching(/^(IN|OUT)$/),
      });

      const type = all.body.items[0].type as string;
      const filtered = await get(`/transactions?type=${type}`, seeded).expect(
        200,
      );
      expect(
        filtered.body.items.every(
          (item: { type: string }) => item.type === type,
        ),
      ).toBe(true);
    } finally {
      await prisma.user.update({
        where: { id: userId },
        data: { mustResetPw },
      });
    }
  });

  it('rejects an invalid page size and a request without a token', async () => {
    await get('/transactions?size=101').expect(422);
    await request(app.getHttpServer()).get('/api/v1/wallet').expect(401);
  });
});
