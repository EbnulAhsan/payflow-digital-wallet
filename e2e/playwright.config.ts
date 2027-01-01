import { defineConfig, devices } from '@playwright/test';
import 'dotenv/config';

const isCI = !!process.env.CI;
// WAL-40: moves money on staging, so only the wallet project may run it.
const walletFlow = /wallet-flow\.spec\.ts$/;

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers: 1,
  reporter: [[isCI ? 'github' : 'list'], ['html', { open: 'never' }]],
  use: {
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'local',
      testIgnore: walletFlow,
      use: {
        ...devices['Desktop Chrome'],
        baseURL: process.env.LOCAL_URL ?? 'http://localhost:5173',
      },
    },
    {
      name: 'staging',
      testIgnore: walletFlow,
      use: {
        ...devices['Desktop Chrome'],
        baseURL: process.env.STAGING_URL,
      },
    },
    {
      name: 'wallet',
      testMatch: walletFlow,
      // A retry would move money again and hide a flaky result.
      retries: 0,
      timeout: 180_000,
      // Staging can be slow on the first request after a quiet period.
      expect: { timeout: 20_000 },
      use: {
        ...devices['Desktop Chrome'],
        // Wide enough for the admin users table (1280 px and up).
        viewport: { width: 1440, height: 900 },
        baseURL: process.env.BASE_URL,
        // Traces record passwords and tokens, and the CI report of this
        // public repository can be downloaded by others.
        trace: 'off',
      },
    },
  ],
});
