import { expect, test } from '@playwright/test';
import { API_URL } from './support/env';
import { t } from './support/i18n';
import { topModal, visible } from './support/ionic';
import { createExpense, loginAs, USERS } from './support/session';

test('con poca rete: logo all\'avvio, poi lo scheletro finché non arrivano le spese', async ({ page }) => {
  const orazio = await loginAs(page, USERS.orazio);
  await createExpense(page.request, orazio, { amount: 12, description: 'Caffè' });

  // Rete lenta simulata: le spese arrivano solo quando lo decide il test.
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(`${API_URL}/expense`, async (route) => {
    await released;
    await route.continue();
  });

  await page.goto('/tabs/activity');

  // Pagina e traduzioni pronte: via il logo dell'avvio, dentro lo scheletro.
  const skeleton = visible(page.getByRole('status').filter({ hasText: t('common.loading') }));
  await expect(skeleton).toBeVisible();
  await expect(page.locator('#boot-splash')).toHaveCount(0);
  await expect(visible(page.getByText(t('activity.empty-title')))).toHaveCount(0);

  release();
  await expect(visible(page.locator('app-expense-list'))).toContainText('Caffè');
  await expect(skeleton).toHaveCount(0);
});

test('gruppi che non si caricano: si vede l\'errore, non "nessun gruppo"', async ({ page }) => {
  await loginAs(page, USERS.orazio);

  // GET /api/group in errore (la creazione dei gruppi non c'entra).
  let failing = true;
  await page.route(`${API_URL}/group`, async (route) => {
    if (failing && route.request().method() === 'GET') {
      await route.fulfill({ status: 500, json: { message: 'Internal server error' } });
    } else {
      await route.continue();
    }
  });

  // Tab Gruppi: il messaggio d'errore al posto dell'empty state.
  await page.goto('/tabs/groups');
  await expect(visible(page.getByText(t('groups.load-error')))).toBeVisible();
  await expect(visible(page.getByText(t('groups.empty-title')))).toHaveCount(0);

  // Scelta dei partecipanti, segmento Gruppo: errore e "Riprova".
  await page.goto('/tabs/activity');
  await visible(page.getByRole('button', { name: t('expense-form.title-new') })).first().click();
  await topModal(page).getByRole('button', { name: t('expense-form.split-with') }).click();
  await topModal(page).locator('ion-segment-button[value="group"]').click();
  await expect(topModal(page).getByText(t('select-participant.groups-load-error'))).toBeVisible();
  await expect(topModal(page).getByText(t('select-participant.no-groups'))).toHaveCount(0);

  failing = false;
  await topModal(page).getByRole('button', { name: t('common.retry') }).click();
  await expect(topModal(page).getByText(t('select-participant.groups-load-error'))).toHaveCount(0);
  await expect(topModal(page).getByText(t('select-participant.no-groups'))).toBeVisible();
});
