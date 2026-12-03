import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

process.env.JWT_ACCESS_SECRET ??= 'test-secret-with-at-least-thirty-two-bytes';
process.env.NODE_ENV = 'test';

// WAL-14: the transaction and ledger rules that the database itself enforces
// (unique references, completed transactions are final, ledger entries are
// append-only). Runs against the real PostgreSQL database as the application
// role, skipped unless RUN_DB_E2E=true.
//
// Every test works inside a database transaction that is always rolled back,
// so no transaction or ledger row is left behind (a COMPLETED transaction can
// never be deleted, and the seed checks in seed-db.e2e-spec.ts must still
// hold).
const describeWithDb =
  process.env.RUN_DB_E2E === 'true' ? describe : describe.skip;

class Rollback extends Error {}

type Tx = Prisma.TransactionClient;

describeWithDb('WAL-14 transaction and ledger rules in PostgreSQL', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  // Runs `work` in a transaction and always rolls it back.
  async function inRolledBackTransaction(work: (tx: Tx) => Promise<void>) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          await work(tx);
          throw new Rollback('rollback');
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);
  }

  const uniqueMobile = () => `017${randomInt(10_000_000, 99_999_999)}`;
  // CHAR(20): 'T' + 13-digit timestamp + 6 random digits.
  const uniqueReference = () => `T${Date.now()}${randomInt(100_000, 999_999)}`;

  async function createUserWithWallet(tx: Tx, label: string) {
    const user = await tx.user.create({
      data: {
        fullName: `WAL-14 ${label}`,
        mobile: uniqueMobile(),
        email: `wal14-${label}-${Date.now()}-${randomInt(100_000)}@example.test`,
        passwordHash: 'not-a-real-hash',
        role: 'CUSTOMER',
        status: 'ACTIVE',
      },
    });
    const wallet = await tx.wallet.create({ data: { userId: user.id } });
    return { user, wallet };
  }

  // A PENDING SEND_MONEY transaction of 10.00 BDT between two new wallets.
  async function createPendingTransaction(tx: Tx) {
    const sender = await createUserWithWallet(tx, 'sender');
    const receiver = await createUserWithWallet(tx, 'receiver');
    const reference = uniqueReference();
    const [row] = await tx.$queryRaw<{ id: bigint }[]>`
      INSERT INTO transactions
        (reference, type, amount, from_wallet_id, to_wallet_id, initiated_by)
      VALUES
        (${reference}, 'SEND_MONEY', 10.00, ${sender.wallet.id},
         ${receiver.wallet.id}, ${sender.user.id})
      RETURNING id`;
    return { id: row.id, reference, sender, receiver };
  }

  const complete = (tx: Tx, id: bigint) =>
    tx.$executeRaw`
      UPDATE transactions SET status = 'COMPLETED', completed_at = now()
      WHERE id = ${id}`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('refuses a second transaction with the same reference', async () => {
    await inRolledBackTransaction(async (tx) => {
      const first = await createPendingTransaction(tx);

      await expect(
        tx.$executeRaw`
          INSERT INTO transactions
            (reference, type, amount, from_wallet_id, to_wallet_id, initiated_by)
          VALUES
            (${first.reference}, 'SEND_MONEY', 5.00, ${first.sender.wallet.id},
             ${first.receiver.wallet.id}, ${first.sender.user.id})`,
      ).rejects.toThrow(/23505|transactions_reference_key|duplicate key/i);
    });
  });

  it('lets a PENDING transaction become COMPLETED', async () => {
    await inRolledBackTransaction(async (tx) => {
      const { id } = await createPendingTransaction(tx);

      await complete(tx, id);

      const [row] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text AS status FROM transactions WHERE id = ${id}`;
      expect(row.status).toBe('COMPLETED');
    });
  });

  it('refuses to update a COMPLETED transaction (BR-02)', async () => {
    await inRolledBackTransaction(async (tx) => {
      const { id } = await createPendingTransaction(tx);
      await complete(tx, id);

      await expect(
        tx.$executeRaw`UPDATE transactions SET note = 'changed' WHERE id = ${id}`,
      ).rejects.toThrow(/cannot be updated/i);
    });
  });

  it('refuses to move a COMPLETED transaction back to another status', async () => {
    await inRolledBackTransaction(async (tx) => {
      const { id } = await createPendingTransaction(tx);
      await complete(tx, id);

      await expect(
        tx.$executeRaw`UPDATE transactions SET status = 'PENDING' WHERE id = ${id}`,
      ).rejects.toThrow(/cannot be updated/i);
    });
  });

  it('refuses to delete a COMPLETED transaction (BR-02)', async () => {
    await inRolledBackTransaction(async (tx) => {
      const { id } = await createPendingTransaction(tx);
      await complete(tx, id);

      // The application role has no DELETE grant; the trigger also stops the
      // database owner.
      await expect(
        tx.$executeRaw`DELETE FROM transactions WHERE id = ${id}`,
      ).rejects.toThrow(/permission denied|cannot be deleted/i);
    });
  });

  it('refuses to change or remove a ledger entry (append-only)', async () => {
    await inRolledBackTransaction(async (tx) => {
      const { id, sender } = await createPendingTransaction(tx);
      await tx.$executeRaw`
        INSERT INTO ledger_entries (transaction_id, wallet_id, amount, balance_after)
        VALUES (${id}, ${sender.wallet.id}, -10.00, 0.00)`;

      await expect(
        tx.$executeRaw`UPDATE ledger_entries SET amount = -1.00 WHERE transaction_id = ${id}`,
      ).rejects.toThrow(/permission denied/i);
    });

    await inRolledBackTransaction(async (tx) => {
      const { id, sender } = await createPendingTransaction(tx);
      await tx.$executeRaw`
        INSERT INTO ledger_entries (transaction_id, wallet_id, amount, balance_after)
        VALUES (${id}, ${sender.wallet.id}, -10.00, 0.00)`;

      await expect(
        tx.$executeRaw`DELETE FROM ledger_entries WHERE transaction_id = ${id}`,
      ).rejects.toThrow(/permission denied/i);
    });
  });

  it('refuses two ledger entries of one transaction on the same wallet', async () => {
    await inRolledBackTransaction(async (tx) => {
      const { id, sender } = await createPendingTransaction(tx);
      await tx.$executeRaw`
        INSERT INTO ledger_entries (transaction_id, wallet_id, amount, balance_after)
        VALUES (${id}, ${sender.wallet.id}, -10.00, 0.00)`;

      await expect(
        tx.$executeRaw`
          INSERT INTO ledger_entries (transaction_id, wallet_id, amount, balance_after)
          VALUES (${id}, ${sender.wallet.id}, 10.00, 10.00)`,
      ).rejects.toThrow(/23505|duplicate key/i);
    });
  });

  it('refuses a ledger entry of zero', async () => {
    await inRolledBackTransaction(async (tx) => {
      const { id, sender } = await createPendingTransaction(tx);

      await expect(
        tx.$executeRaw`
          INSERT INTO ledger_entries (transaction_id, wallet_id, amount, balance_after)
          VALUES (${id}, ${sender.wallet.id}, 0.00, 0.00)`,
      ).rejects.toThrow(/23514|violates check constraint/i);
    });
  });
});
