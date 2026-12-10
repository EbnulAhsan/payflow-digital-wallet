import { HttpException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { type AuditContext, writeAudit } from '../audit/audit';
import { containsPattern } from '../audit/audit-log.service';
import { checkRange, dhakaDayConditions } from '../common/dhaka-range';
import { problem, type ProblemBody } from '../common/problems';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateAllocationDto,
  ListAllocationsQueryDto,
} from './allocation.dto';
import { IdempotencyService } from './idempotency.service';
import { parseAmount } from './money';
import { generateReference } from './reference';

export const ALLOCATIONS_PATH = '/api/v1/admin/allocations';

export interface Party {
  // The wallet number is the owner's mobile (SRS 1.2); the treasury has none.
  walletNumber: string | null;
  name: string;
}

/** SRS 5.3 transaction response shape. */
export interface AllocationResult {
  reference: string;
  type: 'ALLOCATION';
  status: 'COMPLETED';
  amount: string;
  from: Party;
  to: Party;
  // The agent's float after the allocation (admins have no wallet).
  balanceAfter: string;
  note: string;
  createdAt: string;
  completedAt: string;
}

export interface AllocationItem {
  reference: string;
  status: 'COMPLETED' | 'FAILED';
  amount: string;
  note: string | null;
  failureCode: string | null;
  agent: { id: string; fullName: string; mobile: string };
  allocatedBy: { id: string; fullName: string };
  createdAt: string;
  completedAt: string | null;
}

export interface AllocationPage {
  items: AllocationItem[];
  page: number;
  size: number;
  total: number;
  totalPages: number;
  // BR-03: the treasury holds minus everything ever allocated.
  treasuryBalance: string;
}

interface AgentRow {
  role: string;
  fullName: string;
  mobile: string;
  walletId: bigint | null;
}

interface BalanceChange {
  before: string;
  after: string;
}

interface AllocationRow {
  reference: string;
  status: AllocationItem['status'];
  amount: string;
  note: string | null;
  failureCode: string | null;
  agentId: bigint;
  agentName: string;
  agentMobile: string;
  adminId: bigint;
  adminName: string;
  createdAt: Date;
  completedAt: Date | null;
}

/**
 * FR-ADM-05: an admin moves simulated BDT from the treasury to an agent.
 * Only this engine changes wallet balances (SRS 2.3), always on the money
 * path of SRS 2.2: idempotency key, wallets locked in ascending ID order,
 * checks repeated under the lock, one transaction row, two ledger entries
 * and one audit row in a single database transaction.
 */
