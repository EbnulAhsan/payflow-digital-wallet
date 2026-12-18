import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, type AxiosResponse } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../auth/authContext';
import type { AuthUser, Role } from '../auth/types';
import { api } from '../lib/api';
import Profile from './Profile';

vi.mock('../lib/api', () => ({
  api: { get: vi.fn(), patch: vi.fn(), post: vi.fn() },
}));

const get = vi.mocked(api.get);
const patch = vi.mocked(api.patch);
const post = vi.mocked(api.post);
const logout = vi.fn();

const me = {
  id: '1',
  fullName: 'Rahim Uddin',
  mobile: '01711000001',
  email: 'rahim@example.com',
  role: 'CUSTOMER',
  status: 'ACTIVE',
  mustResetPw: false,
};

function problem(status: number, code: string) {
  return new AxiosError('failed', undefined, undefined, undefined, {
    status,
    data: { code, title: 'Problem', detail: 'Detail from the server' },
  } as AxiosResponse);
}

function renderProfile(role: Role = 'CUSTOMER') {
  const user: AuthUser = { ...me, role };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{ user, status: 'authenticated', startSession: vi.fn(), logout }}
      >
        <MemoryRouter>
          <Profile />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  get.mockImplementation((url: string) =>
    Promise.resolve({
      data:
        url === '/wallet'
          ? { walletNumber: '01711000001', balance: '2500.00' }
          : me,
    }),
  );
});

describe('Profile: wallet and details', () => {
  it('shows the wallet number, the balance and the current details', async () => {
    renderProfile();

    expect(await screen.findByText(/Wallet number: 01711000001/)).toBeVisible();
    expect(await screen.findByText(/2,500\.00/)).toBeVisible();
    expect(await screen.findByLabelText('Full name')).toHaveValue(
      'Rahim Uddin',
    );
    expect(screen.getByLabelText('Email address')).toHaveValue(
      'rahim@example.com',
    );
  });

  it('shows no wallet to an admin (admins have no wallet)', async () => {
    renderProfile('ADMIN');

    await screen.findByLabelText('Full name');
    expect(screen.queryByText(/Wallet number/)).not.toBeInTheDocument();
    expect(get).not.toHaveBeenCalledWith('/wallet', expect.anything());
  });
});

describe('Profile: update name and email', () => {
  it('sends the new values and confirms', async () => {
    patch.mockResolvedValue({ data: { ...me, fullName: 'Rahim U.' } });
    renderProfile();

    const name = await screen.findByLabelText('Full name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Rahim U.');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Profile updated.')).toBeVisible();
    expect(patch).toHaveBeenCalledWith('/me', {
      fullName: 'Rahim U.',
      email: 'rahim@example.com',
    });
  });

  it('validates before sending', async () => {
    renderProfile();

    const email = await screen.findByLabelText('Email address');
    await userEvent.clear(email);
    await userEvent.type(email, 'not-an-email');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(
      await screen.findByText('Enter a valid email address'),
    ).toBeVisible();
    expect(patch).not.toHaveBeenCalled();
  });

  it('shows EMAIL_TAKEN next to the email field', async () => {
    patch.mockRejectedValue(problem(409, 'EMAIL_TAKEN'));
    renderProfile();

    const email = await screen.findByLabelText('Email address');
    await userEvent.clear(email);
    await userEvent.type(email, 'taken@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(
      await screen.findByText('This email address is already in use'),
    ).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows any other server error in a banner', async () => {
    patch.mockRejectedValue(problem(422, 'VALIDATION_FAILED'));
    renderProfile();

    await screen.findByLabelText('Full name');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Detail from the server',
    );
  });
});

describe('Profile: change password', () => {
  async function fill(current: string, next: string, confirm: string) {
    await userEvent.type(
      await screen.findByLabelText('Current password'),
      current,
    );
    await userEvent.type(screen.getByLabelText('New password'), next);
    await userEvent.type(
      screen.getByLabelText('Confirm new password'),
      confirm,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Change password' }),
    );
  }

  it('changes the password, then offers to sign in again', async () => {
    post.mockResolvedValue({});
    renderProfile();

    await fill('OldPass123', 'BrandNew987', 'BrandNew987');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in again' }),
    );
    expect(post).toHaveBeenCalledWith('/me/password', {
      currentPassword: 'OldPass123',
      newPassword: 'BrandNew987',
    });
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('never sends the confirmation field', async () => {
    post.mockResolvedValue({});
    renderProfile();

    await fill('OldPass123', 'BrandNew987', 'BrandNew987');

    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(Object.keys(post.mock.calls[0][1] as object)).toEqual([
      'currentPassword',
      'newPassword',
    ]);
  });

  it('shows a wrong current password on that field', async () => {
    post.mockRejectedValue(problem(400, 'CURRENT_PASSWORD_WRONG'));
    renderProfile();

    await fill('WrongPass1', 'BrandNew987', 'BrandNew987');

    expect(await screen.findByText('Current password is wrong')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Sign in again' }),
    ).not.toBeInTheDocument();
  });

  it('does not send when the two new passwords differ', async () => {
    renderProfile();

    await fill('OldPass123', 'BrandNew987', 'Different123');

    expect(
      await screen.findByText('The two passwords do not match'),
    ).toBeVisible();
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    ['Current password', 'current password'],
    ['New password', 'new password'],
    ['Confirm new password', 'confirm new password'],
  ])('shows and hides %s with its eye button', async (label, toggle) => {
    renderProfile();

    const input = await screen.findByLabelText(label);
    expect(input).toHaveAttribute('type', 'password');

    await userEvent.click(
      screen.getByRole('button', { name: `Show ${toggle}` }),
    );
    expect(input).toHaveAttribute('type', 'text');

    await userEvent.click(
      screen.getByRole('button', { name: `Hide ${toggle}` }),
    );
    expect(input).toHaveAttribute('type', 'password');
  });
});
