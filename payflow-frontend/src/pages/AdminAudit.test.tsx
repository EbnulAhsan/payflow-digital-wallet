import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditLogItem, AuditLogPage } from '../admin/auditApi';
import { api } from '../lib/api';
import AdminAudit from './AdminAudit';

vi.mock('../lib/api', () => ({ api: { get: vi.fn() } }));

const get = vi.mocked(api.get);

const admin = {
  id: '1',
  fullName: 'PayFlow Demo Admin',
  mobile: '01711000004',
  role: 'ADMIN' as const,
};

const entry = (overrides: Partial<AuditLogItem> = {}): AuditLogItem => ({
  id: '41',
  // 10:30:05 in Dhaka (UTC+6).
  createdAt: '2026-12-09T04:30:05.000Z',
  action: 'ACCOUNT_DEACTIVATED',
  actor: admin,
  entity: {
    type: 'USER',
    id: '7',
    label: 'Rahim Uddin · 01711000007',
    user: { id: '7', fullName: 'Rahim Uddin', mobile: '01711000007' },
    reference: null,
  },
  before: { status: 'ACTIVE', statusReason: null },
  after: {
    status: 'INACTIVE',
    statusReason: 'Suspicious activity',
    revokedSessions: 2,
    cancelledCashoutRequestIds: [],
  },
  ipAddress: '203.0.113.7',
  requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
  ...overrides,
});

const allocation = entry({
  id: '42',
  action: 'FUND_ALLOCATED',
  entity: {
    type: 'TRANSACTION',
    id: '12',
    label: 'PF-20261209-AB12CD34',
    user: { id: '2', fullName: 'Agent Mirpur', mobile: '01811000001' },
    reference: 'PF-20261209-AB12CD34',
  },
  before: { agentWalletBalance: '0.00', treasuryBalance: '0.00' },
  after: {
    agentWalletBalance: '100000.00',
    treasuryBalance: '-100000.00',
    reference: 'PF-20261209-AB12CD34',
    amount: '100000.00',
    note: 'Opening float',
  },
});

const lockout = entry({
  id: '43',
  action: 'ACCOUNT_LOCKED',
  actor: null,
  ipAddress: null,
  before: { lockedUntil: null },
  after: { lockedUntil: '2026-12-09T04:45:05.000Z', failedLogins: 5 },
});

const pageOf = (items: AuditLogItem[], total = items.length): AuditLogPage => ({
  items,
  page: 1,
  size: 20,
  total,
  totalPages: Math.max(1, Math.ceil(total / 20)),
});

function problem(status: number, code: string, detail: string) {
  const headers = new AxiosHeaders();
  return new AxiosError('failed', String(status), undefined, undefined, {
    status,
    statusText: '',
    headers,
    config: { headers },
    data: { status, code, title: detail, detail, errors: [] },
  });
}

function renderPage() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <AdminAudit />
    </QueryClientProvider>,
  );
}

const lastParams = () =>
  (get.mock.calls.at(-1)?.[1] as { params: Record<string, unknown> }).params;

