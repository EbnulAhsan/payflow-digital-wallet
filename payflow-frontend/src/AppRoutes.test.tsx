import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AppRoutes from './AppRoutes';
import AuthProvider from './auth/AuthProvider';
import type { AuthResponse, Role } from './auth/types';
import { api, refreshSession } from './lib/api';

// Only the network calls are replaced; the real routes, guards, layout and
// AuthProvider run (AC: navigation is filtered by role; logout clears the
// session; protected routes redirect to login).
vi.mock('./lib/api', () => ({
  api: {
    post: vi.fn().mockResolvedValue({}),
    get: vi.fn((url: string) =>
      Promise.resolve({
        data:
          url === '/wallet'
            ? { walletNumber: '01711000001', balance: '0.00' }
            : url === '/me'
              ? { fullName: 'Test User', mobile: '01711000001' }
              : { items: [], page: 1, size: 5, total: 0, totalPages: 0 },
      }),
    ),
  },
  refreshSession: vi.fn(),
}));

const refresh = vi.mocked(refreshSession);

const sessionFor = (role: Role, mustResetPw = false): AuthResponse => ({
  accessToken: 'token',
  tokenType: 'Bearer',
  expiresIn: 900,
  user: {
    id: '1',
    fullName: 'Test User',
    mobile: '01711000001',
    email: 'test@example.com',
    role,
    mustResetPw,
  },
});

