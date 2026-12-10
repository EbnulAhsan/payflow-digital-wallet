import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '../auth/authContext';
import type { AuthUser, Role } from '../auth/types';
import { api } from '../lib/api';
import SetPassword from './SetPassword';

vi.mock('../lib/api', () => ({ api: { post: vi.fn() } }));

const post = vi.mocked(api.post);

const userFor = (role: Role): AuthUser => ({
  id: '30',
  fullName: 'Agent Mirpur',
  mobile: '01811000001',
  email: 'mirpur@example.com',
  role,
  mustResetPw: true,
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

function renderPage(role: Role = 'AGENT') {
  const auth: AuthContextValue = {
    user: userFor(role),
    status: 'authenticated',
    startSession: vi.fn(),
    logout: vi.fn().mockResolvedValue(undefined),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthContext.Provider value={auth}>
        <MemoryRouter initialEntries={['/set-password']}>
          <Routes>
            <Route path="/set-password" element={<SetPassword />} />
            {['/admin', '/dashboard', '/merchant', '/agent'].map((home) => (
              <Route key={home} path={home} element={<p>home {home}</p>} />
            ))}
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return auth;
}

async function fill(current: string, next: string, confirm: string) {
  await userEvent.type(
    screen.getByLabelText('Current (temporary) password'),
    current,
  );
  await userEvent.type(screen.getByLabelText('New password'), next);
  await userEvent.type(screen.getByLabelText('Confirm new password'), confirm);
  await userEvent.click(
    screen.getByRole('button', { name: 'Set new password' }),
  );
}

describe('Set new password page (FR-ADM-03)', () => {
  beforeEach(() => {
    post.mockReset();
  });

  it('tells the agent what the reset unlocks', () => {
    renderPage();

    expect(screen.getByRole('note')).toHaveTextContent(
      'First-time login: Please set a new password to activate access to your Agent wallet.',
    );
  });

  it.each<[Role, string]>([
    ['ADMIN', '/admin'],
    ['CUSTOMER', '/dashboard'],
    ['MERCHANT', '/merchant'],
  ])('sends a %s straight to %s, even with must_reset_pw set', (role, home) => {
    renderPage(role);

    expect(screen.getByText(`home ${home}`)).toBeInTheDocument();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it.each([
    ['short1', 'short1', 'Use at least 8 characters'],
    ['onlyletters', 'onlyletters', 'Include at least one digit'],
    ['12345678', '12345678', 'Include at least one letter'],
    ['MyOwn9Pass', 'MyOwn9Pasx', 'The two new passwords do not match'],
    [
      'Temp0rary9x',
      'Temp0rary9x',
      'Choose a password different from the temporary one',
    ],
  ])(
    'checks the NFR-SEC-01 rules before sending (%s / %s)',
    async (next, confirm, message) => {
      renderPage();

      await fill('Temp0rary9x', next, confirm);

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(post).not.toHaveBeenCalled();
    },
  );

  it('shows and hides each password with its own toggle', async () => {
    renderPage();
    const input = screen.getByLabelText('New password');
    const toggle = screen.getByRole('button', { name: 'Show new password' });

    expect(input).toHaveAttribute('type', 'password');
    await userEvent.click(toggle);
    expect(input).toHaveAttribute('type', 'text');
    expect(
      screen.getByRole('button', { name: 'Hide new password' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Confirm new password')).toHaveAttribute(
      'type',
      'password',
    );
  });

  it('starts the new session the server returns', async () => {
    const response = {
      accessToken: 'new-token',
      tokenType: 'Bearer',
      expiresIn: 900,
      user: { ...userFor('AGENT'), mustResetPw: false },
    };
    post.mockResolvedValue({ data: response });
    const auth = renderPage();

    await fill('Temp0rary9x', 'MyOwn9Pass', 'MyOwn9Pass');

    expect(post).toHaveBeenCalledWith('/me/password', {
      currentPassword: 'Temp0rary9x',
      newPassword: 'MyOwn9Pass',
    });
    await vi.waitFor(() =>
      expect(auth.startSession).toHaveBeenCalledWith(response),
    );
  });

  it('puts 400 CURRENT_PASSWORD_WRONG next to the temporary password', async () => {
    post.mockRejectedValue(
      problem(400, 'CURRENT_PASSWORD_WRONG', 'The current password is wrong'),
    );
    renderPage();

    await fill('NotTheTemp1', 'MyOwn9Pass', 'MyOwn9Pass');

    expect(
      await screen.findByText('The temporary password is wrong'),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText('Current (temporary) password'),
    ).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows any other Problem Details error', async () => {
    post.mockRejectedValue(
      problem(422, 'VALIDATION_FAILED', 'Request validation failed'),
    );
    renderPage();

    await fill('Temp0rary9x', 'Passw0rd123', 'Passw0rd123');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Request validation failed',
    );
  });

  it('lets the user sign out instead', async () => {
    const auth = renderPage();

    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(auth.logout).toHaveBeenCalled();
  });
});
