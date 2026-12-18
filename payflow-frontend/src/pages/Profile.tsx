import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import {
  errorTextClass,
  inputClass,
  labelClass,
  primaryButton,
} from '../admin/formStyles';
import { useAuth } from '../auth/useAuth';
import PasswordField from '../components/PasswordField';
import { problemMessage, readProblem } from '../lib/problem';
import { useChangePassword, useUpdateProfile } from '../profile/profileApi';
import {
  changePasswordSchema,
  profileSchema,
  type ChangePasswordFormValues,
  type ProfileFormValues,
} from '../schemas/profile';
import BalanceCard from '../wallet/BalanceCard';
import { LoadError, Skeleton } from '../wallet/QueryStates';
import { useMe } from '../wallet/walletApi';

const card = 'rounded-2xl border border-slate-200 bg-white p-6 shadow-sm';

function ProfileForm({ initial }: { initial: ProfileFormValues }) {
  const update = useUpdateProfile();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: initial,
  });

  const problem = update.isError ? readProblem(update.error) : null;
  // 409 EMAIL_TAKEN belongs next to the email field, not in the banner.
  const showBanner = update.isError && problem?.code !== 'EMAIL_TAKEN';

  return (
    <form
      noValidate
      className="mt-4 space-y-4"
      onSubmit={(event) => {
        update.reset();
        void handleSubmit((values) =>
          update.mutate(values, {
            onError: (error) => {
              if (readProblem(error)?.code === 'EMAIL_TAKEN') {
                setError('email', {
                  type: 'server',
                  message: 'This email address is already in use',
                });
              }
            },
          }),
        )(event);
      }}
    >
      {showBanner && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          {problemMessage(update.error)}
        </div>
      )}
      {update.isSuccess && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          Profile updated.
        </div>
      )}

      <div>
        <label htmlFor="fullName" className={labelClass}>
          Full name
        </label>
        <input
          id="fullName"
          type="text"
          autoComplete="name"
          aria-invalid={errors.fullName ? 'true' : 'false'}
          className={inputClass}
          {...register('fullName')}
        />
        {errors.fullName && (
          <p className={errorTextClass}>{errors.fullName.message}</p>
        )}
      </div>

      <div>
        <label htmlFor="email" className={labelClass}>
          Email address
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          aria-invalid={errors.email ? 'true' : 'false'}
          className={inputClass}
          {...register('email')}
        />
        {errors.email && (
          <p className={errorTextClass}>{errors.email.message}</p>
        )}
      </div>

      <button
        type="submit"
        disabled={update.isPending}
        className={primaryButton}
      >
        {update.isPending ? 'Saving…' : 'Save changes'}
      </button>
    </form>
  );
}

