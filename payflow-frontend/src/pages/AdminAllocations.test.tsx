import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AllocationItem, AllocationPage } from '../admin/allocationsApi';
import type { UserSummary } from '../admin/usersApi';
import { api } from '../lib/api';
import AdminAllocations from './AdminAllocations';

vi.mock('../lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

const get = vi.mocked(api.get);
const post = vi.mocked(api.post);

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const agent = (overrides: Partial<UserSummary>): UserSummary => ({
  id: '2',
  fullName: 'Agent Mirpur',
  mobile: '01811000001',
  email: 'mirpur@example.com',
  role: 'AGENT',
  status: 'ACTIVE',
  statusReason: null,
  mustResetPw: false,
  balance: '50000.00',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  ...overrides,
});
const mirpur = agent({});
const uttara = agent({
  id: '3',
  fullName: 'Agent Uttara',
  mobile: '01811000002',
  balance: '0.00',
});
const suspended = agent({
  id: '4',
  fullName: 'Agent Gone',
  mobile: '01811000003',
  status: 'INACTIVE',
});

const item = (overrides: Partial<AllocationItem> = {}): AllocationItem => ({
  reference: 'PF-20261110-7Q2K9XAB',
  status: 'COMPLETED',
  amount: '100000.00',
  note: 'Opening float',
  failureCode: null,
  agent: { id: '2', fullName: 'Agent Mirpur', mobile: '01811000001' },
  allocatedBy: { id: '1', fullName: 'PayFlow Demo Admin' },
  createdAt: '2026-11-10T08:15:02.114Z',
  completedAt: '2026-11-10T08:15:02.131Z',
  ...overrides,
});

const pageOf = (items: AllocationItem[]): AllocationPage => ({
  items,
  page: 1,
  size: 20,
  total: items.length,
  totalPages: Math.max(1, Math.ceil(items.length / 20)),
  treasuryBalance: '-200000.00',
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

let allocations: AllocationPage;

function respond() {
  get.mockImplementation(
    (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url === '/admin/allocations') {
        return Promise.resolve({ data: allocations });
      }
      // The picker asks for ACTIVE agents; the filter asks for all of them.
      const items =
        config?.params?.status === 'ACTIVE'
          ? [mirpur, uttara]
          : [mirpur, uttara, suspended];
      return Promise.resolve({
        data: { items, page: 1, size: 100, total: items.length, totalPages: 1 },
      });
    },
  );
}

function renderPage() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <AdminAllocations />
    </QueryClientProvider>,
  );
}

const lastListParams = () =>
  (
    get.mock.calls
      .filter(([url]) => url === '/admin/allocations')
      .at(-1)?.[1] as {
      params: Record<string, unknown>;
    }
  ).params;

describe('Allocations page (FR-ADM-05)', () => {
  beforeEach(() => {
    get.mockReset();
    post.mockReset();
    allocations = pageOf([
      item(),
      item({
        reference: 'PF-20261111-FAILED01',
        status: 'FAILED',
        failureCode: 'RECIPIENT_INACTIVE',
        amount: '2500.00',
        note: 'Top-up',
      }),
    ]);
    respond();
  });

  it('shows the treasury and the history with the SRS columns', async () => {
    renderPage();
    const table = within(await screen.findByRole('table'));

    expect(
      table.getAllByRole('columnheader').map((cell) => cell.textContent),
    ).toEqual([
      'Reference',
      'Date & Time (Dhaka)',
      'Agent',
      'Reason / Note',
      'Amount (৳)',
      'Allocated By',
      'Status',
    ]);
    const row = table
      .getAllByRole('row')
      .find((candidate) => candidate.textContent?.includes('7Q2K9XAB'))!;
    expect(row).toHaveTextContent('৳ 100,000.00');
    expect(row).toHaveTextContent('10 Nov 2026, 14:15');
    expect(row).toHaveTextContent('Opening float');
    expect(row).toHaveTextContent('PayFlow Demo Admin');
    expect(row).toHaveTextContent('Completed');
    expect(table.getByText('RECIPIENT_INACTIVE')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Treasury' })).toHaveTextContent(
      '−৳ 200,000.00',
    );
    expect(screen.getByText('2 allocations')).toBeInTheDocument();
  });

  it('filters by agent and Dhaka dates, then resets', async () => {
    renderPage();
    await screen.findByRole('table');

    await userEvent.selectOptions(screen.getByLabelText('Agent'), '3');
    await waitFor(() =>
      expect(lastListParams()).toMatchObject({ agentId: '3', page: 1 }),
    );
    // The filter lists every agent, also inactive ones.
    expect(
      within(screen.getByLabelText('Agent')).getByText(/Agent Gone/),
    ).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('From date'), '2026-11-01');
    await userEvent.type(screen.getByLabelText('To date'), '2026-11-30');
    await waitFor(() =>
      expect(lastListParams()).toMatchObject({
        agentId: '3',
        from: '2026-11-01',
        to: '2026-11-30',
      }),
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Reset filters' }),
    );
    await waitFor(() =>
      expect(lastListParams()).toEqual({
        page: 1,
        size: 20,
        agentId: undefined,
        from: undefined,
        to: undefined,
      }),
    );
  });

  it('shows a clear empty state for filters that match nothing', async () => {
    allocations = pageOf([]);
    renderPage();

    expect(await screen.findByText('No allocations')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows Problem Details from the API, e.g. RANGE_TOO_LONG', async () => {
    get.mockImplementation((url: string) =>
      url === '/admin/allocations'
        ? Promise.reject(
            problem(
              422,
              'RANGE_TOO_LONG',
              'Choose a range of at most 366 days',
            ),
          )
        : Promise.resolve({ data: { items: [] } }),
    );
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Choose a range of at most 366 days',
    );
  });
});

