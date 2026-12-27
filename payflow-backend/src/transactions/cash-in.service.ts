import { HttpException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { maskName } from '../account/account.service';
import { type AuditContext, writeAudit } from '../audit/audit';
import { problem, type ProblemBody } from '../common/problems';
import { PrismaService } from '../prisma/prisma.service';
import type { CashInDto } from './cash-in.dto';
import { IdempotencyService } from './idempotency.service';
import { checkLimits, parseAmount } from './money';
import { generateReference } from './reference';

export const CASH_IN_PATH = '/api/v1/transactions/cash-in';

/** SRS 5.3 transaction response shape. */
export interface CashInResult {
  reference: string;
  type: 'CASH_IN';
  status: 'COMPLETED';
  amount: string;
  from: { walletNumber: string; name: string };
  to: { walletNumber: string; name: string };
  // The agent's float after the cash-in.
  balanceAfter: string;
  createdAt: string;
  completedAt: string;
}

interface PartyRow {
  id: bigint;
  role: string;
  fullName: string;
  mobile: string;
  walletId: bigint | null;
}

interface BalanceChange {
  before: string;
  after: string;
}

interface Wallets {
  agentWalletId: bigint;
  customerWalletId: bigint;
}

/**
 * FR-TXN-01: an agent moves BDT from the float to a customer's wallet, on the
 * money path of SRS 2.2: idempotency key, wallets locked in ascending ID
 * order, checks repeated under the lock, one transaction row, two ledger
 * entries and one audit row in a single database transaction.
 */
@Injectable()
export class CashInService {
  private readonly logger = new Logger(CashInService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async cashIn(
    agentId: bigint,
    body: CashInDto,
    idempotencyKey: string,
    audit: AuditContext,
  ): Promise<CashInResult> {
    const amount = parseAmount(body.amount);
    checkLimits(amount);
    const requestHash = IdempotencyService.hashRequest('POST', CASH_IN_PATH, {
      toWalletNumber: body.toWalletNumber,
      amount,
    });

    const stored = await this.idempotency.begin(
      agentId,
      idempotencyKey,
      requestHash,
    );
    if (stored) {
      // FR-TXN-09: the same answer again, never a second cash-in.
      if (stored.status >= 400) {
        throw new HttpException(stored.body as object, stored.status);
      }
      return stored.body as unknown as CashInResult;
    }

    // Set once both wallets are known, so a failure after that point can be
    // recorded as a FAILED transaction (FR-TXN-11).
    let wallets: Wallets | null = null;

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const [agent] = await transaction.$queryRaw<PartyRow[]>`
          SELECT u.id, u.role::text AS role, u.full_name AS "fullName",
                 u.mobile, w.id AS "walletId"
          FROM users u
          LEFT JOIN wallets w ON w.user_id = u.id
          WHERE u.id = ${agentId}`;
        if (!agent?.walletId) {
          throw new Error('Cash-in needs an agent wallet');
        }

        // BR-06: cash-in goes from an agent to a customer only. A customer
        // who was never activated has no wallet.
        const [customer] = await transaction.$queryRaw<PartyRow[]>`
          SELECT u.id, u.role::text AS role, u.full_name AS "fullName",
                 u.mobile, w.id AS "walletId"
          FROM users u
          LEFT JOIN wallets w ON w.user_id = u.id
          WHERE u.mobile = ${body.toWalletNumber}`;
        if (!customer?.walletId) {
          throw invalidRecipient();
        }
        wallets = {
          agentWalletId: agent.walletId,
          customerWalletId: customer.walletId,
        };
        if (customer.role !== 'CUSTOMER') {
          throw invalidRecipient();
        }

        // BR-08: lock both wallets in ascending ID order, so two money
        // movements on the same wallets can never deadlock.
        await transaction.$queryRaw`
          SELECT id FROM wallets
          WHERE id IN (${agent.walletId}, ${customer.walletId})
          ORDER BY id ASC
          FOR UPDATE`;

        // BR-05: both parties must still be ACTIVE now that we hold the lock.
        const statuses = await transaction.$queryRaw<
          { id: bigint; status: string }[]
        >`
          SELECT id, status::text AS status FROM users
          WHERE id IN (${agentId}, ${customer.id})
          ORDER BY id ASC
          FOR SHARE`;
        const isActive = (id: bigint) =>
          statuses.some((row) => row.id === id && row.status === 'ACTIVE');
        if (!isActive(agentId)) {
          throw problem(
            403,
            'ACCOUNT_NOT_ACTIVE',
            'Account not active',
            'Your account is not active',
          );
        }
        if (!isActive(customer.id)) {
          throw invalidRecipient();
        }

        // The database does the arithmetic on NUMERIC(14,2), so no float is
        // involved. BR-01: the float is never allowed below zero.
        const [agentBalance] = await transaction.$queryRaw<BalanceChange[]>`
          UPDATE wallets
          SET balance = balance - ${amount}::numeric, version = version + 1
          WHERE id = ${agent.walletId} AND balance >= ${amount}::numeric
          RETURNING (balance + ${amount}::numeric)::text AS before,
                    balance::text AS after`;
        if (!agentBalance) {
          throw problem(
            422,
            'INSUFFICIENT_BALANCE',
            'Insufficient balance',
            `Your float is not enough for a cash-in of ${amount} BDT`,
          );
        }
        const [customerBalance] = await transaction.$queryRaw<BalanceChange[]>`
          UPDATE wallets
          SET balance = balance + ${amount}::numeric, version = version + 1
          WHERE id = ${customer.walletId}
          RETURNING (balance - ${amount}::numeric)::text AS before,
                    balance::text AS after`;

        const reference = generateReference();
        const [record] = await transaction.$queryRaw<
          { id: bigint; createdAt: Date; completedAt: Date }[]
        >`
          INSERT INTO transactions (
            reference, type, status, amount, from_wallet_id, to_wallet_id,
            initiated_by, completed_at
          )
          VALUES (
            ${reference}, 'CASH_IN', 'COMPLETED', ${amount}::numeric,
            ${agent.walletId}, ${customer.walletId}, ${agentId}, now()
          )
          RETURNING id, created_at AS "createdAt", completed_at AS "completedAt"`;

        // BR-02: exactly one debit and one credit of the same amount.
        await transaction.$executeRaw`
          INSERT INTO ledger_entries (transaction_id, wallet_id, amount, balance_after)
          VALUES
            (${record.id}, ${agent.walletId}, ${`-${amount}`}::numeric,
             ${agentBalance.after}::numeric),
            (${record.id}, ${customer.walletId}, ${amount}::numeric,
             ${customerBalance.after}::numeric)`;

        // BR-16: one audit row in the same commit.
        await writeAudit(transaction, audit, {
          action: 'CASH_IN_COMPLETED',
          entityType: 'TRANSACTION',
          entityId: record.id,
          before: {
            agentWalletBalance: agentBalance.before,
            customerWalletBalance: customerBalance.before,
          },
          after: {
            agentWalletBalance: agentBalance.after,
            customerWalletBalance: customerBalance.after,
            reference,
            amount,
            customerId: customer.id.toString(),
          },
        });

        const result: CashInResult = {
          reference,
          type: 'CASH_IN',
          status: 'COMPLETED',
          amount,
          from: { walletNumber: agent.mobile, name: agent.fullName },
          to: {
            walletNumber: customer.mobile,
            name: maskName(customer.fullName),
          },
          balanceAfter: agentBalance.after,
          createdAt: record.createdAt.toISOString(),
          completedAt: record.completedAt.toISOString(),
        };
        // SRS 2.2 step 7: the answer is stored in the same commit.
        await this.idempotency.complete(transaction, agentId, idempotencyKey, {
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
          agentId,
          wallets,
          amount,
          known ? codeOf(error) : 'INTERNAL_ERROR',
        );
      }
      if (known) {
        // A rule broke: a retry with this key gets the same answer.
        await this.idempotency.complete(this.prisma, agentId, idempotencyKey, {
          status: error.getStatus(),
          body: error.getResponse() as Prisma.InputJsonValue,
        });
      } else {
        // Nothing was committed, so the key is freed for a safe retry.
        await this.idempotency.release(agentId, idempotencyKey);
      }
      throw error;
    }
  }

  // FR-TXN-11: a failure after the request was accepted is still recorded,
  // in its own transaction, so the admin can investigate it.
  private async recordFailure(
    agentId: bigint,
    wallets: Wallets,
    amount: string,
    failureCode: string,
  ): Promise<void> {
    try {
      await this.prisma.$executeRaw`
        INSERT INTO transactions (
          reference, type, status, amount, from_wallet_id, to_wallet_id,
          initiated_by, failure_code
        )
        VALUES (
          ${generateReference()}, 'CASH_IN', 'FAILED', ${amount}::numeric,
          ${wallets.agentWalletId}, ${wallets.customerWalletId}, ${agentId},
          ${failureCode.slice(0, 40)}
        )`;
    } catch (error) {
      // Never hide the original failure behind this one.
      this.logger.error(
        'Could not record a FAILED cash-in',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}

// FR-TXN-01: one answer for an unknown number, a non-customer and an inactive
// customer, so the response does not tell them apart.
function invalidRecipient(): HttpException {
  return problem(
    422,
    'INVALID_RECIPIENT',
    'Invalid recipient',
    'The wallet number does not belong to an active customer',
  );
}

export function codeOf(error: HttpException): string {
  const body = error.getResponse() as Partial<ProblemBody> | string;
  return typeof body === 'object' && body.code ? body.code : 'INTERNAL_ERROR';
}