@Injectable()
export class AllocationService {
  private readonly logger = new Logger(AllocationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async allocate(
    adminId: bigint,
    body: CreateAllocationDto,
    idempotencyKey: string,
    audit: AuditContext,
  ): Promise<AllocationResult> {
    const amount = parseAmount(body.amount);
    const agentId = BigInt(body.agentId);
    const requestHash = IdempotencyService.hashRequest(
      'POST',
      ALLOCATIONS_PATH,
      { agentId: body.agentId, amount, note: body.note },
    );

    const stored = await this.idempotency.begin(
      adminId,
      idempotencyKey,
      requestHash,
    );
    if (stored) {
      // FR-TXN-09: the same answer again, never a second allocation.
      if (stored.status >= 400) {
        throw new HttpException(stored.body as object, stored.status);
      }
      return stored.body as unknown as AllocationResult;
    }

    // Set once both wallets are known, so a failure after that point can be
    // recorded as a FAILED transaction (FR-TXN-11).
    let wallets: { treasuryId: bigint; agentWalletId: bigint } | null = null;

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const [agent] = await transaction.$queryRaw<AgentRow[]>`
          SELECT u.role::text AS role, u.full_name AS "fullName", u.mobile,
                 w.id AS "walletId"
          FROM users u
          LEFT JOIN wallets w ON w.user_id = u.id
          WHERE u.id = ${agentId}`;
        if (!agent) {
          throw problem(404, 'NOT_FOUND', 'Not found', 'Agent not found');
        }
        if (agent.role !== 'AGENT') {
          throw problem(
            422,
            'NOT_AN_AGENT',
            'Not an agent',
            'Funds can only be allocated to an agent',
          );
        }
        const [treasury] = await transaction.$queryRaw<{ id: bigint }[]>`
          SELECT id FROM wallets WHERE kind = 'TREASURY'`;
        if (!agent.walletId || !treasury) {
          throw new Error('Allocation needs the treasury and an agent wallet');
        }
        wallets = { treasuryId: treasury.id, agentWalletId: agent.walletId };

        // BR-08: lock both wallets in ascending ID order, so two money
        // movements on the same wallets can never deadlock.
        await transaction.$queryRaw`
          SELECT id FROM wallets
          WHERE id IN (${treasury.id}, ${agent.walletId})
          ORDER BY id ASC
          FOR UPDATE`;

        // BR-05: the agent must still be ACTIVE now that we hold the lock.
        const [{ status }] = await transaction.$queryRaw<{ status: string }[]>`
          SELECT status::text AS status FROM users
          WHERE id = ${agentId}
          FOR SHARE`;
        if (status !== 'ACTIVE') {
          throw problem(
            422,
            'RECIPIENT_INACTIVE',
            'Agent not active',
            `The agent is ${status}; only an ACTIVE agent can receive funds`,
          );
        }

        const reference = generateReference();
        // The database does the arithmetic on NUMERIC(14,2), so no float is
        // involved. BR-01: only the treasury may go below zero.
        const [treasuryBalance] = await transaction.$queryRaw<BalanceChange[]>`
          UPDATE wallets
          SET balance = balance - ${amount}::numeric, version = version + 1
          WHERE id = ${treasury.id}
          RETURNING (balance + ${amount}::numeric)::text AS before,
                    balance::text AS after`;
        const [agentBalance] = await transaction.$queryRaw<BalanceChange[]>`
          UPDATE wallets
          SET balance = balance + ${amount}::numeric, version = version + 1
          WHERE id = ${agent.walletId}
          RETURNING (balance - ${amount}::numeric)::text AS before,
                    balance::text AS after`;

        const [record] = await transaction.$queryRaw<
          { id: bigint; createdAt: Date; completedAt: Date }[]
        >`
          INSERT INTO transactions (
            reference, type, status, amount, from_wallet_id, to_wallet_id,
            initiated_by, note, completed_at
          )
          VALUES (
            ${reference}, 'ALLOCATION', 'COMPLETED', ${amount}::numeric,
            ${treasury.id}, ${agent.walletId}, ${adminId}, ${body.note}, now()
          )
          RETURNING id, created_at AS "createdAt", completed_at AS "completedAt"`;

        // BR-02: exactly one debit and one credit of the same amount.
        await transaction.$executeRaw`
          INSERT INTO ledger_entries (transaction_id, wallet_id, amount, balance_after)
          VALUES
            (${record.id}, ${treasury.id}, ${`-${amount}`}::numeric,
             ${treasuryBalance.after}::numeric),
            (${record.id}, ${agent.walletId}, ${amount}::numeric,
             ${agentBalance.after}::numeric)`;

        // BR-16: one audit row in the same commit.
        await writeAudit(transaction, audit, {
          action: 'FUND_ALLOCATED',
          entityType: 'TRANSACTION',
          entityId: record.id,
          before: {
            agentWalletBalance: agentBalance.before,
            treasuryBalance: treasuryBalance.before,
          },
          after: {
            agentWalletBalance: agentBalance.after,
            treasuryBalance: treasuryBalance.after,
            reference,
            amount,
            note: body.note,
            agentId: body.agentId,
          },
        });

        const result: AllocationResult = {
          reference,
          type: 'ALLOCATION',
          status: 'COMPLETED',
          amount,
          from: { walletNumber: null, name: 'Treasury' },
          to: { walletNumber: agent.mobile, name: agent.fullName },
          balanceAfter: agentBalance.after,
          note: body.note,
          createdAt: record.createdAt.toISOString(),
          completedAt: record.completedAt.toISOString(),
        };
        // SRS 2.2 step 7: the answer is stored in the same commit.
        await this.idempotency.complete(transaction, adminId, idempotencyKey, {
          status: 201,
          body: result as unknown as Prisma.InputJsonValue,
        });
        return result;
      });
    } catch (error) {
      // Everything above rolled back. Record why, then answer.
      const known = error instanceof HttpException;
      if (wallets) {
        await this.recordFailure(
          adminId,
          wallets,
          amount,
          body.note,
          known ? codeOf(error) : 'INTERNAL_ERROR',
        );
      }
      if (known) {
        // A rule broke: a retry with this key gets the same answer.
        await this.idempotency.complete(this.prisma, adminId, idempotencyKey, {
          status: error.getStatus(),
          body: error.getResponse() as Prisma.InputJsonValue,
        });
      } else {
        // Nothing was committed, so the key is freed for a safe retry.
        await this.idempotency.release(adminId, idempotencyKey);
      }
      throw error;
    }
  }

  /** Allocation history, newest first, by agent and Dhaka date range. */
  async listAllocations(
    query: ListAllocationsQueryDto,
  ): Promise<AllocationPage> {
    checkRange(query.from, query.to);

    const conditions = [Prisma.sql`t.type = 'ALLOCATION'`];
    if (query.agentId) {
      conditions.push(Prisma.sql`aw.user_id = ${BigInt(query.agentId)}`);
    }
    if (query.q) {
      // A literal substring: % and _ in the search are not wildcards.
      const pattern = containsPattern(query.q);
      conditions.push(Prisma.sql`(
        t.reference ILIKE ${pattern}
        OR agent.full_name ILIKE ${pattern}
        OR agent.mobile LIKE ${pattern}
        OR t.note ILIKE ${pattern})`);
    }
    conditions.push(
      ...dhakaDayConditions('t.created_at', query.from, query.to),
    );
    const where = Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
    const from = Prisma.sql`
      FROM transactions t
      JOIN wallets aw ON aw.id = t.to_wallet_id
      JOIN users agent ON agent.id = aw.user_id
      JOIN users admin ON admin.id = t.initiated_by`;

    const [counted, rows, treasury] = await Promise.all([
      this.prisma.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total ${from} ${where}`,
      this.prisma.$queryRaw<AllocationRow[]>`
        SELECT t.reference,
               t.status::text AS status,
               t.amount::text AS amount,
               t.note,
               t.failure_code AS "failureCode",
               agent.id AS "agentId",
               agent.full_name AS "agentName",
               agent.mobile AS "agentMobile",
               admin.id AS "adminId",
               admin.full_name AS "adminName",
               t.created_at AS "createdAt",
               t.completed_at AS "completedAt"
        ${from} ${where}
        ORDER BY t.created_at DESC, t.id DESC
        LIMIT ${query.size} OFFSET ${(query.page - 1) * query.size}`,
      this.prisma.$queryRaw<{ balance: string }[]>`
        SELECT balance::text AS balance FROM wallets WHERE kind = 'TREASURY'`,
    ]);

    const total = counted[0]?.total ?? 0;
    return {
      items: rows.map((row) => ({
        reference: row.reference,
        status: row.status,
        amount: row.amount,
        note: row.note,
        failureCode: row.failureCode,
        agent: {
          id: row.agentId.toString(),
          fullName: row.agentName,
          mobile: row.agentMobile,
        },
        allocatedBy: { id: row.adminId.toString(), fullName: row.adminName },
        createdAt: row.createdAt.toISOString(),
        completedAt: row.completedAt?.toISOString() ?? null,
      })),
      page: query.page,
      size: query.size,
      total,
      totalPages: Math.ceil(total / query.size),
      treasuryBalance: treasury[0]?.balance ?? '0.00',
    };
  }

  // FR-TXN-11: a failure after the request was accepted is still recorded,
  // in its own transaction, so the admin can investigate it.
  private async recordFailure(
    adminId: bigint,
    wallets: { treasuryId: bigint; agentWalletId: bigint },
    amount: string,
    note: string,
    failureCode: string,
  ): Promise<void> {
    try {
      await this.prisma.$executeRaw`
        INSERT INTO transactions (
          reference, type, status, amount, from_wallet_id, to_wallet_id,
          initiated_by, note, failure_code
        )
        VALUES (
          ${generateReference()}, 'ALLOCATION', 'FAILED', ${amount}::numeric,
          ${wallets.treasuryId}, ${wallets.agentWalletId}, ${adminId},
          ${note}, ${failureCode.slice(0, 40)}
        )`;
    } catch (error) {
      // Never hide the original failure behind this one.
      this.logger.error(
        'Could not record a FAILED allocation',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}

function codeOf(error: HttpException): string {
  const body = error.getResponse() as Partial<ProblemBody> | string;
  return typeof body === 'object' && body.code ? body.code : 'INTERNAL_ERROR';
}