function PasswordForm() {
  const { logout } = useAuth();
  const change = useChangePassword();
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors },
  } = useForm<ChangePasswordFormValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    },
  });

  // The server ends every session when the password changes (FR-AUTH-05),
  // so the next step is to sign in again with the new password.
  if (change.isSuccess) {
    return (
      <div role="status" className="mt-4 space-y-4">
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Your password was changed. For your safety every session was signed
          out. Please sign in again with your new password.
        </p>
        <button
          type="button"
          onClick={() => void logout()}
          className={primaryButton}
        >
          Sign in again
        </button>
      </div>
    );
  }

  const problem = change.isError ? readProblem(change.error) : null;
  const showBanner =
    change.isError && problem?.code !== 'CURRENT_PASSWORD_WRONG';

  return (
    <form
      noValidate
      className="mt-4 space-y-4"
      onSubmit={(event) => {
        change.reset();
        void handleSubmit(({ currentPassword, newPassword }) =>
          change.mutate(
            { currentPassword, newPassword },
            {
              onError: (error) => {
                if (readProblem(error)?.code === 'CURRENT_PASSWORD_WRONG') {
                  setError('currentPassword', {
                    type: 'server',
                    message: 'Current password is wrong',
                  });
                } else {
                  reset(undefined, { keepValues: true });
                }
              },
            },
          ),
        )(event);
      }}
    >
      {showBanner && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          {problemMessage(change.error)}
        </div>
      )}

      <div>
        <label htmlFor="currentPassword" className={labelClass}>
          Current password
        </label>
        <PasswordField
          id="currentPassword"
          autoComplete="current-password"
          aria-invalid={errors.currentPassword ? 'true' : 'false'}
          className="pf-input pf-input-compact"
          containerClassName="mt-2"
          toggleLabel="current password"
          {...register('currentPassword')}
        />
        {errors.currentPassword && (
          <p className={errorTextClass}>{errors.currentPassword.message}</p>
        )}
      </div>

      <div>
        <label htmlFor="newPassword" className={labelClass}>
          New password
        </label>
        <PasswordField
          id="newPassword"
          autoComplete="new-password"
          aria-invalid={errors.newPassword ? 'true' : 'false'}
          className="pf-input pf-input-compact"
          containerClassName="mt-2"
          toggleLabel="new password"
          {...register('newPassword')}
        />
        <p className="mt-1 text-xs text-slate-600">
          8 to 64 characters, with at least one letter and one number.
        </p>
        {errors.newPassword && (
          <p className={errorTextClass}>{errors.newPassword.message}</p>
        )}
      </div>

      <div>
        <label htmlFor="confirmPassword" className={labelClass}>
          Confirm new password
        </label>
        <PasswordField
          id="confirmPassword"
          autoComplete="new-password"
          aria-invalid={errors.confirmPassword ? 'true' : 'false'}
          className="pf-input pf-input-compact"
          containerClassName="mt-2"
          toggleLabel="confirm new password"
          {...register('confirmPassword')}
        />
        {errors.confirmPassword && (
          <p className={errorTextClass}>{errors.confirmPassword.message}</p>
        )}
      </div>

      <button
        type="submit"
        disabled={change.isPending}
        className={primaryButton}
      >
        {change.isPending ? 'Changing…' : 'Change password'}
      </button>
    </form>
  );
}

// FR-AUTH-04, FR-AUTH-05, FR-WAL-02: the signed-in user's own profile.
export default function Profile() {
  const { user } = useAuth();
  const me = useMe();
  // SRS 1.3: admins have no wallet, so only the other roles see one.
  const hasWallet = user?.role !== 'ADMIN';

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6">
      <h1 className="text-xl font-bold text-slate-900">Profile</h1>

      {hasWallet && (
        <BalanceCard label="Wallet balance">
          <div className="mt-6 border-t border-white/30 pt-4 text-xs text-white/85">
            {me.data ? (
              <span>Wallet number: {me.data.mobile}</span>
            ) : me.isError ? (
              <span role="alert">Your wallet number could not be loaded.</span>
            ) : (
              <Skeleton className="h-4 w-40" />
            )}
          </div>
        </BalanceCard>
      )}

      <section aria-labelledby="details-heading" className={card}>
        <h2 id="details-heading" className="text-sm font-bold text-slate-900">
          Your details
        </h2>
        {me.data ? (
          <>
            <p className="mt-2 text-xs text-slate-600">
              Mobile number {me.data.mobile} is your login
              {hasWallet ? ' and wallet number' : ''} and cannot be changed.
            </p>
            <ProfileForm
              initial={{ fullName: me.data.fullName, email: me.data.email }}
            />
          </>
        ) : me.isError ? (
          <LoadError error={me.error} onRetry={() => void me.refetch()} />
        ) : (
          <div role="status" className="mt-4 space-y-3">
            <span className="sr-only">Loading your details…</span>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        )}
      </section>

      <section aria-labelledby="password-heading" className={card}>
        <h2 id="password-heading" className="text-sm font-bold text-slate-900">
          Change password
        </h2>
        <PasswordForm />
      </section>
    </main>
  );
}
