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

// FR-ADM-07, BR-16, BR-11 against real PostgreSQL (no mocks), after
// migrations and seed/seed.sql. Skipped unless RUN_DB_E2E=true. Each real
// action below must leave exactly one readable row in the audit trail.
const describeWithDb =
  process.env.RUN_DB_E2E === 'true' ? describe : describe.skip;

const PASSWORD = 'Str0ng!Pass-audit';
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const uniqueMobile = () => `019${randomInt(10_000_000, 99_999_999)}`;
const uniqueEmail = (label: string) =>
  `audit-${label}-${Date.now()}-${randomInt(100_000)}@example.test`;
// A word no other suite uses, so name filters find only this run's rows.
const tag = `Zq${randomInt(100_000, 999_999)}`;
const dhakaDay = (offsetDays = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(
    new Date(Date.now() + offsetDays * 86_400_000),
  );

interface AuditItem {
  id: string;
  createdAt: string;
  action: string;
  actor: { id: string; fullName: string; role: string } | null;
  entity: {
    type: string;
    id: string;
    label: string;
    user: { id: string; fullName: string; mobile: string } | null;
    reference: string | null;
  };
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  ipAddress: string | null;
  requestId: string;
}

describeWithDb('FR-ADM-07 audit trail against PostgreSQL', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminId: string;
  let adminName: string;
  let adminToken: string;

  const http = () => request(app.getHttpServer());
  const asAdmin = (method: 'get' | 'post', path: string) =>
    http()
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${adminToken}`);
  const audit = async (query: Record<string, string>) => {
    const response = await asAdmin(
      'get',
      `/admin/audit-logs?${new URLSearchParams(query).toString()}`,
    ).expect(200);
    return response.body as {
      items: AuditItem[];
      page: number;
      size: number;
      total: number;
      totalPages: number;
    };
  };
  const rowsAbout = async (entityId: string) =>
    // User and transaction IDs come from separate sequences and overlap, so
    // count only the rows about this user.
    prisma.auditLog.count({
      where: { entityType: 'USER', entityId: BigInt(entityId) },
    });

  async function register(label: string) {
    const response = await http()
      .post('/api/v1/auth/register')
      .send({
        fullName: `${tag} ${label}`,
        mobile: uniqueMobile(),
        email: uniqueEmail(label),
        password: PASSWORD,
        role: 'CUSTOMER',
      })
      .expect(201);
    return response.body as { id: string; mobile: string; email: string };
  }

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
    adminName = `${tag} Auditor`;
    const admin = await prisma.user.create({
      data: {
        fullName: adminName,
        mobile: uniqueMobile(),
        email,
        passwordHash: await hashPassword(PASSWORD),
        role: UserRole.ADMIN,
        status: UserStatus.ACTIVE,
      },
    });
    adminId = admin.id.toString();
    const login = await http()
      .post('/api/v1/auth/login')
      .send({ identifier: email, password: PASSWORD })
      .expect(200);
    adminToken = login.body.accessToken as string;
  });

  afterAll(async () => {
    await app.close();
  });

  it('records a self-registration, then its activation at the top of the trail', async () => {
    const customer = await register('Rahim');

    const [registered] = (await audit({ entity: customer.id })).items;
    expect(registered).toMatchObject({
      action: 'ACCOUNT_REGISTERED',
      actor: { id: customer.id, role: 'CUSTOMER' },
      entity: { type: 'USER', id: customer.id },
      before: null,
      after: { status: 'PENDING', role: 'CUSTOMER', mobile: customer.mobile },
    });
    expect(JSON.stringify(registered)).not.toMatch(/password|argon2/i);
    expect(registered.requestId).toMatch(UUID);

    const activated = await asAdmin(
      'post',
      `/admin/users/${customer.id}/activate`,
    ).expect(200);

    const page = await audit({ entity: `${tag} Rahim` });
    expect(page.total).toBe(2);
    // Newest first, with a readable actor and entity.
    expect(page.items[0]).toMatchObject({
      action: 'ACCOUNT_ACTIVATED',
      actor: { id: adminId, fullName: adminName, role: 'ADMIN' },
      entity: {
        type: 'USER',
        id: customer.id,
        label: `${tag} Rahim · ${customer.mobile}`,
        user: { id: customer.id, fullName: `${tag} Rahim` },
      },
      before: { status: 'PENDING' },
      after: { status: 'ACTIVE' },
    });
    expect(page.items[0].after?.walletId).toEqual(expect.any(String));
    // The X-Request-Id the admin got back is the one in the audit row.
    expect(page.items[0].requestId).toBe(activated.headers['x-request-id']);
    expect(page.items[0].ipAddress).not.toBeNull();
    expect(new Date(page.items[0].createdAt).getTime()).toBeGreaterThanOrEqual(
      new Date(page.items[1].createdAt).getTime(),
    );
  });

  it('records deactivation with its reason and reactivation, one row each', async () => {
    const customer = await register('Karim');
    await asAdmin('post', `/admin/users/${customer.id}/activate`).expect(200);
    await asAdmin('post', `/admin/users/${customer.id}/deactivate`)
      .send({ reason: 'Suspicious activity' })
      .expect(200);
    await asAdmin('post', `/admin/users/${customer.id}/reactivate`).expect(200);

    const { items } = await audit({ entity: customer.id, entityType: 'USER' });
    expect(items.map((item) => item.action)).toEqual([
      'ACCOUNT_REACTIVATED',
      'ACCOUNT_DEACTIVATED',
      'ACCOUNT_ACTIVATED',
      'ACCOUNT_REGISTERED',
    ]);
    expect(items[1]).toMatchObject({
      before: { status: 'ACTIVE' },
      after: { status: 'INACTIVE', statusReason: 'Suspicious activity' },
    });
    expect(items[0]).toMatchObject({
      before: { status: 'INACTIVE' },
      after: { status: 'ACTIVE' },
    });
    expect(await rowsAbout(customer.id)).toBe(4);
  });

  it('records agent creation and a fund allocation against its transaction', async () => {
    const created = await asAdmin('post', '/admin/agents')
      .send({
        fullName: `${tag} Agent`,
        mobile: uniqueMobile(),
        email: uniqueEmail('agent'),
        password: PASSWORD,
      })
      .expect(201);
    const agentId = created.body.id as string;

    const allocation = await asAdmin('post', '/admin/allocations')
      .set('Idempotency-Key', randomUUID())
      .send({ agentId, amount: '2500.00', note: 'Audit float' })
      .expect(201);
    const reference = allocation.body.reference as string;

    const [agentRow] = (
      await audit({ action: 'AGENT_CREATED', entity: agentId })
    ).items;
    expect(agentRow).toMatchObject({
      actor: { id: adminId },
      before: null,
      after: { fullName: `${tag} Agent`, role: 'AGENT', status: 'ACTIVE' },
    });
    expect(JSON.stringify(agentRow)).not.toMatch(/password|argon2/i);

    // Found by the transaction reference, and by the agent's name.
    for (const entity of [reference, `${tag} Agent`]) {
      const { items } = await audit({ action: 'FUND_ALLOCATED', entity });
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        actor: { id: adminId },
        entity: {
          type: 'TRANSACTION',
          label: reference,
          reference,
          user: { id: agentId, fullName: `${tag} Agent` },
        },
        before: { agentWalletBalance: '0.00' },
        after: {
          agentWalletBalance: '2500.00',
          reference,
          amount: '2500.00',
          note: 'Audit float',
        },
      });
    }
  });

  it('records an automatic lockout with no actor, found by "system"', async () => {
    const customer = await register('Locked');
    await asAdmin('post', `/admin/users/${customer.id}/activate`).expect(200);

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await http()
        .post('/api/v1/auth/login')
        .send({ identifier: customer.mobile, password: 'Wrong!Pass-1' })
        .expect(401);
    }

    const { items } = await audit({
      actor: 'system',
      action: 'ACCOUNT_LOCKED',
      entity: customer.id,
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      actor: null,
      entity: { type: 'USER', id: customer.id },
      before: { lockedUntil: null },
      after: { failedLogins: 5 },
    });
  });

  it('filters by actor name, action and Dhaka date range', async () => {
    const mine = await audit({ actor: adminName });
    expect(mine.total).toBeGreaterThanOrEqual(7);
    expect(mine.items.every((item) => item.actor?.id === adminId)).toBe(true);

    const byId = await audit({ actor: adminId, action: 'ACCOUNT_ACTIVATED' });
    expect(byId.total).toBe(3);

    const today = await audit({
      actor: adminName,
      from: dhakaDay(),
      to: dhakaDay(),
    });
    expect(today.total).toBe(mine.total);

    const yesterday = await audit({
      actor: adminName,
      from: dhakaDay(-1),
      to: dhakaDay(-1),
    });
    expect(yesterday.total).toBe(0);
  });

  it('pages the results, newest first', async () => {
    const all = await audit({ actor: adminName });
    const first = await audit({ actor: adminName, page: '1', size: '2' });
    const second = await audit({ actor: adminName, page: '2', size: '2' });

    expect(first).toMatchObject({
      page: 1,
      size: 2,
      total: all.total,
      totalPages: Math.ceil(all.total / 2),
    });
    expect([...first.items, ...second.items].map((item) => item.id)).toEqual(
      all.items.slice(0, 4).map((item) => item.id),
    );
  });

  it.each([
    [{ action: 'DROP_TABLE' }, 'VALIDATION_FAILED'],
    [{ size: '101' }, 'VALIDATION_FAILED'],
    [{ from: '2026-02-30' }, 'VALIDATION_FAILED'],
    [{ from: '2024-01-01', to: '2025-01-01' }, 'RANGE_TOO_LONG'],
  ])('answers 422 for %p', async (query, code) => {
    const response = await asAdmin(
      'get',
      `/admin/audit-logs?${new URLSearchParams(query).toString()}`,
    ).expect(422);
    expect(response.body.code).toBe(code);
  });

  it('matches a partial mobile from its start', async () => {
    const customer = await register('Mobile');
    const prefix = customer.mobile.slice(0, 8);

    const { items } = await audit({ entity: prefix });
    expect(items.map((item) => item.entity.id)).toContain(customer.id);
    expect(
      (await audit({ entity: customer.mobile.slice(3) })).items,
    ).not.toContainEqual(
      expect.objectContaining({
        entity: expect.objectContaining({ id: customer.id }),
      }),
    );
  });

  it('treats filter text literally, not as a SQL pattern', async () => {
    expect((await audit({ entity: '%' })).total).toBe(0);
    expect((await audit({ actor: "' OR 1=1 --" })).total).toBe(0);
  });

  it('is for admins only (403 FORBIDDEN_ROLE)', async () => {
    const customer = await register('Viewer');
    await asAdmin('post', `/admin/users/${customer.id}/activate`).expect(200);
    const login = await http()
      .post('/api/v1/auth/login')
      .send({ identifier: customer.email, password: PASSWORD })
      .expect(200);

    const response = await http()
      .get('/api/v1/admin/audit-logs')
      .set('Authorization', `Bearer ${login.body.accessToken as string}`)
      .expect(403);
    expect(response.body.code).toBe('FORBIDDEN_ROLE');
    await http().get('/api/v1/admin/audit-logs').expect(401);
  });

  // BR-11: the application role can only add audit rows.
  it('cannot change or delete an audit row', async () => {
    const [latest] = (await audit({ actor: adminName, size: '1' })).items;

    await expect(
      prisma.$executeRaw`UPDATE audit_logs SET action = 'X' WHERE id = ${BigInt(latest.id)}`,
    ).rejects.toThrow(/permission denied/i);
    await expect(
      prisma.$executeRaw`DELETE FROM audit_logs WHERE id = ${BigInt(latest.id)}`,
    ).rejects.toThrow(/permission denied/i);
  });
});
