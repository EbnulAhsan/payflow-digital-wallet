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
  useSendMoney,
  useSendMoneyRecipientLookup,
  type SendMoneyRecipient,
  type SendMoneyResult,
} from '../wallet/sendMoneyApi';
import { newIdempotencyKey } from '../lib/idempotency';
import { formatBdt } from '../lib/money';
import { problemMessage, readProblem } from '../lib/problem';
import {
  sendMoneySchema,
  type SendMoneyFormValues,
} from '../schemas/sendMoney';
import BalanceCard from '../wallet/BalanceCard';
import { useWallet } from '../wallet/walletApi';

const FIELD_ERRORS: Record<string, keyof SendMoneyFormValues> = {
  INVALID_RECIPIENT: 'toWalletNumber',
  RECIPIENT_INACTIVE: 'toWalletNumber',
  SELF_TRANSFER: 'toWalletNumber',
  INSUFFICIENT_BALANCE: 'amount',
  AMOUNT_INVALID: 'amount',
  AMOUNT_BELOW_MIN: 'amount',
  AMOUNT_ABOVE_MAX: 'amount',
};

function subtractBdt(balance: string, amount: string): string {
  const toMinorUnits = (value: string) => {
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
  };
  const difference = toMinorUnits(balance) - toMinorUnits(amount);
  const negative = difference < 0n;
  const absolute = negative ? -difference : difference;
  const whole = (absolute / 100n).toString();
  const fraction = (absolute % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

// FR-TXN-02: preview the recipient and require confirmation before sending.
export default function SendMoney() {
  const sendMoney = useSendMoney();
  const wallet = useWallet();
  const attempt = useRef<{ values: string; key: string } | null>(null);
  const [review, setReview] = useState<{
    values: SendMoneyFormValues;
    recipient: SendMoneyRecipient;
    balance: string;
  } | null>(null);
  const [done, setDone] = useState<SendMoneyResult | null>(null);
  const {
    control,
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<SendMoneyFormValues>({
    resolver: zodResolver(sendMoneySchema),
    defaultValues: { toWalletNumber: '', amount: '', note: '' },
  });
  const enteredNumber = (
    useWatch({ control, name: 'toWalletNumber' }) ?? ''
  ).trim();
  const recipient = useSendMoneyRecipientLookup(enteredNumber);

  const submit = (values: SendMoneyFormValues) => {
    const signature = JSON.stringify(values);
    if (attempt.current?.values !== signature) {
      attempt.current = { values: signature, key: newIdempotencyKey() };
    }
    sendMoney.mutate(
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

  const errorCode = readProblem(sendMoney.error)?.code;
  const formError =
    sendMoney.isError && !(errorCode && FIELD_ERRORS[errorCode])
      ? problemMessage(sendMoney.error)
      : null;
  const lookupError = recipient.isError
    ? problemMessage(recipient.error)
    : null;
  const numberIsValid = /^01[3-9]\d{8}$/.test(enteredNumber);
  const canReview =
    wallet.data !== undefined &&
    (!numberIsValid ||
      (recipient.data?.walletNumber === enteredNumber &&
        !recipient.isFetching));

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
      <header>
        <h1 className="text-xl font-bold text-slate-900">Send money</h1>
        <p className="mt-1 text-sm text-slate-600">
          Send money to another active customer.
        </p>
      </header>

      <BalanceCard label="Available wallet balance" />

      {done && (
        <p
          role="status"
          className="max-w-md rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          {formatBdt(done.amount)} sent to {done.to.name} (
          {done.to.walletNumber}). Reference{' '}
          <span className="font-semibold">{done.reference}</span>. Your balance
          is now {formatBdt(done.balanceAfter)}.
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
              Confirm this transfer. It cannot be undone.
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-slate-600">Recipient</dt>
              <dd className="font-semibold text-slate-900">
                {review.recipient.name} ({review.recipient.role})
              </dd>
              <dt className="text-slate-600">Wallet number</dt>
              <dd className="font-semibold text-slate-900">
                {review.values.toWalletNumber}
              </dd>
              <dt className="text-slate-600">Amount</dt>
              <dd className="tabular-nums font-semibold text-slate-900">
                {formatBdt(review.values.amount)}
              </dd>
              <dt className="text-slate-600">Balance after send</dt>
              <dd className="tabular-nums font-semibold text-slate-900">
                {formatBdt(subtractBdt(review.balance, review.values.amount))}
              </dd>
              {review.values.note && (
                <>
                  <dt className="text-slate-600">Note</dt>
                  <dd className="font-semibold text-slate-900">
                    {review.values.note}
                  </dd>
                </>
              )}
            </dl>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => {
                  sendMoney.reset();
                  setReview(null);
                }}
                disabled={sendMoney.isPending}
                className={secondaryButton}
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => submit(review.values)}
                disabled={sendMoney.isPending}
                className={primaryButton}
              >
                {sendMoney.isPending ? 'Sending…' : 'Confirm send'}
              </button>
            </div>
          </>
        ) : (
          <form
            noValidate
            aria-label="Send money"
            onSubmit={(event) => {
              sendMoney.reset();
              void handleSubmit((values) => {
                setDone(null);
                if (
                  !wallet.data ||
                  recipient.data?.walletNumber !== values.toWalletNumber
                ) {
                  return;
                }
                setReview({
                  values,
                  recipient: recipient.data,
                  balance: wallet.data.balance,
                });
              })(event);
            }}
            className="space-y-4"
          >
            <div>
              <label htmlFor="send-money-number" className={labelClass}>
                Recipient wallet number
              </label>
              <input
                id="send-money-number"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="01711000002"
                aria-invalid={errors.toWalletNumber ? 'true' : 'false'}
                aria-describedby={
                  errors.toWalletNumber ? 'send-money-number-error' : undefined
                }
                className={inputClass}
                {...register('toWalletNumber')}
              />
              {errors.toWalletNumber && (
                <p
                  id="send-money-number-error"
                  role="alert"
                  className={errorTextClass}
                >
                  {errors.toWalletNumber.message}
                </p>
              )}
              {recipient.isFetching && (
                <p role="status" className="mt-1 text-xs text-slate-600">
                  Looking up customer…
                </p>
              )}
              {recipient.data?.walletNumber === enteredNumber && (
                <p role="status" className="mt-1 text-sm text-emerald-800">
                  Customer: {recipient.data.name} ({recipient.data.role})
                </p>
              )}
              {lookupError && (
                <p role="alert" className={errorTextClass}>
                  {lookupError}
                </p>
              )}
              {recipient.isError && (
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
              <label htmlFor="send-money-amount" className={labelClass}>
                Amount (৳)
              </label>
              <input
                id="send-money-amount"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="3000.00"
                aria-invalid={errors.amount ? 'true' : 'false'}
                aria-describedby={
                  errors.amount ? 'send-money-amount-error' : 'send-money-hint'
                }
                className={`${inputClass} tabular-nums`}
                {...register('amount')}
              />
              <p id="send-money-hint" className="mt-1 text-xs text-slate-600">
                From 10.00 to 25,000.00 BDT.
              </p>
              {errors.amount && (
                <p
                  id="send-money-amount-error"
                  role="alert"
                  className={errorTextClass}
                >
                  {errors.amount.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="send-money-note" className={labelClass}>
                Note (optional)
              </label>
              <input
                id="send-money-note"
                type="text"
                maxLength={140}
                aria-invalid={errors.note ? 'true' : 'false'}
                aria-describedby={
                  errors.note ? 'send-money-note-error' : undefined
                }
                className={inputClass}
                {...register('note')}
              />
              {errors.note && (
                <p
                  id="send-money-note-error"
                  role="alert"
                  className={errorTextClass}
                >
                  {errors.note.message}
                </p>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={!canReview}
                className={primaryButton}
              >
                Review transfer
              </button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
