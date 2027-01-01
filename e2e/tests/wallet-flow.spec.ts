import { randomInt } from 'node:crypto';
import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from '@playwright/test';
import {
  expectOwnEntry,
  expectTransfer,
  retireCustomer,
  type Session,
} from '../fixtures/walletApi';
import { readWalletEnv, type WalletEnv } from '../fixtures/walletEnv';
import { fillSecret, logIn, submitSecrets } from '../fixtures/walletLogin';

const REFERENCE = /^PF-\d{8}-[A-Z0-9]{8}$/;

function newCustomer(firstName: string) {
  const digits = String(randomInt(100_000_000)).padStart(8, '0');
  return {
    fullName: `${firstName} E2E${digits}`,
    mobile: `019${digits}`,
    email: `${firstName.toLowerCase()}.${digits}@example.com`,
  };
}
type Customer = ReturnType<typeof newCustomer>;

const newPage = async (browser: Browser) =>
  (await browser.newContext()).newPage();

// Uses the menu: a page reload would need another session refresh.
const openFromMenu = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name, exact: true })
    .click();

async function register(page: Page, customer: Customer, password: string) {
  await page.goto('/register');
  await page.getByRole('button', { name: 'Customer', exact: true }).click();
  await page.getByLabel('Full Name').fill(customer.fullName);
  await page.getByLabel('Mobile (11 Digits)').fill(customer.mobile);
  await page.getByLabel('Email Address').fill(customer.email);
  const passwordInput = page.getByLabel('Password', { exact: true });
  await fillSecret(passwordInput, password);
  await submitSecrets(
    page,
    'register',
    page.getByRole('button', { name: 'Submit for Activation' }),
    [passwordInput],
  );
  await expect(page.getByRole('status')).toContainText(
    'Your account is pending activation',
  );
}

async function activate(page: Page, customer: Customer) {
  await page.getByLabel('Name or mobile').fill(customer.mobile);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: customer.mobile });
  await expect(row.getByText('Pending', { exact: true })).toBeVisible();
  await row
    .getByRole('button', { name: `Activate ${customer.fullName}`, exact: true })
    .click();
  await expect(
    page.getByText(`${customer.fullName} is now active and has a wallet.`),
  ).toBeVisible();
  await expect(row.getByText('Active', { exact: true })).toBeVisible();
  // A new wallet starts empty.
  await expect(row.getByText('৳ 0.00', { exact: true })).toBeVisible();
}

async function readReference(result: Locator) {
  const reference = result.getByText(REFERENCE);
  await expect(reference).toBeVisible();
  return reference.innerText();
}

const expectBalance = (page: Page, balance: string) =>
  expect(
    page
      .getByRole('region', { name: 'Available balance', exact: true })
      .getByText(balance, { exact: true }),
  ).toBeVisible();

