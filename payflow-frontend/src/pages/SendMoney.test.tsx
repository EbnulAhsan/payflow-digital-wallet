import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import SendMoney from './SendMoney';

vi.mock('../lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

const get = vi.mocked(api.get);
const post = vi.mocked(api.post);

const result = {
  reference: 'PF-20261110-7Q2K9XAB',
  type: 'SEND_MONEY',
  status: 'COMPLETED',
  amount: '3000.00',
  from: { walletNumber: '01711000001', name: 'Rahim Uddin' },
  to: { walletNumber: '01711000002', name: 'Karim H***' },
  balanceAfter: '5000.00',
  note: 'Rent share',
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

async function fillAndReview(
  number = '01711000002',
  amount = '3000',
  note = 'Rent share',
  queryClient = new QueryClient(),
) {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={queryClient}>
      <SendMoney />
    </QueryClientProvider>,
  );
  await user.type(screen.getByLabelText('Recipient wallet number'), number);
  if (/^01[3-9]\d{8}$/.test(number)) {
    await screen.findByText(/Customer: Karim H\*\*\*/);
  }
  await user.type(screen.getByLabelText('Amount (৳)'), amount);
  if (note) await user.type(screen.getByLabelText('Note (optional)'), note);
  await user.click(screen.getByRole('button', { name: 'Review transfer' }));
  return user;
}

const confirm = () => screen.findByRole('button', { name: 'Confirm send' });

beforeEach(() => {
  vi.clearAllMocks();
  get.mockImplementation((url: string) =>
    Promise.resolve({
      data:
        url === '/wallet'
          ? { walletNumber: '01711000001', balance: '8000.00' }
          : {
              walletNumber: '01711000002',
              name: 'Karim H***',
              role: 'CUSTOMER',
            },
    }),
  );
});

describe('Send money screen (FR-TXN-02)', () => {
  it('looks up and previews the recipient before confirmation', async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SendMoney />
      </QueryClientProvider>,
    );
    await user.type(
      screen.getByLabelText('Recipient wallet number'),
      '01711000002',
    );

    expect(get).toHaveBeenCalledWith(
      '/wallets/lookup',
      expect.objectContaining({ params: { number: '01711000002' } }),
    );
    expect(
      await screen.findByText(/Customer: Karim H\*\*\*/),
    ).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Amount (৳)'), '3000');
    await user.type(screen.getByLabelText('Note (optional)'), 'Rent share');
    await user.click(screen.getByRole('button', { name: 'Review transfer' }));
    expect(screen.getByText('Karim H*** (CUSTOMER)')).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('shows the balance after send in the review before confirming', async () => {
    await fillAndReview();

    expect(screen.getByText('Balance after send')).toBeInTheDocument();
    expect(
      screen.getByText('৳ 5,000.00', { selector: 'dd' }),
    ).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    expect(await confirm()).toBeEnabled();
  });

  it('can review and send when the wallet balance fails to load', async () => {
    get.mockImplementation((url: string) =>
      url === '/wallet'
        ? Promise.reject(new AxiosError('wallet unavailable'))
        : Promise.resolve({
            data: {
              walletNumber: '01711000002',
              name: 'Karim H***',
              role: 'CUSTOMER',
            },
          }),
    );
    post.mockResolvedValue({ data: result });
    const user = userEvent.setup();
    render(
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: { queries: { retry: false } },
          })
        }
      >
        <SendMoney />
      </QueryClientProvider>,
    );

    await user.type(
      screen.getByLabelText('Recipient wallet number'),
      '01711000002',
    );
    await screen.findByText(/Customer: Karim H\*\*\*/);
    await user.type(screen.getByLabelText(/Amount/), '3000');
    await screen.findByText('Your balance could not be loaded.');
    await user.click(screen.getByRole('button', { name: 'Review transfer' }));

    expect(await confirm()).toBeEnabled();
    expect(screen.queryByText('Balance after send')).not.toBeInTheDocument();
    await user.click(await confirm());

    expect(await screen.findByRole('status')).toHaveTextContent(
      'PF-20261110-7Q2K9XAB',
    );
    expect(post).toHaveBeenCalledWith(
      '/transactions/send',
      expect.objectContaining({ toWalletNumber: '01711000002' }),
      expect.any(Object),
    );
  });

  it('uses the successful send balance for the next review while refresh fails', async () => {
    let walletRequests = 0;
    get.mockImplementation((url: string) => {
      if (url === '/wallet') {
        walletRequests += 1;
        return walletRequests === 1
          ? Promise.resolve({
              data: { walletNumber: '01711000001', balance: '8000.00' },
            })
          : Promise.reject(new AxiosError('wallet refresh failed'));
      }
      return Promise.resolve({
        data: {
          walletNumber: '01711000002',
          name: 'Karim H***',
          role: 'CUSTOMER',
        },
      });
    });
    post.mockResolvedValue({ data: result });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const user = await fillAndReview(
      '01711000002',
      '3000',
      'Rent share',
      queryClient,
    );
    await user.click(await confirm());
    expect(await screen.findByRole('status')).toHaveTextContent(
      'PF-20261110-7Q2K9XAB',
    );

    await user.type(
      screen.getByLabelText('Recipient wallet number'),
      '01711000002',
    );
    await user.type(screen.getByLabelText(/Amount/), '1000');
    await user.click(screen.getByRole('button', { name: 'Review transfer' }));

    expect(
      screen.getByText(/4,000\.00/, { selector: 'dd' }),
    ).toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('does not send until confirmed, then shows the reference and new balance', async () => {
    post.mockResolvedValue({ data: result });
    const user = await fillAndReview();

    expect(post).not.toHaveBeenCalled();
    await user.click(await confirm());

    expect(await screen.findByRole('status')).toHaveTextContent(
      'PF-20261110-7Q2K9XAB',
    );
    expect(screen.getByRole('status')).toHaveTextContent('৳ 5,000.00');
    expect(post).toHaveBeenCalledWith(
      '/transactions/send',
      {
        toWalletNumber: '01711000002',
        amount: '3000',
        note: 'Rent share',
      },
      expect.objectContaining({
        headers: { 'Idempotency-Key': expect.any(String) },
      }),
    );
  });

  it.each([
    ['0171', '3000', 'Enter an 11-digit wallet number like 01711000002'],
    ['01711000002', '9.99', 'The smallest amount is 10.00'],
    ['01711000002', '25000.01', 'The largest amount is 25,000.00'],
  ])(
    'refuses invalid wallet or amount %s / %s before review',
    async (number, amount, message) => {
      await fillAndReview(number, amount, '');

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Confirm send' }),
      ).not.toBeInTheDocument();
      expect(post).not.toHaveBeenCalled();
    },
  );

  it('shows insufficient balance next to the amount', async () => {
    post.mockRejectedValue(
      problem(422, 'INSUFFICIENT_BALANCE', 'Your balance is not enough'),
    );
    const user = await fillAndReview();
    await user.click(await confirm());

    expect(
      await screen.findByText('Your balance is not enough'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Amount (৳)')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
  });

  it('reuses the key when the response is lost', async () => {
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
      await screen.findByRole('button', { name: 'Sending…' }),
    ).toBeDisabled();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('does not allow review when recipient lookup rejects the number', async () => {
    get.mockImplementation((url: string) =>
      url === '/wallet'
        ? Promise.resolve({
            data: { walletNumber: '01711000001', balance: '8000.00' },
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
        <SendMoney />
      </QueryClientProvider>,
    );
    await user.type(
      screen.getByLabelText('Recipient wallet number'),
      '01711000002',
    );
    await user.type(screen.getByLabelText('Amount (৳)'), '3000');

    expect(
      await screen.findByText(
        'The wallet number does not belong to an active customer',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Review transfer' }),
    ).toBeDisabled();
    expect(post).not.toHaveBeenCalled();
  });

  it('explains that an inactive recipient cannot receive money', async () => {
    get.mockImplementation((url: string) =>
      url === '/wallet'
        ? Promise.resolve({
            data: { walletNumber: '01711000001', balance: '8000.00' },
          })
        : Promise.reject(
            problem(
              422,
              'RECIPIENT_INACTIVE',
              'This customer account is inactive and cannot receive money',
            ),
          ),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SendMoney />
      </QueryClientProvider>,
    );

    await user.type(
      screen.getByLabelText('Recipient wallet number'),
      '01711000002',
    );
    await user.type(screen.getByLabelText('Amount (৳)'), '3000');

    expect(
      await screen.findByText(
        'This customer account is inactive and cannot receive money',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Review transfer' }),
    ).toBeDisabled();
    expect(post).not.toHaveBeenCalled();
  });

  it('shows a clear inactive-recipient error if the account becomes inactive after lookup', async () => {
    post.mockRejectedValue(
      problem(422, 'RECIPIENT_INACTIVE', 'The recipient account is not active'),
    );
    const user = await fillAndReview();
    await user.click(await confirm());

    expect(
      await screen.findByText('The recipient account is not active'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Recipient wallet number')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
  });
});
