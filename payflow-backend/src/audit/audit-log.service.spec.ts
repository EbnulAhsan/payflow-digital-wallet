import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createValidationPipe } from '../common/validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogController } from './audit-log.controller';
import { ListAuditLogsQueryDto } from './audit-log.dto';
import {
  AuditLogService,
  containsPattern,
  prefixPattern,
} from './audit-log.service';

const row = {
  id: '41',
  createdAt: new Date('2026-12-09T04:30:00Z'),
  action: 'ACCOUNT_ACTIVATED',
  entityType: 'USER',
  entityId: '7',
  before: { status: 'PENDING' },
  after: { status: 'ACTIVE', walletId: '5' },
  ipAddress: '203.0.113.7',
  requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
  actorId: '4',
  actorName: 'Admin User',
  actorMobile: '01711000004',
  actorRole: 'ADMIN',
  targetId: '7',
  targetName: 'Rahim Uddin',
  targetMobile: '01711000007',
  reference: null,
};

function setup(rows: unknown[] = [row], total = rows.length) {
  const queryRaw = jest
    .fn()
    .mockResolvedValueOnce([{ total }])
    .mockResolvedValueOnce(rows);
  const service = new AuditLogService({
    $queryRaw: queryRaw,
  } as unknown as PrismaService);
  return { service, queryRaw };
}

const query = (values: Partial<ListAuditLogsQueryDto> = {}) =>
  ({ page: 1, size: 20, ...values }) as ListAuditLogsQueryDto;

// The SQL text and bound values of the n-th $queryRaw call.
function sqlOf(queryRaw: jest.Mock, call: number) {
  const [strings, ...values] = queryRaw.mock.calls[call] as [
    TemplateStringsArray,
    ...unknown[],
  ];
  // Prisma.sql flattens the nested fragments into one statement.
  const sql = Prisma.sql(strings, ...values);
  return { text: sql.sql.replace(/\s+/g, ' '), values: sql.values };
}

