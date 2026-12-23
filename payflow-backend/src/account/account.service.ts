import { HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, UserRole, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { type AuditContext, writeAudit } from '../audit/audit';
import { hashPassword } from '../auth/password';
import { requiresPasswordReset } from '../auth/password-reset.policy';
import { PrismaService } from '../prisma/prisma.service';
import type {
  ChangePasswordDto,
  ListTransactionsQueryDto,
  TransactionType,
  UpdateProfileDto,
} from './account.dto';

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

export interface WalletLookupView {
  walletNumber: string;
  name: string;
  role: UserRole;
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

const PROFILE_SELECT = {
  fullName: true,
  mobile: true,
  email: true,
  role: true,
  status: true,
  mustResetPw: true,
} satisfies Prisma.UserSelect;

type ProfileRow = Prisma.UserGetPayload<{ select: typeof PROFILE_SELECT }>;

function toProfile(userId: bigint, user: ProfileRow): Profile {
  return {
    id: userId.toString(),
    ...user,
    mustResetPw: requiresPasswordReset(user),
  };
}

// Fields a user may never change (SRS 1.2: the mobile is the wallet number,
// SRS 1.3: role, FR-ADM-08 and BR-13: balance) and the primary key.
const IMMUTABLE_FIELDS = ['id', 'mobile', 'role', 'status', 'balance'] as const;
const EDITABLE_FIELDS = ['fullName', 'email'] as const;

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
      select: PROFILE_SELECT,
    });
    if (!user) {
      throw notFound('User not found');
    }
    return toProfile(userId, user);
  }

  /**
   * FR-AUTH-04: the signed-in user changes their own name and email. The
   * change and its audit row commit together (BR-16). Only fields that really
   * changed are written and audited.
   */
  async updateProfile(
    userId: bigint,
    body: UpdateProfileDto,
    audit: AuditContext,
  ): Promise<Profile> {
    for (const field of IMMUTABLE_FIELDS) {
      if (body[field] !== undefined) {
        throw problem(
          422,
          'FIELD_IMMUTABLE',
          'Field cannot be changed',
          `${field} cannot be changed`,
          [`${field}: ${field} cannot be changed`],
        );
      }
    }
    if (EDITABLE_FIELDS.every((field) => body[field] === undefined)) {
      throw problem(
        422,
        'VALIDATION_FAILED',
        'Validation failed',
        'Request validation failed',
        ['fullName: send at least one of fullName or email'],
      );
    }

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const current = await transaction.user.findUnique({
          where: { id: userId },
          select: PROFILE_SELECT,
        });
        if (!current) {
          throw notFound('User not found');
        }

        const before: Record<string, string> = {};
        const after: Record<string, string> = {};
        for (const field of EDITABLE_FIELDS) {
          const next = body[field];
          if (next !== undefined && next !== current[field]) {
            before[field] = current[field];
            after[field] = next;
          }
        }
        if (Object.keys(after).length === 0) {
          return toProfile(userId, current);
        }

        const updated = await transaction.user.update({
          where: { id: userId },
          data: { ...after, updatedAt: new Date() },
          select: PROFILE_SELECT,
        });
        await writeAudit(transaction, audit, {
          action: 'PROFILE_UPDATED',
          entityType: 'USER',
          entityId: userId,
          before,
          after,
        });
        return toProfile(userId, updated);
      });
    } catch (error) {
      throw emailTaken(error) ?? error;
    }
  }

  /**
   * FR-AUTH-05: change your own password. The current password must be right.
   * The new hash, the revoked sessions and the audit row commit together. The
   * audit row names the event only, never a password or a hash.
   */
  async changePassword(
    userId: bigint,
    body: ChangePasswordDto,
    audit: AuditContext,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true },
    });
    if (!user) {
      throw notFound('User not found');
    }

    // 400, not 401: a 401 would make the web app try to refresh the session.
    if (!(await argon2.verify(user.passwordHash, body.currentPassword))) {
      throw problem(
        400,
        'CURRENT_PASSWORD_WRONG',
        'Current password is wrong',
        'Current password is wrong',
        ['currentPassword: current password is wrong'],
      );
    }
    if (body.newPassword === body.currentPassword) {
      throw problem(
        422,
        'VALIDATION_FAILED',
        'Validation failed',
        'Request validation failed',
        ['newPassword: must be different from the current password'],
      );
    }

    const passwordHash = await hashPassword(body.newPassword);
    const now = new Date();
    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: userId },
        data: { passwordHash, updatedAt: now },
      });
      // Every session signs in again with the new password.
      await transaction.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await writeAudit(transaction, audit, {
        action: 'PASSWORD_CHANGED',
        entityType: 'USER',
        entityId: userId,
      });
    });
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

  async lookupWallet(number: string): Promise<WalletLookupView> {
    const user = await this.prisma.user.findFirst({
      where: {
        mobile: number,
        role: UserRole.CUSTOMER,
        wallet: { isNot: null },
      },
      select: { fullName: true, mobile: true, role: true, status: true },
    });
    if (!user) {
      throw problem(
        422,
        'INVALID_RECIPIENT',
        'Invalid recipient',
        'The wallet number does not belong to an active customer',
      );
    }
    if (user.status !== UserStatus.ACTIVE) {
      throw problem(
        422,
        'RECIPIENT_INACTIVE',
        'Recipient not active',
        'This customer account is inactive and cannot receive money',
      );
    }
    return {
      walletNumber: user.mobile,
      name: maskName(user.fullName),
      role: user.role,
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

// A second user with this email (a race the pre-check cannot see) is a 409.
function emailTaken(error: unknown): HttpException | undefined {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  ) {
    return undefined;
  }
  const target = error.meta?.target;
  const fields = (Array.isArray(target) ? target : [target]).map(String);
  if (!fields.some((field) => field.includes('email'))) {
    return undefined;
  }
  return problem(
    409,
    'EMAIL_TAKEN',
    'Email address is already in use',
    'Email address is already in use',
  );
}

function problem(
  status: number,
  code: string,
  title: string,
  detail: string,
  // Field messages, shown as `errors` in the Problem Details body.
  message?: string[],
): HttpException {
  return new HttpException({ code, title, detail, message }, status);
}
