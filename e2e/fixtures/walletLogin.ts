import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  expect,
  type Locator,
  type Page,
  type Response,
  type TestInfo,
} from '@playwright/test';
import { LoginPage } from '../pages/LoginPage';

// The API allows 10 logins per minute per IP.
const LOGIN_WINDOW_MS = 60_000;

// A retry runs in a new process, so the time is kept in a file. Playwright
// empties this folder at the start of every run, but not between retries.
const lastLoginFile = (testInfo: TestInfo) =>
  join(testInfo.project.outputDir, 'last-login.txt');

function rememberLogin(testInfo: TestInfo) {
  const file = lastLoginFile(testInfo);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, String(Date.now()));
}

// On a retry, starts at least 60 s after the previous attempt's last login.
export async function waitForLoginWindow(testInfo: TestInfo) {
  if (testInfo.retry === 0) return;
  let lastLogin: number;
  try {
    lastLogin = Number(readFileSync(lastLoginFile(testInfo), 'utf8'));
  } catch {
    return; // The previous attempt failed before its first login.
  }
  const wait = Math.max(0, lastLogin + LOGIN_WINDOW_MS - Date.now());
  testInfo.setTimeout(testInfo.timeout + wait);
  await delay(wait);
}

// fill() writes its value into the HTML report, even when the test passes.
// This enters the value without recording it there.
export async function fillSecret(input: Locator, value: string) {
  await input.evaluate((element, text) => {
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    setValue.call(element, text);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

const isAuthCall =
  (name: 'login' | 'refresh' | 'register') => (response: Response) =>
    response.request().method() === 'POST' &&
    new URL(response.url()).pathname.endsWith(`/auth/${name}`);

// Submits a form that holds secrets. Unless it succeeds, the form stays open,
// so it is emptied: a failure report includes the text of every field.
export async function submitSecrets(
  page: Page,
  call: 'login' | 'register',
  button: Locator,
  secrets: Locator[],
): Promise<Response> {
  let accepted = false;
  try {
    const [response] = await Promise.all([
      page.waitForResponse(isAuthCall(call), { timeout: 30_000 }),
      button.click({ timeout: 30_000 }),
    ]);
    accepted = response.ok();
    return response;
  } finally {
    if (!accepted) {
      for (const input of secrets) await input.fill('', { timeout: 5_000 });
    }
  }
}

export async function logIn(
  page: Page,
  testInfo: TestInfo,
  mobile: string,
  password: string,
  expectedStatus = 200,
) {
  const login = new LoginPage(page);
  // The app first tries to restore a session. If that fails after the login,
  // it signs the user out again, so let it finish.
  await Promise.all([
    page.waitForResponse(isAuthCall('refresh')),
    login.goto(),
  ]);

  await fillSecret(login.idInput, mobile);
  await fillSecret(login.passwordInput, password);
  rememberLogin(testInfo);
  const response = await submitSecrets(page, 'login', login.signInButton, [
    login.idInput,
    login.passwordInput,
  ]);
  rememberLogin(testInfo);

  if (response.status() === 429) {
    const { code } = (await response.json().catch(() => ({}))) as {
      code?: string;
    };
    throw new Error(
      code === 'TEMPORARILY_LOCKED'
        ? 'login rate limit (429): the account is locked after too many failed logins'
        : 'login rate limit (429): more than 10 logins in a minute from this IP',
    );
  }
  expect(response.status(), 'login response status').toBe(expectedStatus);
}
