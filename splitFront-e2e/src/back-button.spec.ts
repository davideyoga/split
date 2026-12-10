import { expect, type Page, test } from '@playwright/test';
import { t } from './support/i18n';
import { toast, topModal, visible } from './support/ionic';
import { loginAs, USERS } from './support/session';

/**
 * Tasto indietro del browser/PWA con un overlay aperto (services/overlay-back.ts):
 * chiude l'overlay in cima, senza cambiare la pagina sotto e senza uscire
 * dall'app. Bug dell'alpha (TODO.md, 2026-11-08): la modale restava sopra e
 * sotto cambiava la pagina.
 */

const openModals = (page: Page) => page.locator('ion-modal:not(.overlay-hidden)');

test.beforeEach(async ({ page }) => {
  await loginAs(page, USERS.battiscopa);
});

test('indietro chiude la modale "Nuova spesa" e resta su Attivita\'', async ({ page }) => {
  // Prima voce della cronologia dell'app: senza il rimedio si usciva dall'app.
  await page.goto('/tabs/activity');
  await visible(page.getByRole('button', { name: t('expense-form.title-new') })).click();
  await expect(topModal(page).getByText(t('expense-form.title-new'))).toBeVisible();

  await page.goBack();

  await expect(openModals(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/tabs\/activity$/);
  await expect(visible(page.getByRole('button', { name: t('expense-form.title-new') }))).toBeVisible();
});

test('overlay annidati: indietro chiude solo quello in cima', async ({ page }) => {
  await page.goto('/tabs/activity');
  await visible(page.getByRole('button', { name: t('expense-form.title-new') })).click();
  await topModal(page).getByText(t('expense-form.split-with')).click();
  await expect(openModals(page)).toHaveCount(2);

  await page.goBack();
  await expect(openModals(page)).toHaveCount(1);
  await expect(topModal(page).getByText(t('expense-form.title-new'))).toBeVisible();

  await page.goBack();
  await expect(openModals(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/tabs\/activity$/);
});

test('dopo Annulla, indietro torna alla pagina precedente al primo colpo', async ({ page }) => {
  await page.goto('/tabs/activity');
  await page.getByRole('tab', { name: t('tabs.groups') }).click();
  await expect(page).toHaveURL(/\/tabs\/groups$/);

  await visible(page.getByRole('button', { name: t('groups.new-group') })).click();
  await topModal(page).getByRole('button', { name: t('groups.cancel') }).click();
  await expect(openModals(page)).toHaveCount(0);

  await page.goBack();
  await expect(page).toHaveURL(/\/tabs\/activity$/);
});

test('salvare e aprire una pagina subito dopo non rompe la cronologia', async ({ page }) => {
  await page.goto('/tabs/groups');
  await visible(page.getByRole('button', { name: t('groups.new-group') })).click();
  await topModal(page).getByRole('textbox', { name: t('groups.name-label') }).fill('Gita col tasto indietro');
  await topModal(page).getByRole('button', { name: t('groups.create') }).click();
  await expect(toast(page, t('groups.created'))).toBeVisible();

  // "Crea" chiude la modale e apre subito il gruppo.
  await expect(page).toHaveURL(/\/tabs\/groups\/[0-9a-f-]{36}\?segment=members$/);
  await expect(openModals(page)).toHaveCount(0);

  await page.goBack();
  await expect(page).toHaveURL(/\/tabs\/groups$/);
  // Un heading, non getByText: durante l'animazione del back il titolo del gruppo
  // (ion-title, non un heading) e' ancora visibile insieme alla riga della lista.
  await expect(visible(page.getByRole('heading', { name: 'Gita col tasto indietro' }))).toBeVisible();
});
