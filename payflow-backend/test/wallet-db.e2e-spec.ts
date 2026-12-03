import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { UserRole, UserStatus } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

process.env.JWT_ACCESS_SECRET ??= 'test-secret-with-at-least-thirty-two-bytes';
process.env.NODE_ENV = 'test';

// WAL-13: the wallet rules that the database itself enforces (FR-WAL-01,
// BR-01, SRS Q3: the wallet number is the registered mobile number).
// Runs against the real PostgreSQL database, skipped unless RUN_DB_E2E=true
// because it writes rows. It writes through Prisma only, so no audit_logs row
// points at its users and it can delete everything it created.
const describeWithDb =
  process.env.RUN_DB_E2E === 'true' ? describe : describe.skip;

const uniqueMobile = () => `018${randomInt(10_000_000, 99_999_999)}`;
const uniqueEmail = () =>
  `wal13-${Date.now()}-${randomInt(100_000)}@example.test`;

describeWithDb('WAL-13 wallet rules in PostgreSQL', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const createdUserIds: bigint[] = [];

  async function createActiveUser(role: UserRole = UserRole.CUSTOMER) {
    const user = await prisma.user.create({
      data: {
        fullName: 'WAL-13 Test User',
        mobile: uniqueMobile(),
        email: uniqueEmail(),
        passwordHash: 'not-a-real-hash',
        role,
        status: UserStatus.ACTIVE,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  }, 60_000);

  afterAll(async () => {
    await prisma.wallet.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await app.close();
  });

  it.each([UserRole.CUSTOMER, UserRole.AGENT, UserRole.MERCHANT])(
    'gives a new %s wallet a balance of 0.00 BDT',
    async (role) => {
      const user = await createActiveUser(role);

      const wallet = await prisma.wallet.create({ data: { userId: user.id } });

      expect(wallet.kind).toBe('USER');
      expect(wallet.balance.toFixed(2)).toBe('0.00');
    },
  );

  it('refuses a second wallet for the same account (one wallet per account)', async () => {
    const user = await createActiveUser();
    await prisma.wallet.create({ data: { userId: user.id } });

    await expect(
      prisma.wallet.create({ data: { userId: user.id } }),
    ).rejects.toThrow();

    expect(await prisma.wallet.count({ where: { userId: user.id } })).toBe(1);
  });

  it('refuses a duplicate wallet number, because the mobile number is unique (Q3)', async () => {
    const user = await createActiveUser();

    await expect(
      prisma.user.create({
        data: {
          fullName: 'WAL-13 Duplicate',
          mobile: user.mobile,
          email: uniqueEmail(),
          passwordHash: 'not-a-real-hash',
          role: UserRole.CUSTOMER,
        },
      }),
    ).rejects.toThrow();
  });

  it('refuses to make a balance negative (CHECK constraint, BR-01)', async () => {
    const user = await createActiveUser();
    await prisma.wallet.create({ data: { userId: user.id } });

    await expect(
      prisma.$executeRaw`UPDATE wallets SET balance = -0.01 WHERE user_id = ${user.id}`,
    ).rejects.toThrow(/23514|violates check constraint/i);

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(wallet.balance.toFixed(2)).toBe('0.00');
  });

  it('refuses to create a wallet that starts negative', async () => {
    const user = await createActiveUser();

    await expect(
      prisma.$executeRaw`INSERT INTO wallets (user_id, balance) VALUES (${user.id}, -5.00)`,
    ).rejects.toThrow(/23514|violates check constraint/i);
  });
});
