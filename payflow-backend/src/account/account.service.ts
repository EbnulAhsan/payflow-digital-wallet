import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, UserRole, UserStatus } from '@prisma/client';
import { requiresPasswordReset } from '../auth/password-reset.policy';
import { PrismaService } from '../prisma/prisma.service';
import type { ListTransactionsQueryDto, TransactionType } from './account.dto';

export interface Profile {
  id: string;
  fullName: string;
  mobile: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  // FR-ADM-03: true only for an agent who must still set their password.
  mustResetPw: boolean;
}

export interface WalletView {
  // The wallet number is the registered mobile number (SRS 1.2, Q3).
  walletNumber: string;
  // Decimal string such as "2000.00" (SRS 5.3).
  balance: string;
}

export interface Party {
  // Both are null for the treasury, which has no user.
  walletNumber: string | null;
  name: string;
}

export interface TransactionItem {
  reference: string;
  type: TransactionType;
  status: 'PENDING' | 'COMPLETED' | 'FAILED';
  amount: string;
  direction: 'IN' | 'OUT';
  sender: Party;
  receiver: Party;
  // From the caller's own ledger entry; null while nothing was posted.
  balanceAfter: string | null;
  createdAt: string;
}

export interface TransactionPage {
  items: TransactionItem[];
  page: number;
  size: number;
  total: number;
  totalPages: number;
}

interface TransactionRow {
  reference: string;
  type: TransactionItem['type'];
  status: TransactionItem['status'];
  amount: string;
  outgoing: boolean;
  senderNumber: string | null;
  senderName: string | null;
  receiverNumber: string | null;
  receiverName: string | null;
  balanceAfter: string | null;
  createdAt: Date;
}

/** "Karim Hossain" -> "Karim H***", the SRS form of another user's name. */
export function maskName(fullName: string): string {
  const [first, second] = fullName.trim().split(/\s+/);
  return second ? `${first} ${second[0]}***` : `${first[0]}***`;
}

// Every query here is scoped to the ID from the access token, never to an ID
// from the request, so one user cannot read another's data (BR-15).
@Injectable()
export class AccountService {
  constructor(private readonly prisma: PrismaService) {}

  async getProfile(userId: bigint): Promise<Profile> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        fullName: true,
        mobile: true,
        email: true,
        role: true,
        status: true,
        mustResetPw: true,
      },
    });
    if (!user) {
      throw notFound('User not found');
    }
    return {
      id: userId.toString(),
      ...user,
      mustResetPw: requiresPasswordReset(user),
    };
  }

  async getWallet(userId: bigint): Promise<WalletView> {
    const wallet = await this.prisma.wallet.findUnique({
      where: { userId },
      select: { balance: true, user: { select: { mobile: true } } },
    });
    if (!wallet?.user) {
      throw notFound('Wallet not found');
    }
    return {
      walletNumber: wallet.user.mobile,
      balance: wallet.balance.toFixed(2),
    };
  }

  async listTransactions(
    userId: bigint,
    { page, size, type }: ListTransactionsQueryDto,
  ): Promise<TransactionPage> {
    const wallet = await this.prisma.wallet.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!wallet) {
      return { items: [], page, size, total: 0, totalPages: 0 };
    }

    const typeFilter = type
      ? Prisma.sql`AND t.type = ${type}::txn_type`
      : Prisma.empty;
    const where = Prisma.sql`
      WHERE (t.from_wallet_id = ${wallet.id} OR t.to_wallet_id = ${wallet.id})
      ${typeFilter}`;

    const [counted, rows] = await Promise.all([
      this.prisma.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total FROM transactions t ${where}`,
      this.prisma.$queryRaw<TransactionRow[]>`
        SELECT t.reference,
               t.type::text AS type,
               t.status::text AS status,
               t.amount::text AS amount,
               t.from_wallet_id = ${wallet.id} AS outgoing,
               su.mobile AS "senderNumber",
               su.full_name AS "senderName",
               ru.mobile AS "receiverNumber",
               ru.full_name AS "receiverName",
               le.balance_after::text AS "balanceAfter",
               t.created_at AS "createdAt"
        FROM transactions t
        JOIN wallets sw ON sw.id = t.from_wallet_id
        JOIN wallets rw ON rw.id = t.to_wallet_id
        LEFT JOIN users su ON su.id = sw.user_id
        LEFT JOIN users ru ON ru.id = rw.user_id
        LEFT JOIN ledger_entries le
          ON le.transaction_id = t.id AND le.wallet_id = ${wallet.id}
        ${where}
        ORDER BY t.created_at DESC, t.id DESC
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

function toItem(row: TransactionRow): TransactionItem {
  const party = (
    number: string | null,
    name: string | null,
    isCaller: boolean,
  ): Party => ({
    walletNumber: number,
    name: name === null ? 'Treasury' : isCaller ? name : maskName(name),
  });

  return {
    reference: row.reference,
    type: row.type,
    status: row.status,
    amount: row.amount,
    direction: row.outgoing ? 'OUT' : 'IN',
    sender: party(row.senderNumber, row.senderName, row.outgoing),
    receiver: party(row.receiverNumber, row.receiverName, !row.outgoing),
    balanceAfter: row.balanceAfter,
    createdAt: row.createdAt.toISOString(),
  };
}

function notFound(detail: string): NotFoundException {
  return new NotFoundException({
    code: 'NOT_FOUND',
    title: 'Not found',
    detail,
  });
}
