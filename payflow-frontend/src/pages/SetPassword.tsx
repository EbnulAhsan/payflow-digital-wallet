import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm, type UseFormRegisterReturn } from 'react-hook-form';
import { Navigate } from 'react-router-dom';
import { HOME_PATH, mustSetPassword } from '../auth/roleAccess';
import type { AuthResponse } from '../auth/types';
import { useAuth } from '../auth/useAuth';
import { api } from '../lib/api';
import { problemMessage, readProblem } from '../lib/problem';
import { setPasswordSchema, type SetPasswordFormValues } from '../schemas/auth';
import Blobs from '../components/Blobs';
import ThemeToggle from '../components/ThemeToggle';
import WalletMark from '../components/WalletMark';

const inputClass =
  'w-full rounded-lg border border-slate-300 py-2.5 pl-4 pr-20 text-sm text-slate-900 transition-colors focus:border-indigo-600 focus:outline-none focus:ring-1 focus:ring-indigo-600 aria-[invalid=true]:border-rose-600';
const labelClass =
  'mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-700';

const PASSWORD_SET_NOTICE = 'Your new password is set. Welcome to PayFlow.';

// FR-ADM-03: an admin-created agent sets their own password before anything
// else opens. No other role ever sees this page.
export default function SetPassword() {
  const { user, startSession, logout } = useAuth();
  const [done, setDone] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<SetPasswordFormValues>({
    resolver: zodResolver(setPasswordSchema),
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    },
  });

  const change = useMutation({
    mutationFn: async (values: SetPasswordFormValues) => {
      const { data } = await api.post<AuthResponse>('/me/password', {
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
      return data;
    },
    onSuccess: (response) => {
      // The response carries a new access token with mustResetPw false.
      startSession(response);
      setDone(true);
    },
    onError: (error) => {
      if (readProblem(error)?.code === 'CURRENT_PASSWORD_WRONG') {
        setError('currentPassword', {
          message: 'The temporary password is wrong',
        });
      }
    },
  });

  if (!user) return null;

  // Done, or nothing to do (any non-agent, or an agent who already set a
  // password): go to the role's home screen; the toast only after a change.
  if (!mustSetPassword(user)) {
    return (
      <Navigate
        to={HOME_PATH[user.role]}
        replace
        state={done ? { notice: PASSWORD_SET_NOTICE } : undefined}
      />
    );
  }

  const showFormError =
    change.isError &&
    readProblem(change.error)?.code !== 'CURRENT_PASSWORD_WRONG';

  return (
    <div className="pf-app flex items-center justify-center p-4">
      <Blobs />
      <div className="pf-above absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <main className="pf-panel pf-rise pf-above w-full max-w-[440px] !p-7 sm:!p-8">
        <div className="mb-6 text-center">
          <span className="mb-3 inline-flex" aria-hidden="true">
            <WalletMark size={56} />
          </span>
          <h1 className="pf-page-title !text-[28px]">Set a new password</h1>
          <p className="mt-1 text-sm text-slate-600">
            Signed in as {user.fullName}
          </p>
        </div>

        <p
          role="note"
          className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <strong>First-time login:</strong> Please set a new password to
          activate access to your Agent wallet.
        </p>

        <form
          noValidate
          aria-label="Set a new password"
          onSubmit={(event) => {
            change.reset();
            void handleSubmit((values) => change.mutate(values))(event);
          }}
          className="space-y-5"
        >
          {showFormError && (
            <p
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
            >
              {problemMessage(change.error)}
            </p>
          )}

          <PasswordField
            id="current-password"
            label="Current (temporary) password"
            autoComplete="current-password"
            error={errors.currentPassword?.message}
            registration={register('currentPassword')}
          />
          <PasswordField
            id="new-password"
            label="New password"
            autoComplete="new-password"
            hint="8–64 characters with at least one letter and one digit."
            error={errors.newPassword?.message}
            registration={register('newPassword')}
          />
          <PasswordField
            id="confirm-password"
            label="Confirm new password"
            autoComplete="new-password"
            error={errors.confirmPassword?.message}
            registration={register('confirmPassword')}
          />

          <button
            type="submit"
            disabled={change.isPending}
            className="w-full rounded-lg bg-indigo-600 py-3 text-sm font-semibold text-white shadow-md shadow-indigo-200 transition-all hover:bg-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {change.isPending ? 'Saving…' : 'Set new password'}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-600">
          Not you?{' '}
          <button
            type="button"
            onClick={() => void logout()}
            className="font-semibold text-indigo-700 hover:underline"
          >
            Sign out
          </button>
        </p>
      </main>
    </div>
  );
}

interface PasswordFieldProps {
  id: string;
  label: string;
  autoComplete: string;
  hint?: string;
  error?: string;
  registration: UseFormRegisterReturn;
}

// A password input with a show/hide toggle (WCAG: the toggle is a real
// button with a name and a pressed state).
function PasswordField({
  id,
  label,
  autoComplete,
  hint,
  error,
  registration,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const describedBy =
    [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
      .filter(Boolean)
      .join(' ') || undefined;

  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          aria-invalid={error ? 'true' : 'false'}
          aria-describedby={describedBy}
          className={inputClass}
          {...registration}
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          aria-pressed={visible}
          aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
          className="absolute inset-y-0 right-0 flex items-center gap-1 rounded-r-lg px-3 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-700"
        >
          <EyeIcon crossed={visible} />
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-slate-600">
          {hint}
        </p>
      )}
      {error && (
        <p
          id={`${id}-error`}
          role="alert"
          className="mt-1 text-xs text-rose-700"
        >
          {error}
        </p>
      )}
    </div>
  );
}

function EyeIcon({ crossed }: { crossed: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      {crossed && <path d="M3 3l18 18" />}
    </svg>
  );
}
