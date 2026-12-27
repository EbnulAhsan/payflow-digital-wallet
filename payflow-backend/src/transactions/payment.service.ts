import { HttpException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { maskName } from '../account/account.service';
import { type AuditContext, writeAudit } from '../audit/audit';
import { problem } from '../common/problems';
import { PrismaService } from '../prisma/prisma.service';
import { codeOf } from './cash-in.service';
import { IdempotencyService } from './idempotency.service';
import { checkLimits, parseAmount } from './money';
import type { PaymentDto } from './payment.dto';
import { generateReference } from './reference';

export const PAYMENT_PATH = '/api/v1/transactions/payment';

/** SRS 5.3 transaction response shape. */
export interface PaymentResult {
  reference: string;
  type: 'PAYMENT';
  status: 'COMPLETED';
  amount: string;
  from: { walletNumber: string; name: string };
  to: { walletNumber: string; name: string };
  // The customer's balance after the payment.
  balanceAfter: string;
  note: string | null;
  createdAt: string;
  completedAt: string;
}

interface PartyRow {
  id: bigint;
  role: string;
  status: string;
  fullName: string;
  mobile: string;
  walletId: bigint | null;
}

interface BalanceChange {
  before: string;
  after: string;
}

interface Wallets {
  customerWalletId: bigint;
  merchantWalletId: bigint;
}

/**
 * FR-TXN-03: a customer pays an active merchant from their wallet, on the
 * money path of SRS 2.2: idempotency key, wallets locked in ascending ID
 * order, checks repeated under the lock, one transaction row, two ledger
 * entries and one audit row in a single database transaction. The payment is
 * on the merchant's GET /transactions as soon as it commits.
 */
@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async pay(
    customerId: bigint,
    body: PaymentDto,
    idempotencyKey: string,
    audit: AuditContext,
  ): Promise<PaymentResult> {
    const amount = parseAmount(body.amount);
    checkLimits(amount);
    const note = body.note ? body.note : null;
    const requestHash = IdempotencyService.hashRequest('POST', PAYMENT_PATH, {
      toWalletNumber: body.toWalletNumber,
      amount,
      note,
    });

    const stored = await this.idempotency.begin(
      customerId,
      idempotencyKey,
      requestHash,
    );
    if (stored) {
      // FR-TXN-09: the same answer again, never a second payment.
      if (stored.status >= 400) {
        throw new HttpException(stored.body as object, stored.status);
      }
      return stored.body as unknown as PaymentResult;
    }

    // Set once both wallets are known, so a failure after that point can be
    // recorded as a FAILED transaction (FR-TXN-11).
    let wallets: Wallets | null = null;

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const [customer] = await transaction.$queryRaw<PartyRow[]>`
          SELECT u.id, u.role::text AS role, u.status::text AS status,
                 u.full_name AS "fullName", u.mobile, w.id AS "walletId"
          FROM users u
          LEFT JOIN wallets w ON w.user_id = u.id
          WHERE u.id = ${customerId}`;
        if (!customer?.walletId) {
          throw new Error('Payment needs a customer wallet');
        }

        // BR-06: a payment goes from a customer to a merchant only.
        const [merchant] = await transaction.$queryRaw<PartyRow[]>`
          SELECT u.id, u.role::text AS role, u.status::text AS status,
                 u.full_name AS "fullName", u.mobile, w.id AS "walletId"
          FROM users u
          LEFT JOIN wallets w ON w.user_id = u.id
          WHERE u.mobile = ${body.toWalletNumber}`;
        if (!merchant || merchant.role !== 'MERCHANT') {
          throw invalidRecipient();
        }
        // A merchant who was never activated has no wallet yet.
        if (!merchant.walletId) {
          throw recipientInactive();
        }
        wallets = {
          customerWalletId: customer.walletId,
          merchantWalletId: merchant.walletId,
        };

        // BR-08: lock both wallets in ascending ID order, so two money
        // movements on the same wallets can never deadlock.
        await transaction.$queryRaw`
          SELECT id FROM wallets
          WHERE id IN (${customer.walletId}, ${merchant.walletId})
          ORDER BY id ASC
          FOR UPDATE`;

        // BR-05: both parties must still be ACTIVE now that we hold the lock.
        const statuses = await transaction.$queryRaw<
          { id: bigint; status: string }[]
        >`
          SELECT id, status::text AS status FROM users
          WHERE id IN (${customerId}, ${merchant.id})
          ORDER BY id ASC
          FOR SHARE`;
        const isActive = (id: bigint) =>
          statuses.some((row) => row.id === id && row.status === 'ACTIVE');
        if (!isActive(customerId)) {
          throw problem(
            403,
            'ACCOUNT_NOT_ACTIVE',
            'Account not active',
            'Your account is not active',
          );
        }
        if (!isActive(merchant.id)) {
          throw recipientInactive();
        }

        // The database does the arithmetic on NUMERIC(14,2), so no float is
        // involved. BR-01: a customer's balance never goes below zero.
        const [customerBalance] = await transaction.$queryRaw<BalanceChange[]>`
          UPDATE wallets
          SET balance = balance - ${amount}::numeric, version = version + 1
          WHERE id = ${customer.walletId} AND balance >= ${amount}::numeric
          RETURNING (balance + ${amount}::numeric)::text AS before,
                    balance::text AS after`;
        if (!customerBalance) {
          throw problem(
            422,
            'INSUFFICIENT_BALANCE',
            'Insufficient balance',
            `Your balance is not enough for a payment of ${amount} BDT`,
          );
        }
        const [merchantBalance] = await transaction.$queryRaw<BalanceChange[]>`
          UPDATE wallets
          SET balance = balance + ${amount}::numeric, version = version + 1
          WHERE id = ${merchant.walletId}
          RETURNING (balance - ${amount}::numeric)::text AS before,
                    balance::text AS after`;

        const reference = generateReference();
        const [record] = await transaction.$queryRaw<
          { id: bigint; createdAt: Date; completedAt: Date }[]
        >`
          INSERT INTO transactions (
            reference, type, status, amount, from_wallet_id, to_wallet_id,
            initiated_by, note, completed_at
          )
          VALUES (
            ${reference}, 'PAYMENT', 'COMPLETED', ${amount}::numeric,
            ${customer.walletId}, ${merchant.walletId}, ${customerId},
            ${note}, now()
          )
          RETURNING id, created_at AS "createdAt", completed_at AS "completedAt"`;

        // BR-02: exactly one debit and one credit of the same amount.
        await transaction.$executeRaw`
          INSERT INTO ledger_entries (transaction_id, wallet_id, amount, balance_after)
          VALUES
            (${record.id}, ${customer.walletId}, ${`-${amount}`}::numeric,
             ${customerBalance.after}::numeric),
            (${record.id}, ${merchant.walletId}, ${amount}::numeric,
             ${merchantBalance.after}::numeric)`;

        // BR-16: one audit row in the same commit.
        await writeAudit(transaction, audit, {
          action: 'PAYMENT_COMPLETED',
          entityType: 'TRANSACTION',
          entityId: record.id,
          before: {
            customerWalletBalance: customerBalance.before,
            merchantWalletBalance: merchantBalance.before,
          },
          after: {
            customerWalletBalance: customerBalance.after,
            merchantWalletBalance: merchantBalance.after,
            reference,
            amount,
            merchantId: merchant.id.toString(),
          },
        });

        const result: PaymentResult = {
          reference,
          type: 'PAYMENT',
          status: 'COMPLETED',
          amount,
          from: { walletNumber: customer.mobile, name: customer.fullName },
          to: {
            walletNumber: merchant.mobile,
            name: maskName(merchant.fullName),
          },
          balanceAfter: customerBalance.after,
          note,
          createdAt: record.createdAt.toISOString(),
          completedAt: record.completedAt.toISOString(),
        };
        // SRS 2.2 step 7: the answer is stored in the same commit.
        await this.idempotency.complete(
          transaction,
          customerId,
          idempotencyKey,
          { status: 201, body: result as unknown as Prisma.InputJsonValue },
        );
        return result;
      });
    } catch (error) {
      // Everything above rolled back. Record why, then answer.
      const known = error instanceof HttpException;
      if (wallets) {
        await this.recordFailure(
          customerId,
          wallets,
          amount,
          note,
          known ? codeOf(error) : 'INTERNAL_ERROR',
        );
      }
      if (known) {
        // A rule broke: a retry with this key gets the same answer.
        await this.idempotency.complete(
          this.prisma,
          customerId,
          idempotencyKey,
          {
            status: error.getStatus(),
            body: error.getResponse() as Prisma.InputJsonValue,
          },
        );
      } else {
        // Nothing was committed, so the key is freed for a safe retry.
        await this.idempotency.release(customerId, idempotencyKey);
      }
      throw error;
    }
  }

  // FR-TXN-11: a failure after the request was accepted is still recorded,
  // in its own transaction, so the admin can investigate it.
  private async recordFailure(
    customerId: bigint,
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
          ${generateReference()}, 'PAYMENT', 'FAILED', ${amount}::numeric,
          ${wallets.customerWalletId}, ${wallets.merchantWalletId},
          ${customerId}, ${note}, ${failureCode.slice(0, 40)}
        )`;
    } catch (error) {
      // Never hide the original failure behind this one.
      this.logger.error(
        'Could not record a FAILED payment',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}

// One answer for an unknown number and a number that is not a merchant, so
// the response does not tell them apart.
function invalidRecipient(): HttpException {
  return problem(
    422,
    'INVALID_RECIPIENT',
    'Invalid recipient',
    'The wallet number does not belong to a merchant',
  );
}

function recipientInactive(): HttpException {
  return problem(
    422,
    'RECIPIENT_INACTIVE',
    'Merchant not active',
    'This merchant account is not active and cannot receive payments',
  );
}
