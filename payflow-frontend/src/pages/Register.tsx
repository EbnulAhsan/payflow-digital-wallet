import { Link } from 'react-router-dom';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import Icon from '../components/Icon';
import PasswordField from '../components/PasswordField';
import PublicLayout, { AuthCard } from '../components/PublicLayout';
import { api } from '../lib/api';
import { registerSchema, type RegisterFormValues } from '../schemas/auth';

interface RegisterResponse {
  id: string;
  fullName: string;
  mobile: string;
  email: string;
  role: 'CUSTOMER' | 'MERCHANT';
  status: string;
}

const inputClass = 'pf-input';
const labelClass = 'pf-label';
const errorClass = 'pf-error';

// SRS FR-AUTH-01: a taken mobile or email is 409 MOBILE_TAKEN / EMAIL_TAKEN.
// Those errors belong next to the field, not in the banner.
function conflictField(error: unknown): 'mobile' | 'email' | null {
  if (isAxiosError(error) && error.response?.status === 409) {
    const code = error.response.data?.code;
    if (code === 'MOBILE_TAKEN') {
      return 'mobile';
    }
    if (code === 'EMAIL_TAKEN') {
      return 'email';
    }
  }
  return null;
}

function registerErrorMessage(error: unknown): string {
  if (isAxiosError(error)) {
    const status = error.response?.status;
    if (status === 422) {
      return 'Please check the details and try again.';
    }
    if (status === 429) {
      return 'Too many attempts. Please try again later.';
    }
    if (!error.response) {
      return 'Cannot reach the server. Please try again.';
    }
  }
  return 'Something went wrong. Please try again.';
}

export default function Register() {
  const {
    register,
    handleSubmit,
    setError,
    setValue,
    control,
    formState: { errors },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      role: 'CUSTOMER',
      fullName: '',
      mobile: '',
      email: '',
      password: '',
    },
  });
  const role = useWatch({ control, name: 'role' });

  const registration = useMutation({
    mutationFn: async (values: RegisterFormValues) => {
      const { data } = await api.post<RegisterResponse>(
        '/auth/register',
        values,
      );
      return data;
    },
    onError: (error) => {
      const field = conflictField(error);
      if (field) {
        setError(field, {
          type: 'server',
          message:
            field === 'mobile'
              ? 'This mobile number is already registered'
              : 'This email address is already registered',
        });
      }
    },
  });

  // FR-AUTH-01: the account stays PENDING until an administrator activates it.
  if (registration.isSuccess) {
    return (
      <PublicLayout page="register">
        <AuthCard
          title="Registration received"
          subtitle="One more step before you can sign in"
        >
          <div
            role="status"
            data-testid="register-success"
            className="text-center"
          >
            <span className="pf-empty-icon mb-4" aria-hidden="true">
              <Icon name="shield-check" size={30} />
            </span>
            <p className="pf-text-2 text-[15px]">
              Thank you, {registration.data.fullName}. Your account is pending
              activation. An administrator must activate your account before you
              can sign in.
            </p>
            <Link
              to="/login"
              className="pf-btn pf-btn-primary pf-btn-block mt-6"
            >
              Go to Sign In
              <span className="pf-btn-arrow" aria-hidden="true">
                <Icon name="arrow-up-right" />
              </span>
            </Link>
          </div>
        </AuthCard>
      </PublicLayout>
    );
  }

  const showBanner =
    registration.isError && conflictField(registration.error) === null;

  return (
    <PublicLayout page="register">
      <AuthCard
        title="Create your account"
        subtitle="Register as a Customer or Merchant. An administrator approves new accounts."
      >
        <form
          onSubmit={(event) => {
            // Clear the previous server error on every new submit.
            registration.reset();
            void handleSubmit((values) => registration.mutate(values))(event);
          }}
          noValidate
          className="space-y-4"
        >
          {showBanner && (
            <div role="alert" data-testid="register-error" className="pf-alert">
              <Icon name="alert" className="mt-0.5" />
              <span>{registerErrorMessage(registration.error)}</span>
            </div>
          )}

          <div>
            <span className={labelClass}>Account Role</span>
            <div className="grid grid-cols-2 gap-3">
              {(['CUSTOMER', 'MERCHANT'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={role === option}
                  onClick={() => setValue('role', option)}
                  className={`pf-btn pf-btn-compact w-full !px-3 ${
                    role === option ? 'pf-btn-solid' : 'pf-btn-ghost'
                  }`}
                >
                  <Icon
                    name={option === 'CUSTOMER' ? 'user' : 'store'}
                    size={18}
                  />
                  {option === 'CUSTOMER' ? 'Customer' : 'Merchant'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="fullName" className={labelClass}>
              Full Name
            </label>
            <input
              id="fullName"
              type="text"
              autoComplete="name"
              placeholder="e.g. Rahim Uddin"
              aria-invalid={errors.fullName ? 'true' : 'false'}
              className={inputClass}
              {...register('fullName')}
            />
            {errors.fullName && (
              <p data-testid="fullName-error" className={errorClass}>
                {errors.fullName.message}
              </p>
            )}
          </div>

          <div className="space-y-4">
            <div>
              <label htmlFor="mobile" className={labelClass}>
                Mobile (11 Digits)
              </label>
              <input
                id="mobile"
                type="text"
                inputMode="numeric"
                autoComplete="tel"
                placeholder="01711000001"
                aria-invalid={errors.mobile ? 'true' : 'false'}
                className={inputClass}
                {...register('mobile')}
              />
              {errors.mobile && (
                <p data-testid="mobile-error" className={errorClass}>
                  {errors.mobile.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="email" className={labelClass}>
                Email Address
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="rahim@example.com"
                aria-invalid={errors.email ? 'true' : 'false'}
                className={inputClass}
                {...register('email')}
              />
              {errors.email && (
                <p data-testid="email-error" className={errorClass}>
                  {errors.email.message}
                </p>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="password" className={labelClass}>
              Password
            </label>
            <PasswordField
              id="password"
              autoComplete="new-password"
              placeholder="••••••••"
              aria-invalid={errors.password ? 'true' : 'false'}
              {...register('password')}
            />
            <p className="pf-muted mt-1.5 text-xs">
              8 to 64 characters, with at least one letter and one number.
            </p>
            {errors.password && (
              <p data-testid="password-error" className={errorClass}>
                {errors.password.message}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={registration.isPending}
            className="pf-btn pf-btn-primary pf-btn-block"
          >
            {registration.isPending ? 'Submitting…' : 'Submit for Activation'}
            <span className="pf-btn-arrow" aria-hidden="true">
              <Icon name="arrow-up-right" />
            </span>
          </button>
        </form>

        <p className="pf-text-2 mt-6 text-center text-sm">
          Already have an account?{' '}
          <Link to="/login" className="pf-link">
            Sign In
          </Link>
        </p>
      </AuthCard>
    </PublicLayout>
  );
}
