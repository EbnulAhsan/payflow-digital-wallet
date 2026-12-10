import { Injectable } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { checkRange, dhakaDayConditions } from '../common/dhaka-range';
import { PrismaService } from '../prisma/prisma.service';
import type { AuditAction, AuditEntityType } from './audit';
import type { ListAuditLogsQueryDto } from './audit-log.dto';

export interface AuditActor {
  id: string;
  fullName: string;
  mobile: string;
  role: UserRole;
}

export interface AuditEntity {
  type: AuditEntityType;
  id: string;
  // A readable name: "Rahim Uddin · 01711000001", "PF-20261209-AB12CD34" or
  // "Cash-out #7".
  label: string;
  // The account the row is about: the user itself, an allocation's agent, or
  // a cash-out's customer. Null when that row no longer resolves.
  user: { id: string; fullName: string; mobile: string } | null;
  // Set for TRANSACTION rows.
  reference: string | null;
}

export interface AuditLogItem {
  id: string;
  createdAt: string;
  action: AuditAction;
  // Null for changes the system made itself, such as a login lockout.
  actor: AuditActor | null;
  entity: AuditEntity;
  before: Prisma.JsonValue;
  after: Prisma.JsonValue;
  ipAddress: string | null;
  requestId: string;
}

export interface AuditLogPage {
  items: AuditLogItem[];
  page: number;
  size: number;
  total: number;
  totalPages: number;
}

interface AuditLogRow {
  id: string;
  createdAt: Date;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  before: Prisma.JsonValue;
  after: Prisma.JsonValue;
  ipAddress: string | null;
  requestId: string;
  actorId: string | null;
  actorName: string | null;
  actorMobile: string | null;
  actorRole: UserRole | null;
  targetId: string | null;
  targetName: string | null;
  targetMobile: string | null;
  reference: string | null;
}

// Every audit row with its actor and the account it is about. Each LEFT JOIN
// is keyed on entity_type, so an ID is only ever read from its own table.
const FROM = Prisma.sql`
  FROM audit_logs a
  LEFT JOIN users actor ON actor.id = a.actor_id
  LEFT JOIN transactions et
    ON a.entity_type = 'TRANSACTION' AND et.id = a.entity_id
  LEFT JOIN wallets etw ON etw.id = et.to_wallet_id
  LEFT JOIN cashout_requests ec
    ON a.entity_type = 'CASHOUT_REQUEST' AND ec.id = a.entity_id
  LEFT JOIN users target ON target.id = CASE a.entity_type
    WHEN 'USER' THEN a.entity_id
    WHEN 'TRANSACTION' THEN etw.user_id
    WHEN 'CASHOUT_REQUEST' THEN ec.customer_id
  END`;

const escapeLike = (text: string) =>
  text.replace(/[\\%_]/g, (match) => `\\${match}`);

/** "50%_off" -> "%50\%\_off%": a literal substring for ILIKE. */
export function containsPattern(text: string): string {
  return `%${escapeLike(text)}%`;
}

/** "01711" -> "01711%": a literal prefix for LIKE. */
export function prefixPattern(text: string): string {
  return `${escapeLike(text)}%`;
}

const DIGITS = /^\d+$/;

/**
 * How a free-text filter finds a person. Digits only ("45", "01711") are an
 * exact user ID or the start of a mobile, never part of a name or reference;
 * anything else ("Rahim", "PF-2026") is part of a name, the start of a
 * mobile, or, for entities, part of a transaction reference.
 */
function personMatch(
  text: string,
  idColumn: string,
  user: string,
  referenceColumn?: string,
): Prisma.Sql {
  const id = Prisma.raw(idColumn);
  const fullName = Prisma.raw(`${user}.full_name`);
  const mobile = Prisma.raw(`${user}.mobile`);
  const matches = [Prisma.sql`${mobile} LIKE ${prefixPattern(text)}`];
  if (DIGITS.test(text)) {
    matches.push(Prisma.sql`${id}::text = ${text}`);
  } else {
    const pattern = containsPattern(text);
    matches.push(Prisma.sql`${fullName} ILIKE ${pattern}`);
    if (referenceColumn) {
      matches.push(Prisma.sql`${Prisma.raw(referenceColumn)} ILIKE ${pattern}`);
    }
  }
  return Prisma.join(matches, ' OR ');
}

