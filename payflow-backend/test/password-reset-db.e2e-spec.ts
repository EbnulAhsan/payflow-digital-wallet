import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { UserRole, UserStatus } from '@prisma/client';
import { randomInt } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { hashPassword } from '../src/auth/password';
import { ProblemDetailsFilter } from '../src/common/problem-details.filter';
import { createValidationPipe } from '../src/common/validation.pipe';
import { PrismaService } from '../src/prisma/prisma.service';

process.env.JWT_ACCESS_SECRET ??= 'test-secret-with-at-least-thirty-two-bytes';
process.env.NODE_ENV = 'test';

// FR-ADM-03 (QA bug): an admin-created agent must set a new password on first
// login before anything else works. Real PostgreSQL, no mocks; skipped unless
// RUN_DB_E2E=true. Users use @example.test addresses and keep 0.00 wallets,
// so the seed checks still hold.
const describeWithDb =
  process.env.RUN_DB_E2E === 'true' ? describe : describe.skip;

const ADMIN_PASSWORD = 'Str0ng!Pass-reset';
const TEMPORARY = 'Temp0rary9x';
const NEW_PASSWORD = 'MyOwn9Password';

const uniqueMobile = () => `019${randomInt(10_000_000, 99_999_999)}`;
const uniqueEmail = (label: string) =>
  `reset-${label}-${Date.now()}-${randomInt(100_000)}@example.test`;
const refreshCookie = (response: request.Response) =>
  ([] as string[])
    .concat(response.headers['set-cookie'] ?? [])
    .find((cookie) => cookie.startsWith('refresh_token='))
    ?.split(';')[0];