describe('AuditLogService.list (FR-ADM-07)', () => {
  it('returns readable rows, newest first, with paging', async () => {
    const { service, queryRaw } = setup([row], 41);

    const page = await service.list(query({ page: 3, size: 20 }));

    expect(page).toEqual({
      items: [
        {
          id: '41',
          createdAt: '2026-12-09T04:30:00.000Z',
          action: 'ACCOUNT_ACTIVATED',
          actor: {
            id: '4',
            fullName: 'Admin User',
            mobile: '01711000004',
            role: 'ADMIN',
          },
          entity: {
            type: 'USER',
            id: '7',
            label: 'Rahim Uddin · 01711000007',
            user: { id: '7', fullName: 'Rahim Uddin', mobile: '01711000007' },
            reference: null,
          },
          before: { status: 'PENDING' },
          after: { status: 'ACTIVE', walletId: '5' },
          ipAddress: '203.0.113.7',
          requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
        },
      ],
      page: 3,
      size: 20,
      total: 41,
      totalPages: 3,
    });
    const { text, values } = sqlOf(queryRaw, 1);
    expect(text).toContain('ORDER BY a.created_at DESC, a.id DESC');
    expect(text).not.toContain('WHERE');
    expect(values.slice(-2)).toEqual([20, 40]);
  });

  it('labels transactions by reference and cash-outs by number, and keeps system rows actorless', async () => {
    const { service } = setup([
      {
        ...row,
        action: 'FUND_ALLOCATED',
        entityType: 'TRANSACTION',
        entityId: '12',
        reference: 'PF-20261209-AB12CD34',
      },
      {
        ...row,
        action: 'CASHOUT_CANCELLED',
        entityType: 'CASHOUT_REQUEST',
        entityId: '3',
      },
      {
        ...row,
        action: 'ACCOUNT_LOCKED',
        actorId: null,
        actorName: null,
        actorMobile: null,
        actorRole: null,
        ipAddress: null,
      },
      { ...row, targetId: null, targetName: null, targetMobile: null },
    ]);

    const { items } = await service.list(query());

    expect(items.map((item) => item.entity.label)).toEqual([
      'PF-20261209-AB12CD34',
      'Cash-out #3',
      'Rahim Uddin · 01711000007',
      'USER #7',
    ]);
    expect(items[2].actor).toBeNull();
    expect(items[3].entity.user).toBeNull();
  });

  it('filters by actor, action, entity type, entity and Dhaka dates', async () => {
    const { service, queryRaw } = setup([]);

    await service.list(
      query({
        actor: 'Admin',
        action: 'FUND_ALLOCATED',
        entityType: 'TRANSACTION',
        entity: 'Rahim',
        from: '2026-12-01',
        to: '2026-12-09',
      }),
    );

    for (const call of [0, 1]) {
      const { text, values } = sqlOf(queryRaw, call);
      expect(text).toContain(
        '(actor.mobile LIKE ? OR actor.full_name ILIKE ?)',
      );
      expect(text).toContain('a.action = ?');
      expect(text).toContain('a.entity_type = ?');
      expect(text).toContain(
        '(target.mobile LIKE ? OR target.full_name ILIKE ? OR et.reference ILIKE ?)',
      );
      // Text is never compared with an ID.
      expect(text).not.toContain('::text = ?');
      expect(text).toContain("AT TIME ZONE 'Asia/Dhaka'");
      expect(text).not.toContain('a.actor_id IS NULL');
      expect(values).toEqual(
        expect.arrayContaining([
          '%Admin%',
          'Admin%',
          'FUND_ALLOCATED',
          'TRANSACTION',
          'Rahim%',
          '%Rahim%',
          '2026-12-01',
          '2026-12-09',
        ]),
      );
    }
  });

  it('takes digits as an exact ID or the start of a mobile only', async () => {
    const { service, queryRaw } = setup([]);

    await service.list(query({ actor: '45', entity: '01711' }));

    const { text, values } = sqlOf(queryRaw, 0);
    expect(text).toContain('(actor.mobile LIKE ? OR a.actor_id::text = ?)');
    expect(text).toContain('(target.mobile LIKE ? OR a.entity_id::text = ?)');
    expect(text).not.toContain('full_name');
    expect(text).not.toContain('reference ILIKE');
    expect(values).toEqual(['45%', '45', '01711%', '01711']);
  });

  it('finds actorless rows when the actor filter is "system"', async () => {
    const { service, queryRaw } = setup([]);

    await service.list(query({ actor: 'System' }));

    expect(sqlOf(queryRaw, 0).text).toContain('a.actor_id IS NULL');
  });

  it('answers RANGE_TOO_LONG before querying', async () => {
    const { service, queryRaw } = setup([]);

    await expect(
      service.list(query({ from: '2024-01-01', to: '2025-01-01' })),
    ).rejects.toMatchObject({
      response: { code: 'RANGE_TOO_LONG' },
    });
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('copes with an empty count result', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const service = new AuditLogService({
      $queryRaw: queryRaw,
    } as unknown as PrismaService);

    await expect(service.list(query())).resolves.toMatchObject({
      items: [],
      total: 0,
      totalPages: 0,
    });
  });
});

describe('containsPattern and prefixPattern', () => {
  it('match the text literally inside LIKE', () => {
    expect(containsPattern('50%_off\\')).toBe('%50\\%\\_off\\\\%');
    expect(prefixPattern('017_1')).toBe('017\\_1%');
  });
});

describe('AuditLogController', () => {
  it('lists through the service', async () => {
    const list = jest.fn().mockResolvedValue({ items: [] });
    const controller = new AuditLogController({
      list,
    } as unknown as AuditLogService);

    await controller.list(query({ action: 'AGENT_CREATED' }));

    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AGENT_CREATED' }),
    );
  });
});

describe('ListAuditLogsQueryDto', () => {
  const pipe = createValidationPipe();
  const parse = (value: Record<string, unknown>) =>
    pipe.transform(value, {
      type: 'query',
      metatype: ListAuditLogsQueryDto,
    }) as Promise<ListAuditLogsQueryDto>;

  it('defaults the page, trims text and drops empty filters', async () => {
    await expect(
      parse({ actor: '  Admin ', entity: '   ', action: '' }),
    ).resolves.toEqual(
      expect.objectContaining({ actor: 'Admin', page: 1, size: 20 }),
    );
    const parsed = await parse({ entity: '  ' });
    expect(parsed.entity).toBeUndefined();
  });

  it('accepts a known action and entity type, and paging as strings', async () => {
    await expect(
      parse({
        action: 'FUND_ALLOCATED',
        entityType: 'TRANSACTION',
        page: '2',
        size: '100',
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        action: 'FUND_ALLOCATED',
        entityType: 'TRANSACTION',
        page: 2,
        size: 100,
      }),
    );
  });

  it.each([
    [{ action: 'DROP_TABLE' }, 'action'],
    [{ entityType: 'WALLET' }, 'entityType'],
    [{ from: '09-12-2026' }, 'from'],
    [{ size: '101' }, 'size'],
    [{ page: '0' }, 'page'],
    [{ actor: 'x'.repeat(101) }, 'actor'],
    [{ unknown: 'x' }, 'unknown'],
  ])('answers 422 for %p', async (value, field) => {
    const error = (await parse(value).catch(
      (e: unknown) => e,
    )) as HttpException;
    expect(error.getStatus()).toBe(422);
    expect(JSON.stringify(error.getResponse())).toContain(`${field}`);
  });
});