test.describe('Wallet flow (WAL-40)', () => {
  let env: WalletEnv;
  // Kept for the cleanup: only customers of this run are ever touched.
  const created: Customer[] = [];
  let admin: Session | undefined;

  // Runs before any page exists, so a wrong BASE_URL never gets a request.
  test.beforeAll(() => {
    env = readWalletEnv();
  });

  // Runs after a pass and after a failure. An error here fails the run too, and
  // Playwright lists it next to the original test error.
  test.afterEach('retire the customers of this run', async ({ browser }) => {
    if (created.length === 0) return;
    if (!admin) {
      const page = await newPage(browser);
      admin = {
        page,
        accessToken: await logIn(page, env.ADMIN_MOBILE, env.ADMIN_PASSWORD),
      };
    }
    const failures: string[] = [];
    for (const { mobile } of created) {
      try {
        const outcome = await retireCustomer(admin, mobile);
        console.log(`cleanup: ${mobile} ${outcome}`);
      } catch (error) {
        failures.push(`${mobile} ${(error as Error).message}`);
      }
    }
    if (failures.length > 0) {
      throw new Error(`Cleanup failed:\n${failures.join('\n')}`);
    }
  });

  test('register, activate, cash-in and send money', async ({ browser }) => {
    const rahim = newCustomer('Rahim');
    const karim = newCustomer('Karim');
    const rahimPage = await newPage(browser);
    const karimPage = await newPage(browser);
    created.push(rahim, karim);
    let agent!: Session;
    let rahimSession!: Session;
    let karimSession!: Session;
    let cashInReference = '';
    let sendReference = '';

    await test.step('Rahim and Karim register and are PENDING', async () => {
      await register(rahimPage, rahim, env.CUSTOMER_PASSWORD);
      await register(karimPage, karim, env.CUSTOMER_PASSWORD);
    });

    await test.step('Rahim cannot log in while PENDING', async () => {
      await logIn(rahimPage, rahim.mobile, env.CUSTOMER_PASSWORD, 403);
      await expect(rahimPage.getByRole('alert')).toContainText(
        'Your account is not active yet',
      );
      await expect(rahimPage).toHaveURL(/\/login$/);
    });

    await test.step('Admin activates both customers', async () => {
      const page = await newPage(browser);
      const accessToken = await logIn(
        page,
        env.ADMIN_MOBILE,
        env.ADMIN_PASSWORD,
      );
      admin = { page, accessToken };
      await openFromMenu(page, 'Users');
      await activate(page, rahim);
      await activate(page, karim);
    });

    await test.step('Agent cashes in 5,000 BDT to Rahim', async () => {
      const page = await newPage(browser);
      const accessToken = await logIn(
        page,
        env.AGENT_MOBILE,
        env.AGENT_PASSWORD,
      );
      agent = { page, accessToken };
      await expect(
        page,
        'the agent must have replaced the temporary password',
      ).toHaveURL(/\/agent$/);
      await openFromMenu(page, 'Cash-in');
      await page.getByLabel('Customer wallet number').fill(rahim.mobile);
      await expect(page.getByText(/^Customer: Rahim /)).toBeVisible();
      await page.getByLabel('Amount (৳)').fill('5000');
      await page.getByRole('button', { name: 'Review cash-in' }).click();
      await page.getByRole('button', { name: 'Confirm cash-in' }).click();
      const result = page
        .getByRole('status')
        .filter({ hasText: '৳ 5,000.00 deposited to Rahim' });
      cashInReference = await readReference(result);
    });

    await test.step('Rahim has 5,000.00 and sends 3,000 BDT to Karim', async () => {
      const accessToken = await logIn(
        rahimPage,
        rahim.mobile,
        env.CUSTOMER_PASSWORD,
      );
      rahimSession = { page: rahimPage, accessToken };
      await expectBalance(rahimPage, '৳ 5,000.00');

      await openFromMenu(rahimPage, 'Send');
      await rahimPage.getByLabel('Recipient wallet number').fill(karim.mobile);
      await expect(rahimPage.getByText(/^Customer: Karim /)).toBeVisible();
      await rahimPage.getByLabel('Amount (৳)').fill('3000');
      await rahimPage.getByRole('button', { name: 'Review transfer' }).click();
      await rahimPage.getByRole('button', { name: 'Confirm send' }).click();
      const result = rahimPage
        .getByRole('status')
        .filter({ hasText: '৳ 3,000.00 sent to Karim' });
      sendReference = await readReference(result);

      await openFromMenu(rahimPage, 'Home');
      await expectBalance(rahimPage, '৳ 2,000.00');
    });

    await test.step('Karim has 3,000.00', async () => {
      const accessToken = await logIn(
        karimPage,
        karim.mobile,
        env.CUSTOMER_PASSWORD,
      );
      karimSession = { page: karimPage, accessToken };
      await expectBalance(karimPage, '৳ 3,000.00');
    });

    await test.step('Cash-in moved 5,000 from the agent to Rahim', async () => {
      const { fromAfter, toBefore, toAfter } = await expectTransfer(
        admin!,
        'CASH_IN_COMPLETED',
        cashInReference,
        '5000.00',
      );
      expect(toBefore).toBe('0.00');
      expect(toAfter).toBe('5000.00');
      await expectOwnEntry(agent, cashInReference, {
        amount: '5000.00',
        direction: 'OUT',
        balanceAfter: fromAfter,
      });
      await expectOwnEntry(rahimSession, cashInReference, {
        amount: '5000.00',
        direction: 'IN',
        balanceAfter: '5000.00',
      });
    });

    await test.step('Send moved 3,000 from Rahim to Karim', async () => {
      const { fromAfter, toBefore, toAfter } = await expectTransfer(
        admin!,
        'SEND_MONEY_COMPLETED',
        sendReference,
        '3000.00',
      );
      expect(fromAfter).toBe('2000.00');
      expect(toBefore).toBe('0.00');
      expect(toAfter).toBe('3000.00');
      await expectOwnEntry(rahimSession, sendReference, {
        amount: '3000.00',
        direction: 'OUT',
        balanceAfter: '2000.00',
      });
      await expectOwnEntry(karimSession, sendReference, {
        amount: '3000.00',
        direction: 'IN',
        balanceAfter: '3000.00',
      });
    });
  });
});
