import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import Dashboard from './Dashboard';

vi.mock('../lib/api', () => ({ api: { get: vi.fn() } }));

const get = vi.mocked(api.get);

const empty = { items: [], page: 1, size: 5, total: 0, totalPages: 0 };

function serve(responses: Record<string, unknown>) {
  get.mockImplementation((url: string) =>
    url in responses
      ? Promise.resolve({ data: responses[url] })
      : Promise.reject(new Error('Network Error')),
  );
}

const renderDashboard = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  );

const me = { fullName: 'Nadia Islam', mobile: '01911222333' };

describe('customer dashboard', () => {
  beforeEach(() => {
    get.mockReset();
  });

  it('shows a new customer their own details, ৳ 0.00 and an empty ledger', async () => {
    serve({
      '/me': me,
      '/wallet': { walletNumber: me.mobile, balance: '0.00' },
      '/transactions': empty,
    });
    renderDashboard();

    expect(await screen.findByText('৳ 0.00')).toBeInTheDocument();
    expect(await screen.findByText('Account: Nadia Islam')).toBeInTheDocument();
    expect(screen.getByText('Wallet: 01911222333')).toBeInTheDocument();
    expect(await screen.findByText('No transactions yet.')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith(
      '/transactions',
      expect.objectContaining({ params: { page: 1, size: 5 } }),
    );
  });

  it('lists real transactions with their direction', async () => {
    serve({
      '/me': me,
      '/wallet': { walletNumber: me.mobile, balance: '1500.00' },
      '/transactions': {
        ...empty,
        total: 1,
        totalPages: 1,
        items: [
          {
            reference: 'PF-20261110-AAAA1111',
            type: 'CASH_IN',
            status: 'COMPLETED',
            amount: '1500.00',
            direction: 'IN',
            sender: { walletNumber: '01811000000', name: 'Agent O***' },
            receiver: { walletNumber: me.mobile, name: me.fullName },
            balanceAfter: '1500.00',
            createdAt: '2026-11-10T08:15:02.000Z',
          },
        ],
      },
    });
    renderDashboard();

    expect(await screen.findByText('+ ৳ 1,500.00')).toBeInTheDocument();
    expect(screen.getByText('Cash-in from Agent O***')).toBeInTheDocument();
  });

  it('shows errors, not made-up values, when the API fails', async () => {
    serve({});
    renderDashboard();

    expect(
      await screen.findByText('Your balance could not be loaded.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/৳/)).not.toBeInTheDocument();
    expect(screen.queryByText('No transactions yet.')).not.toBeInTheDocument();
  });
});
