import {
  expect,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';
import { LoginPage } from '../pages/LoginPage';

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

// Returns the access token, or '' when a refused login was expected.
export async function logIn(
  page: Page,
  mobile: string,
  password: string,
  expectedStatus = 200,
): Promise<string> {
  const login = new LoginPage(page);
  // The app first tries to restore a session. If that fails after the login,
  // it signs the user out again, so let it finish.
  await Promise.all([
    page.waitForResponse(isAuthCall('refresh')),
    login.goto(),
  ]);

  await fillSecret(login.idInput, mobile);
  await fillSecret(login.passwordInput, password);
  const response = await submitSecrets(page, 'login', login.signInButton, [
    login.idInput,
    login.passwordInput,
  ]);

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
  if (!response.ok()) return '';
  return ((await response.json()) as { accessToken: string }).accessToken;
}
