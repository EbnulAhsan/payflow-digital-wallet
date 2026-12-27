import { HttpException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { maskName } from '../account/account.service';
import { type AuditContext, writeAudit } from '../audit/audit';
import { problem, type ProblemBody } from '../common/problems';
import { PrismaService } from '../prisma/prisma.service';
import type { SendMoneyDto } from './send-money.dto';
import { IdempotencyService } from './idempotency.service';
import { checkLimits, parseAmount } from './money';
import { generateReference } from './reference';

export const SEND_MONEY_PATH = '/api/v1/transactions/send';

/** SRS 5.3 transaction response shape. */
export interface SendMoneyResult {
  reference: string;
  type: 'SEND_MONEY';
  status: 'COMPLETED';
  amount: string;
  from: { walletNumber: string; name: string };
  to: { walletNumber: string; name: string };
  balanceAfter: string;
  note: string | null;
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
  senderWalletId: bigint;
  recipientWalletId: bigint;
}

/**
 * FR-TXN-02: a customer transfers BDT to another active customer. Both
 * wallet updates, the completed transaction, ledger entries, audit row and
 * idempotent response commit together (SRS 2.2).
 */
@Injectable()
export class SendMoneyService {
  private readonly logger = new Logger(SendMoneyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async send(
    senderId: bigint,
    body: SendMoneyDto,
    idempotencyKey: string,
    audit: AuditContext,
  ): Promise<SendMoneyResult> {
    const amount = parseAmount(body.amount);
    checkLimits(amount);
    const note = body.note?.trim() || null;
    const requestHash = IdempotencyService.hashRequest(
      'POST',
      SEND_MONEY_PATH,
      { toWalletNumber: body.toWalletNumber, amount, note },
    );

    const stored = await this.idempotency.begin(
      senderId,
      idempotencyKey,
      requestHash,
    );
    if (stored) {
      if (stored.status >= 400) {
        throw new HttpException(stored.body as object, stored.status);
      }
      return stored.body as unknown as SendMoneyResult;
    }

    let wallets: Wallets | null = null;

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const [sender] = await transaction.$queryRaw<PartyRow[]>`
          SELECT u.id, u.role::text AS role, u.full_name AS "fullName",
                 u.mobile, w.id AS "walletId"
          FROM users u
          LEFT JOIN wallets w ON w.user_id = u.id
          WHERE u.id = ${senderId}`;
        if (!sender?.walletId) {
          throw new Error('Send money needs a sender wallet');
        }

        const [recipient] = await transaction.$queryRaw<PartyRow[]>`
          SELECT u.id, u.role::text AS role, u.full_name AS "fullName",
                 u.mobile, w.id AS "walletId"
          FROM users u
          LEFT JOIN wallets w ON w.user_id = u.id
          WHERE u.mobile = ${body.toWalletNumber}`;
        if (!recipient?.walletId) {
          throw invalidRecipient();
        }
        if (recipient.id === senderId) {
          throw problem(
            422,
            'SELF_TRANSFER',
            'Cannot send to yourself',
            'Choose another active customer as the recipient',
          );
        }
        wallets = {
          senderWalletId: sender.walletId,
          recipientWalletId: recipient.walletId,
        };
        if (recipient.role !== 'CUSTOMER') {
          throw invalidRecipient();
        }

        // BR-08: consistent lock ordering prevents transfer deadlocks.
        await transaction.$queryRaw`
          SELECT id FROM wallets
          WHERE id IN (${sender.walletId}, ${recipient.walletId})
          ORDER BY id ASC
          FOR UPDATE`;

        // BR-05: statuses are re-checked while both wallets are locked.
        const statuses = await transaction.$queryRaw<
          { id: bigint; status: string }[]
        >`
          SELECT id, status::text AS status FROM users
          WHERE id IN (${senderId}, ${recipient.id})
          ORDER BY id ASC
          FOR SHARE`;
        const isActive = (id: bigint) =>
          statuses.some((row) => row.id === id && row.status === 'ACTIVE');
        if (!isActive(senderId)) {
          throw problem(
            403,
            'ACCOUNT_NOT_ACTIVE',
            'Account not active',
            'Your account is not active',
          );
        }
        if (!isActive(recipient.id)) {
          throw problem(
            422,
            'RECIPIENT_INACTIVE',
            'Recipient not active',
            'The recipient account is not active',
          );
        }

        const [senderBalance] = await transaction.$queryRaw<BalanceChange[]>`
          UPDATE wallets
          SET balance = balance - ${amount}::numeric, version = version + 1
          WHERE id = ${sender.walletId} AND balance >= ${amount}::numeric
          RETURNING (balance + ${amount}::numeric)::text AS before,
                    balance::text AS after`;
        if (!senderBalance) {
          throw problem(
            422,
            'INSUFFICIENT_BALANCE',
            'Insufficient balance',
            `Your balance is not enough for a transfer of ${amount} BDT`,
          );
        }

        const [recipientBalance] = await transaction.$queryRaw<BalanceChange[]>`
            UPDATE wallets
            SET balance = balance + ${amount}::numeric, version = version + 1
            WHERE id = ${recipient.walletId}
            RETURNING (balance - ${amount}::numeric)::text AS before,
                      balance::text AS after`;
        if (!recipientBalance) {
          throw new Error('Send money recipient wallet disappeared');
        }

        const reference = generateReference();
        const [record] = await transaction.$queryRaw<
          { id: bigint; createdAt: Date; completedAt: Date }[]
        >`
          INSERT INTO transactions (
            reference, type, status, amount, from_wallet_id, to_wallet_id,
            initiated_by, note, completed_at
          )
          VALUES (
            ${reference}, 'SEND_MONEY', 'COMPLETED', ${amount}::numeric,
            ${sender.walletId}, ${recipient.walletId}, ${senderId}, ${note},
            now()
          )
          RETURNING id, created_at AS "createdAt", completed_at AS "completedAt"`;
        if (!record) {
          throw new Error('Send money transaction could not be created');
        }

        // BR-02: every completed transfer has one debit and one credit.
        await transaction.$executeRaw`
          INSERT INTO ledger_entries (transaction_id, wallet_id, amount, balance_after)
          VALUES
            (${record.id}, ${sender.walletId}, ${`-${amount}`}::numeric,
             ${senderBalance.after}::numeric),
            (${record.id}, ${recipient.walletId}, ${amount}::numeric,
             ${recipientBalance.after}::numeric)`;

        await writeAudit(transaction, audit, {
          action: 'SEND_MONEY_COMPLETED',
          entityType: 'TRANSACTION',
          entityId: record.id,
          before: {
            senderWalletBalance: senderBalance.before,
            recipientWalletBalance: recipientBalance.before,
          },
          after: {
            senderWalletBalance: senderBalance.after,
            recipientWalletBalance: recipientBalance.after,
            reference,
            amount,
            recipientId: recipient.id.toString(),
            note,
          },
        });

        const result: SendMoneyResult = {
          reference,
          type: 'SEND_MONEY',
          status: 'COMPLETED',
          amount,
          from: { walletNumber: sender.mobile, name: sender.fullName },
          to: {
            walletNumber: recipient.mobile,
            name: maskName(recipient.fullName),
          },
          balanceAfter: senderBalance.after,
          note,
          createdAt: record.createdAt.toISOString(),
          completedAt: record.completedAt.toISOString(),
        };
        await this.idempotency.complete(transaction, senderId, idempotencyKey, {
          status: 201,
          body: result as unknown as Prisma.InputJsonValue,
        });
        return result;
      });
    } catch (error) {
      const known = error instanceof HttpException;
      if (wallets) {
        await this.recordFailure(
          senderId,
          wallets,
          amount,
          note,
          known ? codeOf(error) : 'INTERNAL_ERROR',
        );
      }
      if (known) {
        await this.idempotency.complete(this.prisma, senderId, idempotencyKey, {
          status: error.getStatus(),
          body: error.getResponse() as Prisma.InputJsonValue,
        });
      } else {
        await this.idempotency.release(senderId, idempotencyKey);
      }
      throw error;
    }
  }

  private async recordFailure(
    senderId: bigint,
    wallets: Wallets,
    amount: string,
    note: string | null,
    failureCode: string,
  ): Promise<void> {
    try {
      await this.prisma.$executeRaw`
        INSERT INTO transactions (
          reference, type, status, amount, from_wallet_id, to_wallet_id,
          initiated_by, note, failure_code
        )
        VALUES (
          ${generateReference()}, 'SEND_MONEY', 'FAILED', ${amount}::numeric,
          ${wallets.senderWalletId}, ${wallets.recipientWalletId}, ${senderId},
          ${note}, ${failureCode.slice(0, 40)}
        )`;
    } catch (error) {
      this.logger.error(
        'Could not record a FAILED send-money transaction',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}

function invalidRecipient(): HttpException {
  return problem(
    422,
    'INVALID_RECIPIENT',
    'Invalid recipient',
    'The wallet number does not belong to an active customer',
  );
}

function codeOf(error: HttpException): string {
  const body = error.getResponse() as Partial<ProblemBody> | string;
  return typeof body === 'object' && body.code ? body.code : 'INTERNAL_ERROR';
}
