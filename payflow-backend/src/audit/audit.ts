import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import type { AuthUser } from '../auth/ownership';

/**
 * Every action written to audit_logs (BR-16). The admin audit trail filters by
 * these (FR-ADM-07), so a new kind of change must be added here first.
 */
export const AUDIT_ACTIONS = [
  'ACCOUNT_REGISTERED',
  'ACCOUNT_ACTIVATED',
  'ACCOUNT_REJECTED',
  'ACCOUNT_DEACTIVATED',
  'ACCOUNT_REACTIVATED',
  'ACCOUNT_UPDATED',
  'PROFILE_UPDATED',
  'ACCOUNT_LOCKED',
  'AGENT_CREATED',
  'PASSWORD_CHANGED',
  'FUND_ALLOCATED',
  'CASH_IN_COMPLETED',
  'SEND_MONEY_COMPLETED',
  'PAYMENT_COMPLETED',
  'CASHOUT_CANCELLED',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** What an audit row is about; entity_id is that table's row ID. */
export const AUDIT_ENTITY_TYPES = [
  'USER',
  'TRANSACTION',
  'CASHOUT_REQUEST',
] as const;
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

/** Who made a change, from where, and in which request (BR-16). */
export interface AuditContext {
  actorId: bigint | null;
  ipAddress: string | null;
  requestId: string;
}

export interface AuditEntry {
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: bigint;
  before?: Prisma.InputJsonValue | null;
  after?: Prisma.InputJsonValue | null;
}

type AuditedRequest = Request & { authUser?: AuthUser; requestId?: string };

/**
 * The who, where and which-request of a change, read from the HTTP request:
 * the signed-in user (null when nobody is signed in), the client IP, and the
 * ID RequestIdMiddleware gave the request (also sent as X-Request-Id).
 */
export function auditContextFrom(
  request: AuditedRequest,
  actorId: bigint | null = request.authUser
    ? BigInt(request.authUser.id)
    : null,
): AuditContext {
  return {
    actorId,
    ipAddress: request.ip ?? null,
    requestId: request.requestId ?? randomUUID(),
  };
}

/**
 * Writes one audit row inside the caller's transaction, so the change and its
 * audit row commit or roll back together (BR-16). audit_logs is append-only
 * (BR-11): rows are only ever inserted.
 */
export async function writeAudit(
  transaction: Prisma.TransactionClient,
  context: AuditContext,
  entry: AuditEntry,
): Promise<void> {
  await transaction.auditLog.create({
    data: {
      actorId: context.actorId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      beforeData: entry.before ?? Prisma.DbNull,
      afterData: entry.after ?? Prisma.DbNull,
      ipAddress: normalizeIp(context.ipAddress),
      requestId: context.requestId,
    },
  });
}

/**
 * audit_logs.ip_address is INET. Express can report an IPv4 client as
 * "::ffff:1.2.3.4"; store the plain IPv4 form, and store nothing rather than
 * fail the whole change when the address is not a valid IP.
 */
export function normalizeIp(ip: string | null | undefined): string | null {
  if (!ip) {
    return null;
  }
  const plain = ip.startsWith('::ffff:') ? ip.slice('::ffff:'.length) : ip;
  return isIP(plain) ? plain : null;
}
