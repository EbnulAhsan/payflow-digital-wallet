import { zodResolver } from '@hookform/resolvers/zod';
import { useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import {
  errorTextClass,
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
} from '../admin/formStyles';
import {
  useCashIn,
  useCashInRecipientLookup,
  type CashInRecipient,
  type CashInResult,
} from '../agent/cashInApi';
import { newIdempotencyKey } from '../lib/idempotency';
import { formatBdt } from '../lib/money';
import { problemMessage, readProblem } from '../lib/problem';
import { cashInSchema, type CashInFormValues } from '../schemas/cashIn';
import BalanceCard from '../wallet/BalanceCard';

// Refusals that point at one field of the form.
const FIELD_ERRORS: Record<string, keyof CashInFormValues> = {
  INVALID_RECIPIENT: 'toWalletNumber',
  INSUFFICIENT_BALANCE: 'amount',
  AMOUNT_INVALID: 'amount',
  AMOUNT_BELOW_MIN: 'amount',
  AMOUNT_ABOVE_MAX: 'amount',
};

// FR-TXN-01: deposit from the agent's float to a customer's wallet. Nothing is
// sent before the agent confirms the number and amount.
export default function CashIn() {
  const cashIn = useCashIn();
  // FR-TXN-09: sending the very same values again after a lost answer reuses
  // the key, so the server runs it once. A new deposit gets a new key.
  const attempt = useRef<{ values: string; key: string } | null>(null);
  const [review, setReview] = useState<{
    values: CashInFormValues;
    recipient: CashInRecipient;
  } | null>(null);
  const [done, setDone] = useState<CashInResult | null>(null);
  const {
    control,
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<CashInFormValues>({
    resolver: zodResolver(cashInSchema),
    defaultValues: { toWalletNumber: '', amount: '' },
  });
  const enteredNumber = (
    useWatch({ control, name: 'toWalletNumber' }) ?? ''
  ).trim();
  const recipient = useCashInRecipientLookup(enteredNumber);

  const submit = (values: CashInFormValues) => {
    const signature = JSON.stringify(values);
    if (attempt.current?.values !== signature) {
      attempt.current = { values: signature, key: newIdempotencyKey() };
    }
    cashIn.mutate(
      { values, idempotencyKey: attempt.current.key },
      {
        onSuccess: (result) => {
          attempt.current = null;
          setReview(null);
          setDone(result);
          reset();
        },
        onError: (error) => {
          const problem = readProblem(error);
          // A rule refused it and the server stored that answer under this
          // key, so trying again must use a new one.
          if (problem?.status === 422 || problem?.status === 403) {
            attempt.current = null;
          }
          const field = problem?.code ? FIELD_ERRORS[problem.code] : undefined;
          if (field) {
            setReview(null);
            setError(field, { message: problemMessage(error) });
          }
        },
      },
    );
  };

  const errorCode = readProblem(cashIn.error)?.code;
  const formError =
    cashIn.isError && !(errorCode && FIELD_ERRORS[errorCode])
      ? problemMessage(cashIn.error)
      : null;
  const lookupError = recipient.isError
    ? problemMessage(recipient.error)
    : null;
  const recipientError = lookupError ?? errors.toWalletNumber?.message;
  const lookupProblem = recipient.isError ? readProblem(recipient.error) : null;
  const numberIsValid = /^01[3-9]\d{8}$/.test(enteredNumber);
  const canReview =
    !numberIsValid ||
    (!recipient.isError &&
      recipient.data?.walletNumber === enteredNumber &&
      !recipient.isFetching);
  const canRetryLookup =
    recipient.isError &&
    (lookupProblem?.status === undefined || lookupProblem.status >= 500);

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
      <header>
        <h1 className="text-xl font-bold text-slate-900">Cash-in</h1>
        <p className="mt-1 text-sm text-slate-600">
          Deposit to an active customer wallet from your float.
        </p>
      </header>

      <BalanceCard label="Current float" />

      {done && (
        <p
          role="status"
          className="max-w-md rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          {formatBdt(done.amount)} deposited to {done.to.name} (
          {done.to.walletNumber}). Reference{' '}
          <span className="font-semibold">{done.reference}</span>. Your float is
          now {formatBdt(done.balanceAfter)}.
        </p>
      )}

      <div className="max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        {formError && (
          <p
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
          >
            {formError}
          </p>
        )}

        {review ? (
          <>
            <p className="text-sm font-semibold text-slate-900">
              Confirm this cash-in. It cannot be undone.
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-slate-600">Customer</dt>
              <dd className="font-semibold text-slate-900">
                {review.recipient.name} ({review.recipient.role})
              </dd>
              <dt className="text-slate-600">Customer wallet</dt>
              <dd className="font-semibold text-slate-900">
                {review.values.toWalletNumber}
              </dd>
              <dt className="text-slate-600">Amount</dt>
              <dd className="tabular-nums font-semibold text-slate-900">
                {formatBdt(review.values.amount)}
              </dd>
            </dl>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => {
                  cashIn.reset();
                  setReview(null);
                }}
                disabled={cashIn.isPending}
                className={secondaryButton}
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => submit(review.values)}
                disabled={cashIn.isPending}
                className={primaryButton}
              >
                {cashIn.isPending ? 'Depositing…' : 'Confirm cash-in'}
              </button>
            </div>
          </>
        ) : (
          <form
            noValidate
            aria-label="Cash-in"
            onSubmit={(event) => {
              cashIn.reset();
              void handleSubmit((values) => {
                setDone(null);
                if (
                  recipient.isError ||
                  recipient.data?.walletNumber !== values.toWalletNumber
                ) {
                  return;
                }
                setReview({ values, recipient: recipient.data });
              })(event);
            }}
            className="space-y-4"
          >
            <div>
              <label htmlFor="cash-in-number" className={labelClass}>
                Customer wallet number
              </label>
              <input
                id="cash-in-number"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="01711000001"
                aria-invalid={recipientError ? 'true' : 'false'}
                aria-describedby={
                  recipientError ? 'cash-in-number-error' : undefined
                }
                className={inputClass}
                {...register('toWalletNumber')}
              />
              {recipientError && (
                <p
                  id="cash-in-number-error"
                  role="alert"
                  className={errorTextClass}
                >
                  {recipientError}
                </p>
              )}
              {recipient.isFetching && (
                <p role="status" className="mt-1 text-xs text-slate-600">
                  Looking up customer…
                </p>
              )}
              {!recipient.isError &&
                recipient.data?.walletNumber === enteredNumber && (
                  <p role="status" className="mt-1 text-sm text-emerald-800">
                    Customer: {recipient.data.name} ({recipient.data.role})
                  </p>
                )}
              {canRetryLookup && (
                <button
                  type="button"
                  onClick={() => void recipient.refetch()}
                  className="mt-1 text-sm font-semibold text-indigo-700 underline"
                >
                  Retry recipient lookup
                </button>
              )}
            </div>

            <div>
              <label htmlFor="cash-in-amount" className={labelClass}>
                Amount (৳)
              </label>
              <input
                id="cash-in-amount"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="500.00"
                aria-invalid={errors.amount ? 'true' : 'false'}
                aria-describedby={
                  errors.amount ? 'cash-in-amount-error' : 'cash-in-amount-hint'
                }
                className={`${inputClass} tabular-nums`}
                {...register('amount')}
              />
              <p
                id="cash-in-amount-hint"
                className="mt-1 text-xs text-slate-600"
              >
                From 10.00 to 25,000.00 BDT.
              </p>
              {errors.amount && (
                <p
                  id="cash-in-amount-error"
                  role="alert"
                  className={errorTextClass}
                >
                  {errors.amount.message}
                </p>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={!canReview}
                className={primaryButton}
              >
                Review cash-in
              </button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