describe('Audit trail page (FR-ADM-07)', () => {
  beforeEach(() => {
    get.mockReset();
    get.mockResolvedValue({ data: pageOf([entry(), allocation, lockout]) });
  });

  it('shows a loading state, then each entry with the SRS columns', async () => {
    renderPage();
    expect(screen.getByText('Loading audit trail…')).toBeInTheDocument();

    const table = within(await screen.findByRole('table'));
    expect(
      table.getAllByRole('columnheader').map((cell) => cell.textContent),
    ).toEqual([
      'Time (Dhaka)',
      'Actor',
      'Action',
      'Entity',
      'Before',
      'After',
      'Details',
    ]);
    expect(get).toHaveBeenCalledWith(
      '/admin/audit-logs',
      expect.objectContaining({ params: expect.objectContaining({ page: 1 }) }),
    );

    const [first, second, third] = table.getAllByRole('row').slice(1);
    const row = within(first);
    expect(row.getByText(/09 Dec 2026, 10:30:05/)).toBeInTheDocument();
    expect(row.getByText('PayFlow Demo Admin')).toBeInTheDocument();
    expect(row.getByText('Admin')).toBeInTheDocument();
    expect(row.getByTitle('IP 203.0.113.7')).toBeInTheDocument();
    expect(row.getByText('Account deactivated')).toBeInTheDocument();
    expect(row.getByText('User #7')).toBeInTheDocument();
    expect(row.getByText('Rahim Uddin · 01711000007')).toBeInTheDocument();
    // Before and after, changed fields first and readable.
    expect(row.getByText('Active')).toBeInTheDocument();
    expect(row.getByText('Inactive')).toBeInTheDocument();
    expect(row.getByText('Suspicious activity')).toBeInTheDocument();
    expect(row.getByText('+1 more')).toBeInTheDocument();

    const money = within(second);
    expect(money.getByText('Funds allocated')).toBeInTheDocument();
    expect(money.getAllByText('PF-20261209-AB12CD34')).not.toHaveLength(0);
    expect(money.getAllByText('৳ 100,000.00')).not.toHaveLength(0);
    expect(money.getByText('−৳ 100,000.00')).toBeInTheDocument();

    const system = within(third);
    expect(system.getByText('System')).toBeInTheDocument();
    expect(system.getByText('Account locked')).toBeInTheDocument();
    expect(system.getByTitle('IP not recorded')).toBeInTheDocument();

    expect(screen.getByText('3 entries')).toBeInTheDocument();
  });

  it('searches only on Search, with every filter, then resets', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('table');
    const calls = get.mock.calls.length;

    await user.type(screen.getByLabelText('Actor'), ' Demo Admin ');
    await user.selectOptions(screen.getByLabelText('Action'), [
      'Funds allocated',
    ]);
    await user.type(screen.getByLabelText('Entity'), 'Rahim');
    await user.type(screen.getByLabelText('From date'), '2026-12-01');
    await user.type(screen.getByLabelText('To date'), '2026-12-09');
    expect(get.mock.calls.length).toBe(calls);

    await user.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() =>
      expect(lastParams()).toEqual({
        page: 1,
        size: 20,
        actor: 'Demo Admin',
        action: 'FUND_ALLOCATED',
        entity: 'Rahim',
        from: '2026-12-01',
        to: '2026-12-09',
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Reset' }));

    await waitFor(() =>
      expect(lastParams()).toEqual({
        page: 1,
        size: 20,
        actor: undefined,
        action: undefined,
        entity: undefined,
        from: undefined,
        to: undefined,
      }),
    );
    expect(screen.getByLabelText('Actor')).toHaveValue('');
    expect(screen.getByLabelText('Action')).toHaveValue('');
  });

  it('searches with Enter, and offers every action', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('table');

    const options = within(screen.getByLabelText('Action'))
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(options).toEqual([
      'All actions',
      'Account registered',
      'Account activated',
      'Account rejected',
      'Account deactivated',
      'Account reactivated',
      'Account updated',
      'Profile updated',
      'Account locked',
      'Agent created',
      'Password changed',
      'Funds allocated',
      'Cash-in',
      'Money sent',
      'Merchant payment',
      'Cash-out cancelled',
    ]);

    await user.type(screen.getByLabelText('Entity'), 'PF-20261209{Enter}');

    await waitFor(() => expect(lastParams().entity).toBe('PF-20261209'));
  });

  it('pages through the results', async () => {
    const user = userEvent.setup();
    get.mockResolvedValue({ data: pageOf([entry()], 45) });
    renderPage();
    await screen.findByRole('table');

    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(lastParams().page).toBe(2));
    expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument();
  });

  it('opens the full entry: IP, request ID, before and after', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('table');

    await user.click(
      screen.getByRole('button', {
        name: 'View details of Account deactivated on Rahim Uddin · 01711000007',
      }),
    );

    const dialog = within(
      await screen.findByRole('dialog', { name: 'Audit entry' }),
    );
    expect(dialog.getByText('203.0.113.7')).toBeInTheDocument();
    expect(
      dialog.getByText('0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55'),
    ).toBeInTheDocument();
    expect(
      dialog.getByText('PayFlow Demo Admin (Admin) · 01711000004 · ID 1'),
    ).toBeInTheDocument();
    const before = within(dialog.getByRole('region', { name: 'Before' }));
    const after = within(dialog.getByRole('region', { name: 'After' }));
    expect(before.getByText('Active')).toBeInTheDocument();
    expect(after.getByText('Sessions ended')).toBeInTheDocument();
    expect(after.getByText('Suspicious activity')).toHaveTextContent(
      '(changed)',
    );
    // Only readable fields: no raw JSON for admins to decode.
    expect(dialog.queryByText('Raw JSON')).not.toBeInTheDocument();
    expect(dialog.queryByText(/"revokedSessions"/)).not.toBeInTheDocument();

    await user.click(dialog.getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
  });

  it('says when a system entry has no IP and no prior state', async () => {
    const user = userEvent.setup();
    get.mockResolvedValue({
      data: pageOf([
        lockout,
        entry({ id: '44', action: 'AGENT_CREATED', before: null }),
      ]),
    });
    renderPage();
    await screen.findByRole('table');

    await user.click(
      screen.getAllByRole('button', { name: /^View details of/ })[0],
    );
    let dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('System (automatic change)')).toBeInTheDocument();
    expect(dialog.getByText('Not recorded')).toBeInTheDocument();
    await user.keyboard('{Escape}');

    await user.click(
      screen.getAllByRole('button', { name: /^View details of/ })[1],
    );
    dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Nothing (no prior state)')).toBeInTheDocument();
  });

  it('shows an empty state that depends on the filters', async () => {
    const user = userEvent.setup();
    get.mockResolvedValue({ data: pageOf([]) });
    renderPage();

    expect(await screen.findByText('No audit entries')).toBeInTheDocument();
    expect(
      screen.getByText(/actions and account changes will appear here/),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText('Actor'), 'Nobody{Enter}');

    expect(
      await screen.findByText(/Nothing matches these filters/),
    ).toBeInTheDocument();
  });

  it('shows the API problem and retries', async () => {
    const user = userEvent.setup();
    get.mockRejectedValueOnce(
      problem(422, 'RANGE_TOO_LONG', 'Choose a range of at most 366 days'),
    );
    renderPage();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Choose a range of at most 366 days');

    await user.click(within(alert).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('table')).toBeInTheDocument();
  });

  it('shows one card per entry on phones', async () => {
    renderPage();
    await screen.findByRole('table');

    const cards = screen.getAllByRole('listitem');
    expect(cards).toHaveLength(3);
    expect(within(cards[2]).getByText('System')).toBeInTheDocument();
    expect(
      within(cards[1]).getByRole('button', { name: 'View details' }),
    ).toBeInTheDocument();
  });
});
