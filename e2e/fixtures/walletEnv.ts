const STAGING_WEB_URL = 'https://payflow-digital-wallet-web-staging.vercel.app';

const REQUIRED = [
  'BASE_URL',
  'ADMIN_MOBILE',
  'ADMIN_PASSWORD',
  'AGENT_MOBILE',
  'AGENT_PASSWORD',
  'CUSTOMER_PASSWORD',
] as const;

export type WalletEnv = Record<(typeof REQUIRED)[number], string>;

// Allowlist: every other host, Vercel previews included, calls the production
// API. Errors name the variables but never print their values.
export function readWalletEnv(
  env: Record<string, string | undefined> = process.env,
): WalletEnv {
  const missing = REQUIRED.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(`Missing in e2e/.env or CI secrets: ${missing.join(', ')}`);
  }
  if (env.BASE_URL!.replace(/\/$/, '') !== STAGING_WEB_URL) {
    throw new Error(
      `BASE_URL is not allowed. The wallet flow only runs against ${STAGING_WEB_URL}`,
    );
  }
  return env as WalletEnv;
}
