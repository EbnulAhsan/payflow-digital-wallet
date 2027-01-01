import { expect, type Page } from '@playwright/test';

export const CLEANUP_REASON = 'WAL-40 E2E cleanup';

// A signed-in page and the access token from its own login.
export interface Session {
  page: Page;
  accessToken: string;
}

interface Transaction {
  reference: string;
  amount: string;
  direction: 'IN' | 'OUT';
  balanceAfter: string | null;
}

interface AuditLog {
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  entity: { reference: string | null };
}

interface User {
  id: string;
  mobile: string;
  status: 'PENDING' | 'ACTIVE' | 'INACTIVE' | 'REJECTED';
  statusReason: string | null;
}

// Runs fetch inside the page: the token then stays out of the report, while
// Playwright's own request client prints headers when a call fails.
async function callApi<T>(
  { page, accessToken }: Session,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: unknown,
): Promise<T> {
  const result = await page.evaluate(
    async (call) => {
      const response = await fetch(`/api/v1${call.path}`, {
        method: call.method,
        headers: {
          Authorization: `Bearer ${call.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: call.body,
        signal: AbortSignal.timeout(30_000),
      });
      return {
        status: response.status,
        body: (await response.json().catch(() => null)) as unknown,
      };
    },
    { method, path, accessToken, body: JSON.stringify(body) },
  );
  if (result.status !== 200) {
    const code = (result.body as { code?: string } | null)?.code ?? 'no code';
    throw new Error(`${method} ${path} returned ${result.status} (${code})`);
  }
  return result.body as T;
}

// The API sends money as decimal strings; count in poisha, not floats.
const poisha = (amount: unknown) => {
  expect(amount).toEqual(expect.stringMatching(/^-?\d+\.\d{2}$/));
  return Number(String(amount).replace('.', ''));
};

// The API joins each transaction to the caller's own ledger entries, so one
// row with a balance means exactly one entry on that wallet.
export async function expectOwnEntry(
  session: Session,
  reference: string,
  expected: Omit<Transaction, 'reference' | 'balanceAfter'> & {
    balanceAfter: unknown;
  },
) {
  const { items } = await callApi<{ items: Transaction[] }>(
    session,
    'GET',
    '/transactions?page=1&size=100',
  );
  const own = items.filter((item) => item.reference.trim() === reference);
  expect(own, `own ledger entries of ${reference}`).toHaveLength(1);
  expect(own[0]).toMatchObject(expected);
}

// Checks how the transaction moved both balances. The API records them while
// both wallets are locked, so other activity cannot change the result.
// TODO(FR-ADM-06): GET /admin/transactions/{reference} does not exist yet. Once
// it does, assert exactly two ledger entries and the signed amount of each.
export async function expectTransfer(
  admin: Session,
  action: 'CASH_IN_COMPLETED' | 'SEND_MONEY_COMPLETED',
  reference: string,
  amount: string,
) {
  const [from, to] =
    action === 'CASH_IN_COMPLETED'
      ? ['agentWalletBalance', 'customerWalletBalance']
      : ['senderWalletBalance', 'recipientWalletBalance'];
  const { items } = await callApi<{ items: AuditLog[] }>(
    admin,
    'GET',
    `/admin/audit-logs?action=${action}&entity=${reference}`,
  );
  expect(items, `audit rows of ${reference}`).toHaveLength(1);
  const { before, after } = items[0];
  expect(after.amount).toBe(amount);
  expect(poisha(after[from]) - poisha(before[from]), 'debit').toBe(
    -poisha(amount),
  );
  expect(poisha(after[to]) - poisha(before[to]), 'credit').toBe(poisha(amount));
  return { fromAfter: after[from], toBefore: before[to], toAfter: after[to] };
}

// Retires one customer of this run. Nothing is deleted (BR-11, FR-ADM-08).
export async function retireCustomer(
  admin: Session,
  mobile: string,
): Promise<string> {
  const { items } = await callApi<{ items: User[] }>(
    admin,
    'GET',
    `/admin/users?q=${mobile}&role=CUSTOMER`,
  );
  const user = items.find((item) => item.mobile === mobile);
  if (!user) return 'was never registered';

  const path = `/admin/users/${user.id}`;
  if (user.status === 'PENDING') {
    await callApi(admin, 'PATCH', path, {
      status: 'REJECTED',
      reason: CLEANUP_REASON,
    });
  } else if (user.status === 'ACTIVE') {
    await callApi(admin, 'POST', `${path}/deactivate`, {
      reason: CLEANUP_REASON,
    });
  }

  const retired = await callApi<User>(admin, 'GET', path);
  const expected = user.status === 'PENDING' ? 'REJECTED' : 'INACTIVE';
  if (retired.status !== expected || retired.statusReason !== CLEANUP_REASON) {
    throw new Error(`is ${retired.status}, expected ${expected}`);
  }
  return `is ${retired.status}`;
}