/**
 * FR-ADM-07: the audit trail, newest first, filtered by actor, action,
 * entity and Dhaka date range. audit_logs is append-only (BR-11); this only
 * reads it.
 */
@Injectable()
export class AuditLogService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListAuditLogsQueryDto): Promise<AuditLogPage> {
    checkRange(query.from, query.to);

    const conditions: Prisma.Sql[] = [];
    if (query.actor) {
      const matches = [personMatch(query.actor, 'a.actor_id', 'actor')];
      // Lockouts and other automatic changes have no actor; the UI calls it
      // "System".
      if (query.actor.toLowerCase() === 'system') {
        matches.push(Prisma.sql`a.actor_id IS NULL`);
      }
      conditions.push(Prisma.sql`(${Prisma.join(matches, ' OR ')})`);
    }
    if (query.action) {
      conditions.push(Prisma.sql`a.action = ${query.action}`);
    }
    if (query.entityType) {
      conditions.push(Prisma.sql`a.entity_type = ${query.entityType}`);
    }
    if (query.entity) {
      conditions.push(
        Prisma.sql`(${personMatch(query.entity, 'a.entity_id', 'target', 'et.reference')})`,
      );
    }
    conditions.push(
      ...dhakaDayConditions('a.created_at', query.from, query.to),
    );
    const where =
      conditions.length > 0
        ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`
        : Prisma.empty;

    const { page, size } = query;
    const [counted, rows] = await Promise.all([
      this.prisma.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total ${FROM} ${where}`,
      this.prisma.$queryRaw<AuditLogRow[]>`
        SELECT a.id::text AS id,
               a.created_at AS "createdAt",
               a.action,
               a.entity_type AS "entityType",
               a.entity_id::text AS "entityId",
               a.before_data AS before,
               a.after_data AS after,
               host(a.ip_address) AS "ipAddress",
               a.request_id::text AS "requestId",
               actor.id::text AS "actorId",
               actor.full_name AS "actorName",
               actor.mobile AS "actorMobile",
               actor.role::text AS "actorRole",
               target.id::text AS "targetId",
               target.full_name AS "targetName",
               target.mobile AS "targetMobile",
               et.reference AS reference
        ${FROM}
        ${where}
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT ${size} OFFSET ${(page - 1) * size}`,
    ]);

    const total = counted[0]?.total ?? 0;
    return {
      items: rows.map(toItem),
      page,
      size,
      total,
      totalPages: Math.ceil(total / size),
    };
  }
}

function toItem(row: AuditLogRow): AuditLogItem {
  const user =
    row.targetId === null
      ? null
      : {
          id: row.targetId,
          fullName: row.targetName ?? '',
          mobile: row.targetMobile ?? '',
        };
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    action: row.action,
    actor:
      row.actorId === null
        ? null
        : {
            id: row.actorId,
            fullName: row.actorName ?? '',
            mobile: row.actorMobile ?? '',
            role: row.actorRole ?? UserRole.ADMIN,
          },
    entity: {
      type: row.entityType,
      id: row.entityId,
      label: entityLabel(row, user),
      user,
      reference: row.reference,
    },
    before: row.before,
    after: row.after,
    ipAddress: row.ipAddress,
    requestId: row.requestId,
  };
}

function entityLabel(row: AuditLogRow, user: AuditEntity['user']): string {
  if (row.entityType === 'TRANSACTION' && row.reference) {
    return row.reference.trim();
  }
  if (row.entityType === 'CASHOUT_REQUEST') {
    return `Cash-out #${row.entityId}`;
  }
  if (user) {
    return `${user.fullName} · ${user.mobile}`;
  }
  return `${row.entityType} #${row.entityId}`;
}
