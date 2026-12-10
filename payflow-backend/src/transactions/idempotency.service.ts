import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { problem } from '../common/problems';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** What an earlier request with the same key already answered. */
export interface StoredResponse {
  status: number;
  body: Prisma.JsonValue;
}

interface KeyRow {
  requestHash: string;
  state: 'IN_PROGRESS' | 'DONE';
  responseCode: number | null;
  responseBody: Prisma.JsonValue;
}

/**
 * FR-TXN-09 and BR-09: every money-moving request carries an Idempotency-Key
 * (a UUID). One key gives at most one result per user; a retry with the same
 * key and body gets the stored answer, never a second transaction.
 */
@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  /** 400 IDEMPOTENCY_KEY_REQUIRED unless the header holds a UUID. */
  static requireKey(header: unknown): string {
    if (typeof header !== 'string' || !UUID_PATTERN.test(header.trim())) {
      throw problem(
        400,
        'IDEMPOTENCY_KEY_REQUIRED',
        'Idempotency key required',
        'Send an Idempotency-Key header holding a UUID with every money-moving request',
      );
    }
    return header.trim().toLowerCase();
  }

  /** SHA-256 of method + path + body (SRS 5.2, idempotency_keys). */
  static hashRequest(method: string, path: string, body: unknown): string {
    return createHash('sha256')
      .update(`${method.toUpperCase()} ${path} ${JSON.stringify(body)}`)
      .digest('hex');
  }

  /**
   * Claims the key for this request. Returns null when the request is new
   * and may run, or the stored response when it already finished. A key
   * still in progress answers 409; a key used with another body answers 422.
   */
  async begin(
    userId: bigint,
    key: string,
    requestHash: string,
    attempt = 1,
  ): Promise<StoredResponse | null> {
    const claimed = await this.prisma.$queryRaw<{ key: string }[]>`
      INSERT INTO idempotency_keys (user_id, key, request_hash, state)
      VALUES (${userId}, ${key}::uuid, ${requestHash}, 'IN_PROGRESS')
      ON CONFLICT (user_id, key) DO NOTHING
      RETURNING key::text`;
    if (claimed.length > 0) {
      return null;
    }

    const [existing] = await this.prisma.$queryRaw<KeyRow[]>`
      SELECT request_hash AS "requestHash", state,
             response_code AS "responseCode", response_body AS "responseBody"
      FROM idempotency_keys
      WHERE user_id = ${userId} AND key = ${key}::uuid`;
    if (!existing && attempt < 3) {
      // Released by a failed attempt between our two statements: try again.
      return this.begin(userId, key, requestHash, attempt + 1);
    }
    if (!existing) {
      throw problem(
        409,
        'IDEMPOTENCY_IN_PROGRESS',
        'Request in progress',
        'A request with this Idempotency-Key is still being processed',
      );
    }
    if (existing.requestHash !== requestHash) {
      throw problem(
        422,
        'IDEMPOTENCY_KEY_REUSED',
        'Idempotency key reused',
        'This Idempotency-Key was already used for a different request; use a new key',
      );
    }
    if (existing.state !== 'DONE' || existing.responseCode === null) {
      throw problem(
        409,
        'IDEMPOTENCY_IN_PROGRESS',
        'Request in progress',
        'A request with this Idempotency-Key is still being processed',
      );
    }
    return { status: existing.responseCode, body: existing.responseBody };
  }

  /**
   * Stores the final answer. Pass the open transaction so a success is saved
   * in the same commit as the money it moved (SRS 2.2 step 7).
   */
  async complete(
    client: Prisma.TransactionClient | PrismaService,
    userId: bigint,
    key: string,
    response: { status: number; body: Prisma.InputJsonValue },
  ): Promise<void> {
    await client.$executeRaw`
      UPDATE idempotency_keys
      SET state = 'DONE',
          response_code = ${response.status},
          response_body = ${JSON.stringify(response.body)}::jsonb
      WHERE user_id = ${userId} AND key = ${key}::uuid`;
  }

  /**
   * Frees the key after an unexpected failure. Nothing was committed, so a
   * retry with the same key may safely run again.
   */
  async release(userId: bigint, key: string): Promise<void> {
    await this.prisma.$executeRaw`
      DELETE FROM idempotency_keys
      WHERE user_id = ${userId} AND key = ${key}::uuid AND state = 'IN_PROGRESS'`;
  }
}
