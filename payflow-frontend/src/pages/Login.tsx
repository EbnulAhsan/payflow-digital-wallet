import { Link, Navigate, useLocation } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import type { AuthResponse } from '../auth/types';
import { canAccess, HOME_PATH } from '../auth/roleAccess';
import { useAuth } from '../auth/useAuth';
import Icon from '../components/Icon';
import PasswordField from '../components/PasswordField';
import PublicLayout, { AuthCard } from '../components/PublicLayout';
import { api } from '../lib/api';
import { loginSchema, type LoginFormValues } from '../schemas/auth';

// SRS FR-AUTH-02: unknown mobile and wrong password both return 401
// "Invalid credentials", so the UI shows one message for every login failure.
function loginErrorMessage(error: unknown): string {
  if (isAxiosError(error)) {
    const status = error.response?.status;
    const code = error.response?.data?.code;
    if (status === 403 && code === 'ACCOUNT_NOT_ACTIVE') {
      return 'Your account is not active yet. Please contact an administrator.';
    }
    if (status === 429) {
      return 'Too many failed attempts. Please try again later.';
    }
    if (status === 401) {
      return 'Invalid credentials';
    }
    if (!error.response) {
      return 'Cannot reach the server. Please try again.';
    }
  }
  return 'Something went wrong. Please try again.';
}

export default function Login() {
  const { user, status, startSession } = useAuth();
  const location = useLocation();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { identifier: '', password: '' },
  });

  const login = useMutation({
    mutationFn: async (values: LoginFormValues) => {
      const { data } = await api.post<AuthResponse>('/auth/login', values);
      return data;
    },
    // Keeps the token in memory; the redirect below then takes the user in.
    onSuccess: startSession,
  });

  // Signed in (also when someone opens /login while already signed in):
  // go back to the page that sent them here if their role may open it,
  // otherwise to the home screen of their role.
  if (status === 'authenticated' && user) {
    const from = (location.state as { from?: { pathname: string } } | null)
      ?.from?.pathname;
    const target =
      from && canAccess(user.role, from) ? from : HOME_PATH[user.role];
    return <Navigate to={target} replace />;
  }

  return (
    <PublicLayout page="signin">
      <AuthCard
        title="Welcome back"
        subtitle="Sign in to access your PayFlow wallet"
      >
        <form
          onSubmit={(event) => {
            // Clear the previous server error on every new submit, so it
            // never shows next to fresh field validation errors.
            login.reset();
            void handleSubmit((values) => login.mutate(values))(event);
          }}
          noValidate
          className="space-y-5"
        >
          {login.isError && (
            <div role="alert" data-testid="login-error" className="pf-alert">
              <Icon name="alert" className="mt-0.5" />
              <span>{loginErrorMessage(login.error)}</span>
            </div>
          )}

          <div>
            <label htmlFor="identifier" className="pf-label">
              Mobile or Email
            </label>
            <input
              id="identifier"
              type="text"
              autoComplete="username"
              placeholder="01711000001 or user@example.com"
              aria-invalid={errors.identifier ? 'true' : 'false'}
              aria-describedby={
                errors.identifier ? 'identifier-error' : undefined
              }
              className="pf-input"
              {...register('identifier')}
            />
            {errors.identifier && (
              <p
                id="identifier-error"
                data-testid="identifier-error"
                className="pf-error"
              >
                {errors.identifier.message}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="password" className="pf-label">
              Password
            </label>
            <PasswordField
              id="password"
              autoComplete="current-password"
              placeholder="••••••••"
              aria-invalid={errors.password ? 'true' : 'false'}
              aria-describedby={errors.password ? 'password-error' : undefined}
              {...register('password')}
            />
            {errors.password && (
              <p
                id="password-error"
                data-testid="password-error"
                className="pf-error"
              >
                {errors.password.message}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={login.isPending}
            className="pf-btn pf-btn-primary pf-btn-block"
          >
            {login.isPending ? 'Signing in…' : 'Sign In'}
            <span className="pf-btn-arrow" aria-hidden="true">
              <Icon name="arrow-up-right" />
            </span>
          </button>
        </form>

        <p className="pf-text-2 mt-6 text-center text-sm">
          Don&apos;t have an account?{' '}
          <Link to="/register" className="pf-link">
            Create an account
          </Link>
        </p>
      </AuthCard>
    </PublicLayout>
  );
}