describe('Allocate funds dialog', () => {
  beforeEach(() => {
    get.mockReset();
    post.mockReset();
    allocations = pageOf([]);
    respond();
  });

  async function openDialog() {
    renderPage();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Allocate funds' }),
    );
    const dialog = within(
      screen.getByRole('dialog', { name: 'Allocate funds' }),
    );
    await dialog.findByRole('option', { name: /Agent Mirpur/ });
    return dialog;
  }

  async function fill(
    dialog: Awaited<ReturnType<typeof openDialog>>,
    values: { agent?: string; amount?: string; note?: string },
  ) {
    if (values.agent) {
      await userEvent.selectOptions(
        dialog.getByLabelText('Agent'),
        values.agent,
      );
    }
    if (values.amount) {
      await userEvent.type(dialog.getByLabelText('Amount (৳)'), values.amount);
    }
    if (values.note) {
      await userEvent.type(
        dialog.getByLabelText('Reason (required)'),
        values.note,
      );
    }
    await userEvent.click(
      dialog.getByRole('button', { name: 'Review allocation' }),
    );
  }

  const confirm = (dialog: Awaited<ReturnType<typeof openDialog>>) =>
    userEvent.click(dialog.getByRole('button', { name: 'Confirm allocation' }));

  it('lists only ACTIVE agents with their float', async () => {
    const dialog = await openDialog();

    const options = within(dialog.getByLabelText('Agent'))
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(options).toEqual([
      'Choose an agent',
      'Agent Mirpur · 01811000001 · float ৳ 50,000.00',
      'Agent Uttara · 01811000002 · float ৳ 0.00',
    ]);
  });

  it.each([
    [{}, 'Choose an agent'],
    [{ agent: '2', note: 'x' }, 'Enter an amount like 100000'],
    [{ agent: '2', amount: '10.005', note: 'x' }, 'at most 2 decimals'],
    [{ agent: '2', amount: '0', note: 'x' }, 'The amount must be above 0'],
    [{ agent: '2', amount: '100' }, 'A reason is required'],
  ])('checks %p before sending', async (values, message) => {
    const dialog = await openDialog();

    await fill(dialog, values);

    // The message is one of the field errors (role="alert").
    await waitFor(() =>
      expect(
        dialog
          .getAllByRole('alert')
          .some((alert) => new RegExp(message).test(alert.textContent ?? '')),
      ).toBe(true),
    );
    expect(post).not.toHaveBeenCalled();
  });

  it('allocates with an Idempotency-Key, shows the reference and reloads', async () => {
    post.mockResolvedValue({
      data: {
        reference: 'PF-20261208-ABCD1234',
        type: 'ALLOCATION',
        status: 'COMPLETED',
        amount: '100000.00',
        from: { walletNumber: null, name: 'Treasury' },
        to: { walletNumber: '01811000002', name: 'Agent Uttara' },
        balanceAfter: '100000.00',
        note: 'Opening float',
        createdAt: '2026-12-08T04:00:00.000Z',
        completedAt: '2026-12-08T04:00:00.000Z',
      },
    });
    const dialog = await openDialog();
    const loadsBefore = get.mock.calls.length;

    await fill(dialog, { agent: '3', amount: '100000', note: 'Opening float' });
    await confirm(dialog);

    expect(post).toHaveBeenCalledWith(
      '/admin/allocations',
      { agentId: '3', amount: '100000', note: 'Opening float' },
      { headers: { 'Idempotency-Key': expect.stringMatching(UUID) } },
    );
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Allocated ৳ 100,000.00 to Agent Uttara. Reference PF-20261208-ABCD1234. New float ৳ 100,000.00.',
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // The history and the agents' floats reload.
    await waitFor(() =>
      expect(get.mock.calls.length).toBeGreaterThan(loadsBefore),
    );
  });

  it('reuses the key when the same values are retried after a network failure, and uses a new one when they change', async () => {
    post.mockRejectedValue(new AxiosError('Network Error'));
    const dialog = await openDialog();

    await fill(dialog, { agent: '2', amount: '500', note: 'Top-up' });
    await confirm(dialog);
    await dialog.findByRole('alert');
    // Retrying from the confirmation step sends the very same values.
    await confirm(dialog);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    // Going back to change a value starts a new submission.
    await userEvent.click(dialog.getByRole('button', { name: 'Back' }));
    await userEvent.type(dialog.getByLabelText('Amount (৳)'), '0');
    await userEvent.click(
      dialog.getByRole('button', { name: 'Review allocation' }),
    );
    await confirm(dialog);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(3));

    const keys = post.mock.calls.map(
      (call) =>
        (call[2] as { headers: Record<string, string> }).headers[
          'Idempotency-Key'
        ],
    );
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('uses a new key after a refusal, so a retry is not answered with the stored refusal (WAL-23)', async () => {
    post
      .mockRejectedValueOnce(
        problem(
          422,
          'RECIPIENT_INACTIVE',
          'The agent is INACTIVE; only an ACTIVE agent can receive funds',
        ),
      )
      .mockRejectedValueOnce(new AxiosError('Network Error'));
    const dialog = await openDialog();

    await fill(dialog, { agent: '2', amount: '500', note: 'Top-up' });
    await confirm(dialog);
    await dialog.findByText(/only an ACTIVE agent can receive funds/);
    // Say the agent was reactivated: the same values are sent again.
    await userEvent.click(
      dialog.getByRole('button', { name: 'Review allocation' }),
    );
    await confirm(dialog);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));

    const keys = post.mock.calls.map(
      (call) =>
        (call[2] as { headers: Record<string, string> }).headers[
          'Idempotency-Key'
        ],
    );
    expect(keys[1]).toMatch(UUID);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('sends one request when Confirm is double-clicked (WAL-23)', async () => {
    post.mockReturnValue(new Promise(() => {}));
    const dialog = await openDialog();

    await fill(dialog, { agent: '2', amount: '500', note: 'Top-up' });
    await userEvent.dblClick(
      dialog.getByRole('button', { name: 'Confirm allocation' }),
    );

    expect(
      await dialog.findByRole('button', { name: 'Allocating…' }),
    ).toBeDisabled();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('finds an agent by name or by number', async () => {
    const dialog = await openDialog();
    const options = () =>
      within(dialog.getByLabelText('Agent'))
        .getAllByRole('option')
        .map((option) => option.textContent);

    await userEvent.type(
      dialog.getByLabelText('Search agent by name or number'),
      'uttara',
    );
    expect(options()).toEqual([
      'Choose an agent',
      'Agent Uttara · 01811000002 · float ৳ 0.00',
    ]);
    expect(dialog.getByRole('status')).toHaveTextContent('1 of 2 agents shown');

    await userEvent.clear(
      dialog.getByLabelText('Search agent by name or number'),
    );
    await userEvent.type(
      dialog.getByLabelText('Search agent by name or number'),
      '01811000001',
    );
    expect(options()).toEqual([
      'Choose an agent',
      'Agent Mirpur · 01811000001 · float ৳ 50,000.00',
    ]);
  });

  it('says so when no agent matches the search', async () => {
    const dialog = await openDialog();

    await userEvent.type(
      dialog.getByLabelText('Search agent by name or number'),
      'nobody',
    );

    expect(dialog.getByRole('status')).toHaveTextContent(
      'No active agent matches your search.',
    );
  });

  it('keeps the chosen agent when the search changes afterwards', async () => {
    const dialog = await openDialog();

    await userEvent.selectOptions(dialog.getByLabelText('Agent'), '3');
    await userEvent.type(
      dialog.getByLabelText('Search agent by name or number'),
      'mirpur',
    );

    expect(dialog.getByLabelText('Agent')).toHaveValue('3');
  });

  it('asks the admin to confirm before anything is sent, and Back keeps the values', async () => {
    const dialog = await openDialog();

    await fill(dialog, { agent: '3', amount: '2500.5', note: 'Eid float' });

    expect(post).not.toHaveBeenCalled();
    expect(dialog.getByText('Confirm this allocation')).toBeInTheDocument();
    expect(dialog.getByText('Agent Uttara · 01811000002')).toBeInTheDocument();
    expect(dialog.getByText('৳ 2,500.50')).toBeInTheDocument();
    expect(dialog.getByText('Eid float')).toBeInTheDocument();

    await userEvent.click(dialog.getByRole('button', { name: 'Back' }));

    expect(post).not.toHaveBeenCalled();
    expect(dialog.getByLabelText('Agent')).toHaveValue('3');
    expect(dialog.getByLabelText('Amount (৳)')).toHaveValue('2500.5');
    expect(dialog.getByLabelText('Reason (required)')).toHaveValue('Eid float');
  });

  it('puts RECIPIENT_INACTIVE next to the agent picker', async () => {
    post.mockRejectedValue(
      problem(
        422,
        'RECIPIENT_INACTIVE',
        'The agent is INACTIVE; only an ACTIVE agent can receive funds',
      ),
    );
    const dialog = await openDialog();

    await fill(dialog, { agent: '2', amount: '100', note: 'x' });
    await confirm(dialog);

    expect(
      await dialog.findByText(/only an ACTIVE agent can receive funds/),
    ).toBeInTheDocument();
    expect(dialog.getByLabelText('Agent')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
  });
});