function renderAt(path: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

const menu = () => within(screen.getByRole('navigation', { name: 'Main' }));

describe('role-based navigation', () => {
  beforeEach(() => {
    refresh.mockReset();
    vi.mocked(api.post).mockClear();
  });

  it.each<[Role, string, string[]]>([
    [
      'CUSTOMER',
      '/dashboard',
      ['Home', 'Send', 'Pay', 'Pending cash-outs', 'History', 'Profile'],
    ],
    [
      'AGENT',
      '/agent',
      ['Float', 'Cash-in', 'Cash-out requests', 'History', 'Profile'],
    ],
    [
      'MERCHANT',
      '/merchant',
      ['Payments received', 'Verify reference', 'History', 'Profile'],
    ],
    [
      'ADMIN',
      '/admin',
      [
        'Dashboard',
        'Users',
        'Agents',
        'Allocations',
        'Transactions',
        'Audit',
        'Profile',
      ],
    ],
  ])('%s sees only its own menu', async (role, home, expected) => {
    refresh.mockResolvedValue(sessionFor(role));
    renderAt(home);

    await screen.findByRole('navigation', { name: 'Main' });
    const links = menu()
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(links).toEqual(expected);
  });

  it('opens the customer pending cash-outs route', async () => {
    refresh.mockResolvedValue(sessionFor('CUSTOMER'));
    renderAt('/dashboard');

    await userEvent.click(
      await screen.findByRole('link', { name: 'Pending cash-outs' }),
    );

    expect(
      await screen.findByRole('heading', { name: 'Pending cash-outs' }),
    ).toBeInTheDocument();
    expect(screen.getByText('No data yet.')).toBeInTheDocument();
  });

  it.each<[Role, string, string]>([
    ['AGENT', '/agent/cash-in', 'Cash-in'],
    ['MERCHANT', '/merchant/verify', 'Verify reference'],
    ['ADMIN', '/admin/allocations', 'Allocations'],
    ['ADMIN', '/admin/audit', 'Audit trail'],
  ])('%s opens a real screen, not a placeholder', async (role, path, title) => {
    refresh.mockResolvedValue(sessionFor(role));
    renderAt(path);

    expect(
      await screen.findByRole('heading', { name: title }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/coming soon/i)).not.toBeInTheDocument();
  });

  it('shows the agent float as ৳ with two decimals', async () => {
    refresh.mockResolvedValue(sessionFor('AGENT'));
    renderAt('/agent');

    expect(await screen.findByText('৳ 0.00')).toBeInTheDocument();
  });

  it('connects the agent cash-in route to the recipient-aware form', async () => {
    refresh.mockResolvedValue(sessionFor('AGENT'));
    renderAt('/agent/cash-in');

    expect(
      await screen.findByLabelText('Customer wallet number'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Review cash-in' }),
    ).toBeEnabled();
  });

  it('connects the customer send route to the recipient-aware form', async () => {
    refresh.mockResolvedValue(sessionFor('CUSTOMER'));
    renderAt('/send');

    expect(
      await screen.findByLabelText('Recipient wallet number'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Review transfer' }),
      ).toBeEnabled(),
    );
  });

  it.each<[Role, string]>([
    ['CUSTOMER', '/admin/users'],
    // The user view / edit page is admin-only too (NFR-SEC-03).
    ['CUSTOMER', '/admin/users/12'],
    ['AGENT', '/admin/users/12'],
    ['MERCHANT', '/admin/users/12'],
    ['CUSTOMER', '/agent/cash-in'],
    ['AGENT', '/cash-outs'],
    ['MERCHANT', '/send'],
    ['ADMIN', '/history'],
  ])('%s is sent to the no-access page for %s', async (role, path) => {
    refresh.mockResolvedValue(sessionFor(role));
    renderAt(path);

    expect(
      await screen.findByRole('heading', { name: 'No access' }),
    ).toBeInTheDocument();
  });

  it('redirects to login when there is no session', async () => {
    refresh.mockRejectedValue(new Error('401'));
    renderAt('/admin/users');

    expect(
      await screen.findByRole('button', { name: /sign in/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
  });

  it('clears the session on sign out and protects the routes again', async () => {
    refresh.mockResolvedValue(sessionFor('CUSTOMER'));
    renderAt('/dashboard');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign Out' }),
    );

    expect(api.post).toHaveBeenCalledWith('/auth/logout');
    expect(
      await screen.findByRole('button', { name: /sign in/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
  });

  it('lists only agents on Agents and every role on Users, whichever opens first', async () => {
    refresh.mockResolvedValue(sessionFor('ADMIN'));
    renderAt('/admin/users');
    // The role filter sent with the latest GET /admin/users.
    const lastRole = () => {
      const config = vi
        .mocked(api.get)
        .mock.calls.filter(([url]) => url === '/admin/users')
        .at(-1)?.[1] as { params?: { role?: string } } | undefined;
      return config?.params?.role;
    };

    await screen.findByRole('heading', { name: 'Users' });
    expect(lastRole()).toBeUndefined();

    await userEvent.click(menu().getByRole('link', { name: 'Agents' }));
    await screen.findByRole('heading', { name: 'Agents' });
    expect(lastRole()).toBe('AGENT');

    await userEvent.click(menu().getByRole('link', { name: 'Users' }));
    await screen.findByRole('heading', { name: 'Users' });
    expect(lastRole()).toBeUndefined();
  }, 20_000);
});

describe('first-login password reset (FR-ADM-03)', () => {
  beforeEach(() => {
    refresh.mockReset();
    vi.mocked(api.post).mockReset();
    vi.mocked(api.post).mockResolvedValue({});
  });

  it.each(['/agent', '/agent/cash-in', '/history', '/no-access'])(
    'sends an agent who must reset from %s to /set-password, with no menu',
    async (path) => {
      refresh.mockResolvedValue(sessionFor('AGENT', true));
      renderAt(path);

      expect(
        await screen.findByRole('heading', { name: 'Set a new password' }),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          /Please set a new password to activate access to your Agent wallet\./,
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('navigation', { name: 'Main' }),
      ).not.toBeInTheDocument();
    },
  );

  it('opens the agent home with a toast once the new password is set', async () => {
    refresh.mockResolvedValue(sessionFor('AGENT', true));
    vi.mocked(api.post).mockImplementation((url: string) =>
      Promise.resolve(
        url === '/me/password'
          ? { data: { ...sessionFor('AGENT'), accessToken: 'new-token' } }
          : {},
      ),
    );
    renderAt('/agent');

    await userEvent.type(
      await screen.findByLabelText('Current (temporary) password'),
      'Temp0rary9x',
    );
    await userEvent.type(screen.getByLabelText('New password'), 'MyOwn9Pass');
    await userEvent.type(
      screen.getByLabelText('Confirm new password'),
      'MyOwn9Pass',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Set new password' }),
    );

    expect(api.post).toHaveBeenCalledWith('/me/password', {
      currentPassword: 'Temp0rary9x',
      newPassword: 'MyOwn9Pass',
    });
    expect(
      await screen.findByRole('heading', { name: 'Float' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Your new password is set.',
    );
    expect(menu().getByRole('link', { name: 'Cash-in' })).toBeInTheDocument();
  });

  // FR-ADM-03 applies to admin-created agents only.
  it.each<[Role, string, string]>([
    ['ADMIN', '/admin', 'Dashboard'],
    ['CUSTOMER', '/dashboard', 'Home'],
    ['MERCHANT', '/merchant', 'Payments received'],
  ])(
    'never sends a %s to /set-password, even with must_reset_pw set',
    async (role, home, link) => {
      refresh.mockResolvedValue(sessionFor(role, true));
      renderAt(home);

      expect(
        await within(
          await screen.findByRole('navigation', { name: 'Main' }),
        ).findByRole('link', { name: link }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('heading', { name: 'Set a new password' }),
      ).not.toBeInTheDocument();
    },
  );

  it.each<[Role, string]>([
    ['ADMIN', 'Dashboard'],
    ['CUSTOMER', 'Home'],
  ])(
    'sends a %s who opens /set-password back to their home screen',
    async (role, link) => {
      refresh.mockResolvedValue(sessionFor(role, true));
      renderAt('/set-password');

      expect(
        await within(
          await screen.findByRole('navigation', { name: 'Main' }),
        ).findByRole('link', { name: link }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('heading', { name: 'Set a new password' }),
      ).not.toBeInTheDocument();
    },
  );

  it('sends a user who has nothing to reset away from /set-password', async () => {
    refresh.mockResolvedValue(sessionFor('AGENT'));
    renderAt('/set-password');

    expect(
      await screen.findByRole('heading', { name: 'Float' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
