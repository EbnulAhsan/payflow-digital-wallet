import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import CashIn from './CashIn';

vi.mock('../lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

const get = vi.mocked(api.get);
const post = vi.mocked(api.post);

const result = {
  reference: 'PF-20261110-7Q2K9XAB',
  type: 'CASH_IN',
  status: 'COMPLETED',
  amount: '5000.00',
  from: { walletNumber: '01811000001', name: 'Agent Mirpur' },
  to: { walletNumber: '01711000001', name: 'Rahim U***' },
  balanceAfter: '95000.00',
  createdAt: '2026-11-10T08:15:02.114Z',
  completedAt: '2026-11-10T08:15:02.131Z',
};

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

const keyOf = (call: number) =>
  (post.mock.calls[call][2]?.headers as Record<string, string>)[
    'Idempotency-Key'
  ];

function renderCashIn(queryClient = new QueryClient()) {
  render(
    <QueryClientProvider client={queryClient}>
      <CashIn />
    </QueryClientProvider>,
  );
  return queryClient;
}

async function fillAndReview(
  number = '01711000001',
  amount = '5000',
  queryClient = new QueryClient(),
) {
  const user = userEvent.setup();
  renderCashIn(queryClient);
  await user.type(screen.getByLabelText('Customer wallet number'), number);
  if (/^01[3-9]\d{8}$/.test(number)) {
    await screen.findByText(/Customer: Rahim U\*\*\*/);
  }
  await user.type(screen.getByLabelText('Amount (৳)'), amount);
  await user.click(screen.getByRole('button', { name: 'Review cash-in' }));
  return user;
}

const confirm = () => screen.findByRole('button', { name: 'Confirm cash-in' });

beforeEach(() => {
  vi.clearAllMocks();
  get.mockImplementation((url: string) =>
    Promise.resolve({
      data:
        url === '/wallet'
          ? { walletNumber: '01811000001', balance: '100000.00' }
          : {
              walletNumber: '01711000001',
              name: 'Rahim U***',
              role: 'CUSTOMER',
            },
    }),
  );
});

describe('Cash-in screen (FR-TXN-01)', () => {
  it('looks up and previews the customer before allowing confirmation', async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CashIn />
      </QueryClientProvider>,
    );
    await user.type(
      screen.getByLabelText('Customer wallet number'),
      '01711000001',
    );

    expect(get).toHaveBeenCalledWith(
      '/wallets/lookup',
      expect.objectContaining({
        params: { number: '01711000001' },
      }),
    );
    expect(
      await screen.findByText(/Customer: Rahim U\*\*\*/),
    ).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Amount (৳)'), '5000');
    await user.click(screen.getByRole('button', { name: 'Review cash-in' }));
    expect(screen.getByText(/Rahim U\*\*\*/)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('sends nothing until confirmed, then shows the reference and new float', async () => {
    post.mockResolvedValue({ data: result });
    const user = await fillAndReview();

    const button = await confirm();
    expect(post).not.toHaveBeenCalled();
    await user.click(button);

    expect(await screen.findByRole('status')).toHaveTextContent(
      'PF-20261110-7Q2K9XAB',
    );
    expect(screen.getByRole('status')).toHaveTextContent('৳ 95,000.00');
    expect(post).toHaveBeenCalledWith(
      '/transactions/cash-in',
      { toWalletNumber: '01711000001', amount: '5000' },
      expect.anything(),
    );
  });

  it('keeps the successful float when its wallet refresh fails', async () => {
    let walletRequests = 0;
    get.mockImplementation((url: string) => {
      if (url === '/wallet') {
        walletRequests += 1;
        return walletRequests === 1
          ? Promise.resolve({
              data: { walletNumber: '01811000001', balance: '100000.00' },
            })
          : Promise.reject(new AxiosError('wallet refresh failed'));
      }
      return Promise.resolve({
        data: {
          walletNumber: '01711000001',
          name: 'Rahim U***',
          role: 'CUSTOMER',
        },
      });
    });
    post.mockResolvedValue({ data: result });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const user = await fillAndReview('01711000001', '5000', queryClient);
    await user.click(await confirm());

    expect(await screen.findByRole('status')).toHaveTextContent(
      'PF-20261110-7Q2K9XAB',
    );
    expect(queryClient.getQueryData(['wallet'])).toEqual({
      walletNumber: '01811000001',
      balance: '95000.00',
    });
  });

  it.each([
    ['0171', '500', 'Enter an 11-digit wallet number like 01711000001'],
    ['01711000001', '9.99', 'The smallest amount is 10.00'],
    ['01711000001', '25000.01', 'The largest amount is 25,000.00'],
  ])('refuses %s / %s before review', async (number, amount, message) => {
    await fillAndReview(number, amount);

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Confirm cash-in' }),
    ).not.toBeInTheDocument();
  });

  it('shows an insufficient float next to the amount', async () => {
    post.mockRejectedValue(
      problem(422, 'INSUFFICIENT_BALANCE', 'Your float is not enough'),
    );
    const user = await fillAndReview();
    await user.click(await confirm());

    expect(
      await screen.findByText('Your float is not enough'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Amount (৳)')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
  });

  it('reuses the key when the answer was lost', async () => {
    post
      .mockRejectedValueOnce(new AxiosError('timeout'))
      .mockResolvedValueOnce({ data: result });
    const user = await fillAndReview();
    await user.click(await confirm());
    await screen.findByRole('alert');
    await user.click(await confirm());
    await screen.findByRole('status');

    expect(keyOf(1)).toBe(keyOf(0));
  });

  it('sends one request when Confirm is double-clicked (WAL-23)', async () => {
    post.mockReturnValue(new Promise(() => {}));
    const user = await fillAndReview();

    await user.dblClick(await confirm());

    expect(
      await screen.findByRole('button', { name: 'Depositing…' }),
    ).toBeDisabled();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('does not allow review when recipient lookup rejects the number', async () => {
    get.mockImplementation((url: string) =>
      url === '/wallet'
        ? Promise.resolve({
            data: { walletNumber: '01811000001', balance: '100000.00' },
          })
        : Promise.reject(
            problem(
              422,
              'INVALID_RECIPIENT',
              'The wallet number does not belong to an active customer',
            ),
          ),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CashIn />
      </QueryClientProvider>,
    );
    await user.type(
      screen.getByLabelText('Customer wallet number'),
      '01711000002',
    );
    await user.type(screen.getByLabelText('Amount (৳)'), '500');

    expect(
      await screen.findByText(
        'The wallet number does not belong to an active customer',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Review cash-in' }),
    ).toBeDisabled();
    expect(post).not.toHaveBeenCalled();
  });
  it('clears a stale preview after cash-in rejects the recipient', async () => {
    let lookupCalls = 0;
    get.mockImplementation((url: string) => {
      if (url === '/wallets/lookup') {
        lookupCalls += 1;
        return lookupCalls === 1
          ? Promise.resolve({
              data: {
                walletNumber: '01711000001',
                name: 'Rahim U***',
                role: 'CUSTOMER',
              },
            })
          : Promise.reject(
              problem(
                422,
                'INVALID_RECIPIENT',
                'The wallet number does not belong to an active customer',
              ),
            );
      }
      return Promise.resolve({
        data: { walletNumber: '01811000001', balance: '100000.00' },
      });
    });
    post.mockRejectedValue(
      problem(
        422,
        'INVALID_RECIPIENT',
        'The wallet number does not belong to an active customer',
      ),
    );
    const user = await fillAndReview();

    await user.click(await confirm());

    await vi.waitFor(() => expect(lookupCalls).toBe(2));
    expect(
      screen.getAllByText(
        'The wallet number does not belong to an active customer',
      ),
    ).toHaveLength(1);
    expect(
      screen.queryByText(/Customer: Rahim U\*\*\*/),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Review cash-in' }),
    ).toBeDisabled();
    expect(screen.getByLabelText('Customer wallet number')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(document.getElementById('cash-in-number-error')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Retry recipient lookup' }),
    ).not.toBeInTheDocument();
  });

  it('hides cached recipient data and disables review after a failed refetch', async () => {
    const queryClient = renderCashIn();
    const user = userEvent.setup();
    await user.type(
      screen.getByLabelText('Customer wallet number'),
      '01711000001',
    );
    await screen.findByText(/Customer: Rahim U\*\*\*/);

    get.mockImplementation((url: string) =>
      url === '/wallet'
        ? Promise.resolve({
            data: { walletNumber: '01811000001', balance: '100000.00' },
          })
        : Promise.reject(new AxiosError('Network Error')),
    );
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: ['wallet-recipient-lookup', '01711000001'],
        exact: true,
      });
    });
    await screen.findByRole('alert');

    expect(
      queryClient.getQueryData(['wallet-recipient-lookup', '01711000001']),
    ).toEqual({
      walletNumber: '01711000001',
      name: 'Rahim U***',
      role: 'CUSTOMER',
    });
    expect(
      screen.queryByText(/Customer: Rahim U\*\*\*/),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Review cash-in' }),
    ).toBeDisabled();
    expect(
      await screen.findByRole('button', { name: 'Retry recipient lookup' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Customer wallet number')).toHaveAttribute(
      'aria-describedby',
      'cash-in-number-error',
    );
    expect(post).not.toHaveBeenCalled();
  });
});