describeWithDb(
  'FR-ADM-03 first-login password reset against PostgreSQL',
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let adminToken: string;

    const http = () => request(app.getHttpServer());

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

      const adminEmail = uniqueEmail('admin');
      await prisma.user.create({
        data: {
          fullName: 'Reset Test Admin',
          mobile: uniqueMobile(),
          email: adminEmail,
          passwordHash: await hashPassword(ADMIN_PASSWORD),
          role: UserRole.ADMIN,
          status: UserStatus.ACTIVE,
        },
      });
      const login = await http()
        .post('/api/v1/auth/login')
        .send({ identifier: adminEmail, password: ADMIN_PASSWORD })
        .expect(200);
      adminToken = login.body.accessToken as string;
    });

    afterAll(async () => {
      await app.close();
    });

    it('forces the new agent to set a password, then lets them in', async () => {
      // 1. Admin creates the agent with a temporary password.
      const agentEmail = uniqueEmail('agent');
      const created = await http()
        .post('/api/v1/admin/agents')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fullName: 'Agent Mirpur',
          mobile: uniqueMobile(),
          email: agentEmail,
          password: TEMPORARY,
        })
        .expect(201);
      expect(created.body).toMatchObject({
        status: 'ACTIVE',
        mustResetPw: true,
        wallet: { balance: '0.00' },
      });
      const agentId = BigInt(created.body.id as string);

      // 2. The agent logs in with it: told at once, in body and token.
      const login = await http()
        .post('/api/v1/auth/login')
        .send({ identifier: agentEmail, password: TEMPORARY })
        .expect(200);
      expect(login.body.user).toMatchObject({
        role: 'AGENT',
        mustResetPw: true,
      });
      const claims = JSON.parse(
        Buffer.from(
          (login.body.accessToken as string).split('.')[1],
          'base64url',
        ).toString(),
      ) as { mustResetPw?: boolean };
      expect(claims.mustResetPw).toBe(true);
      const firstToken = login.body.accessToken as string;
      const firstCookie = refreshCookie(login)!;

      // 3. Everything but the reset flow is closed.
      for (const path of ['/api/v1/wallet', '/api/v1/transactions']) {
        const blocked = await http()
          .get(path)
          .set('Authorization', `Bearer ${firstToken}`)
          .expect(403);
        expect(blocked.headers['content-type']).toContain(
          'application/problem+json',
        );
        expect(blocked.body).toMatchObject({
          status: 403,
          code: 'PASSWORD_RESET_REQUIRED',
          detail: 'You must set a new password before accessing your account.',
        });
      }
      const me = await http()
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${firstToken}`)
        .expect(200);
      expect(me.body).toMatchObject({ role: 'AGENT', mustResetPw: true });

      // 4. Refresh keeps the session but still reports the reset.
      const refreshed = await http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', firstCookie)
        .expect(200);
      expect(refreshed.body.user.mustResetPw).toBe(true);
      const liveCookie = refreshCookie(refreshed)!;

      // 5. The new password is checked before anything changes.
      const wrongCurrent = await http()
        .post('/api/v1/me/password')
        .set('Authorization', `Bearer ${firstToken}`)
        .send({ currentPassword: 'NotTheTemp1', newPassword: NEW_PASSWORD })
        .expect(400);
      expect(wrongCurrent.body.code).toBe('CURRENT_PASSWORD_WRONG');
      const sameAsTemporary = await http()
        .post('/api/v1/me/password')
        .set('Authorization', `Bearer ${firstToken}`)
        .send({ currentPassword: TEMPORARY, newPassword: TEMPORARY })
        .expect(422);
      expect(sameAsTemporary.body.errors[0].message).toMatch(/^newPassword:/);
      for (const weak of ['short1', 'lettersonly', '1234567890']) {
        const response = await http()
          .post('/api/v1/me/password')
          .set('Authorization', `Bearer ${firstToken}`)
          .send({ currentPassword: TEMPORARY, newPassword: weak })
          .expect(422);
        expect(response.body.code).toBe('VALIDATION_FAILED');
      }

      // 6. The agent sets their own password.
      const changed = await http()
        .post('/api/v1/me/password')
        .set('Authorization', `Bearer ${firstToken}`)
        .send({ currentPassword: TEMPORARY, newPassword: NEW_PASSWORD })
        .expect(200);
      expect(changed.body.user).toMatchObject({ mustResetPw: false });
      const newCookie = refreshCookie(changed);
      expect(newCookie).toBeDefined();
      const stored = await prisma.user.findUniqueOrThrow({
        where: { id: agentId },
      });
      expect(stored.mustResetPw).toBe(false);
      expect(stored.passwordHash).toMatch(/^\$argon2id\$/);

      // 7. The wallet opens, with the new token and with the earlier one.
      for (const token of [changed.body.accessToken as string, firstToken]) {
        const wallet = await http()
          .get('/api/v1/wallet')
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        expect(wallet.body.balance).toBe('0.00');
      }

      // 8. Every earlier session is gone; the new one works (FR-AUTH-05).
      await http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', liveCookie)
        .expect(401);
      const renewed = await http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', newCookie!)
        .expect(200);
      expect(renewed.body.user.mustResetPw).toBe(false);

      // 9. The temporary password no longer works; the new one does.
      await http()
        .post('/api/v1/auth/login')
        .send({ identifier: agentEmail, password: TEMPORARY })
        .expect(401);
      const relogin = await http()
        .post('/api/v1/auth/login')
        .send({ identifier: agentEmail, password: NEW_PASSWORD })
        .expect(200);
      expect(relogin.body.user.mustResetPw).toBe(false);

      // 10. BR-16: the change is audited without the password.
      const [audit] = await prisma.auditLog.findMany({
        where: {
          entityType: 'USER',
          entityId: agentId,
          action: 'PASSWORD_CHANGED',
        },
      });
      expect(audit).toMatchObject({
        actorId: agentId,
        beforeData: { mustResetPw: true },
        afterData: expect.objectContaining({ mustResetPw: false }),
      });
      expect(JSON.stringify(audit.afterData)).not.toContain(NEW_PASSWORD);
    });

    it('does not block a user who has no reset pending', async () => {
      const email = uniqueEmail('customer');
      const registered = await http()
        .post('/api/v1/auth/register')
        .send({
          fullName: 'Reset Customer',
          mobile: uniqueMobile(),
          email,
          password: NEW_PASSWORD,
          role: 'CUSTOMER',
        })
        .expect(201);
      await http()
        .post(`/api/v1/admin/users/${registered.body.id as string}/activate`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const login = await http()
        .post('/api/v1/auth/login')
        .send({ identifier: email, password: NEW_PASSWORD })
        .expect(200);

      expect(login.body.user.mustResetPw).toBe(false);
      await http()
        .get('/api/v1/wallet')
        .set('Authorization', `Bearer ${login.body.accessToken as string}`)
        .expect(200);
    });

    // FR-ADM-03 applies to admin-created agents only.
    it.each([UserRole.ADMIN, UserRole.CUSTOMER, UserRole.MERCHANT])(
      'never forces an %s to reset, even with must_reset_pw set',
      async (role) => {
        const email = uniqueEmail(role.toLowerCase());
        await prisma.user.create({
          data: {
            fullName: `Flagged ${role}`,
            mobile: uniqueMobile(),
            email,
            passwordHash: await hashPassword(NEW_PASSWORD),
            role,
            status: UserStatus.ACTIVE,
            mustResetPw: true,
          },
        });
        const login = await http()
          .post('/api/v1/auth/login')
          .send({ identifier: email, password: NEW_PASSWORD })
          .expect(200);
        expect(login.body.user.mustResetPw).toBe(false);
        const token = login.body.accessToken as string;

        const me = await http()
          .get('/api/v1/me')
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        expect(me.body.mustResetPw).toBe(false);

        // The role's own screens answer as usual, never 403.
        const path =
          role === UserRole.ADMIN
            ? '/api/v1/admin/users'
            : '/api/v1/transactions';
        const response = await http()
          .get(path)
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        expect(response.body.code).toBeUndefined();
      },
    );

    it('seeds the reset flag on agents only', async () => {
      const flagged = await prisma.user.findMany({
        where: { email: { endsWith: '@payflow.test' }, mustResetPw: true },
        select: { role: true },
      });
      expect(flagged.every(({ role }) => role === UserRole.AGENT)).toBe(true);
    });

    it('refuses /me/password without a token', async () => {
      const response = await http()
        .post('/api/v1/me/password')
        .send({ currentPassword: TEMPORARY, newPassword: NEW_PASSWORD })
        .expect(401);
      expect(response.body.code).toBe('UNAUTHENTICATED');
    });
  },
);
