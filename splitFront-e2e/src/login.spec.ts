import { expect, test, type Page } from '@playwright/test';
import { API_URL } from './support/env';
import { t } from './support/i18n';
import { visible } from './support/ionic';
import { clearMail, readOtp } from './support/outbox';
import { loginAs, USERS } from './support/session';

/** Primo passaggio del login: email -> "Invia codice". */
async function requestCode(page: Page, email: string) {
  clearMail(email);
  await page.getByRole('textbox', { name: t('login.email-label') }).fill(email);
  await page.getByRole('button', { name: t('login.send-code') }).click();
  await expect(page.getByRole('textbox', { name: t('login.code-label') })).toBeVisible();
}

async function enterCode(page: Page, otp: string) {
  await page.getByRole('textbox', { name: t('login.code-label') }).fill(otp);
  await page.getByRole('button', { name: t('login.submit'), exact: true }).click();
}

test.describe('login con codice via email', () => {
  test('un utente esistente riceve il codice ed entra su Activity', async ({ page }) => {
    await page.goto('/login');
    await requestCode(page, USERS.minni);

    // Un codice sbagliato non fa entrare, quello giusto si'.
    await enterCode(page, '000000');
    await expect(page.getByText(t('login.invalid-code'))).toBeVisible();
    await expect(page).toHaveURL(/\/login/);

    await enterCode(page, await readOtp(USERS.minni));
    await expect(page).toHaveURL(/\/tabs\/activity$/);
    // Minni non partecipa a nessuna spesa: stato vuoto.
    await expect(visible(page.getByText(t('activity.empty-title')))).toBeVisible();
  });

  test('dopo il login l\'app tiene il token del dispositivo e lo rimanda al login dopo', async ({ page }) => {
    await page.goto('/login');
    await requestCode(page, USERS.minni);
    await enterCode(page, await readOtp(USERS.minni));
    await expect(page).toHaveURL(/\/tabs\/activity$/);

    // Lo chiede da solo, appena c'e' una sessione.
    const stored = () =>
      page.evaluate((email) => JSON.parse(localStorage.getItem('split.deviceTokens') ?? '{}')[email] ?? null, USERS.minni);
    await expect.poll(stored).toMatch(/^v1\./);
    const token = await stored();

    // Esce e rientra: le due chiamate del login portano il token.
    await page.goto('/profile');
    await visible(page.getByText(t('profile.logout'))).click();
    await page.locator('ion-alert').getByRole('button', { name: t('profile.logout') }).click();
    await expect(page).toHaveURL(/\/login$/);
    const codeRequest = page.waitForRequest((request) => request.url().endsWith('/auth/email-otp/send-verification-otp'));
    await requestCode(page, USERS.minni);
    expect((await codeRequest).headers()['x-split-device']).toBe(token);
    const signInRequest = page.waitForRequest((request) => request.url().endsWith('/auth/sign-in/email-otp'));
    await enterCode(page, await readOtp(USERS.minni));
    expect((await signInRequest).headers()['x-split-device']).toBe(token);
    await expect(page).toHaveURL(/\/tabs\/activity$/);
  });

  // Un'email sconosciuta, con la registrazione aperta (come nello stack e2e),
  // crea l'account: vedi registration.spec.ts.

  test('un deep link senza sessione torna alla pagina chiesta dopo il login', async ({ page }) => {
    await page.goto('/tabs/balances');
    await expect(page).toHaveURL(/\/login\?returnUrl=%2Ftabs%2Fbalances/);

    await requestCode(page, USERS.minni);
    await enterCode(page, await readOtp(USERS.minni));

    await expect(page).toHaveURL(/\/tabs\/balances$/);
  });

  test('il logout dal Profilo chiude la sessione anche sul server', async ({ page }) => {
    const session = await loginAs(page, USERS.minni);
    // Il vecchio indirizzo della tab Profilo porta ancora alla pagina
    await page.goto('/tabs/profile');
    await expect(page).toHaveURL(/:\d+\/profile$/);
    await visible(page.getByText(t('profile.logout'))).click();
    await page.locator('ion-alert').getByRole('button', { name: t('profile.logout') }).click();
    await expect(page).toHaveURL(/\/login$/);

    // Il token di prima non vale piu'.
    await expect
      .poll(async () => {
        const response = await page.request.get(`${API_URL}/expense`, {
          headers: { Authorization: `Bearer ${session.accessToken}` },
        });
        return response.status();
      })
      .toBe(401);
  });
});
