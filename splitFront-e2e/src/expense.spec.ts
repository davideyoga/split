import { expect, test } from '@playwright/test';
import { API_URL } from './support/env';
import { t } from './support/i18n';
import { fillInput, toast, topModal, visible } from './support/ionic';
import { apiLogin, createExpense, loginAs, presetCategoryId, USERS } from './support/session';

// Stesso formato dei template (`date: 'dd/MM/yyyy'`).
function label(date: Date): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${date.getFullYear()}`;
}

// Un giorno dello stesso mese diverso da `today` (cosi' il calendario non
// deve cambiare mese).
function otherDayThisMonth(today: Date): Date {
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() === 1 ? 2 : 1);
}

test('nuova spesa divisa in parti uguali, dettaglio ed eliminazione', async ({ page }) => {
  await loginAs(page, USERS.pippo);
  await page.goto('/tabs/activity');

  // FAB → modale "Nuova spesa"
  await page.getByRole('button', { name: t('expense-form.title-new') }).click();
  await topModal(page).getByRole('textbox', { name: t('expense-form.amount') }).fill('30');
  await fillInput(topModal(page).getByRole('textbox', { name: t('expense-form.description-label') }), 'Cena al lago');

  // "Dividi con" → modale di scelta (sopra la form) → Pluto
  await topModal(page).getByRole('button', { name: t('expense-form.split-with') }).click();
  await topModal(page).getByPlaceholder(t('select-participant.search-placeholder')).fill('Pluto');
  await topModal(page).getByRole('button', { name: t('select-participant.search'), exact: true }).click();
  await topModal(page).getByRole('button', { name: 'Pluto', exact: true }).click();

  // Tornati alla form: 30 € in due
  await expect(
    topModal(page).getByText(t('expense-form.split-each', { amount: '€15.00' })),
  ).toBeVisible();
  await topModal(page).getByRole('button', { name: t('expense-form.save') }).click();
  await expect(toast(page, t('expense-form.created'))).toBeVisible();

  // In Activity la riga mostra in grande la mia quota, e sotto quanto ho
  // anticipato per Pluto
  const cena = visible(page.locator('app-expense-list ion-item').filter({ hasText: 'Cena al lago' }));
  await expect(cena.locator('.main')).toHaveText('€15.00');
  await expect(cena).toContainText(t('expense-list.you-paid', { amount: '€30.00' }));
  await expect(cena).toContainText(t('expense-list.with-one', { name: 'Pluto' }));
  await expect(cena).toContainText(t('expense-list.you-lent', { amount: '15.00' }));

  // Il dettaglio mostra le quote
  await cena.click();
  await expect(page).toHaveURL(/\/tabs\/activity\/expense\/[0-9a-f-]{36}$/);
  // Per ruolo, non per testo: durante la transizione Activity (che mostra
  // anch'essa "€30.00") è ancora visibile sotto il dettaglio.
  await expect(page.getByRole('heading', { name: '€30.00' })).toBeVisible();
  await expect(
    visible(page.locator('app-expense-detail .participants ion-item').filter({ hasText: 'Pluto' })),
  ).toContainText('€15.00');

  // Elimina, con conferma
  await page.getByRole('button', { name: t('expense-detail.delete') }).click();
  await page
    .locator('ion-alert')
    .getByRole('button', { name: t('expense-detail.delete') })
    .click();
  await expect(toast(page, t('expense-detail.deleted'))).toBeVisible();
  await expect(page).toHaveURL(/\/tabs\/activity$/);
  await expect(visible(page.getByText(t('activity.empty-title')))).toBeVisible();
});

test('data della spesa: oggi di default, modificabile; la data di inserimento la decide il server', async ({ page }) => {
  const session = await loginAs(page, USERS.pippo);
  const auth = { Authorization: `Bearer ${session.accessToken}` };
  await page.goto('/tabs/activity');

  // Nuova spesa senza toccare la data: vale oggi
  await page.getByRole('button', { name: t('expense-form.title-new') }).click();
  await topModal(page).getByRole('textbox', { name: t('expense-form.amount') }).fill('12');
  await fillInput(topModal(page).getByRole('textbox', { name: t('expense-form.description-label') }), 'Gelato');
  await topModal(page).getByRole('button', { name: t('expense-form.save') }).click();
  await expect(toast(page, t('expense-form.created'))).toBeVisible();

  const today = new Date();
  // Le spese sono raggruppate per giorno: l'unica spesa sta sotto "Oggi". Una
  // spesa senza partecipanti e' solo mia.
  const row = visible(page.locator('app-expense-list ion-item').filter({ hasText: 'Gelato' }));
  await expect(visible(page.locator('app-expense-list h3.day'))).toHaveText(t('expense-list.today'));
  await expect(row).toContainText(t('expense-list.only-you'));
  await expect(row.locator('.main')).toHaveText('€12.00');

  // Dettaglio → Modifica → un altro giorno dello stesso mese dal calendario
  await row.click();
  await expect(page).toHaveURL(/\/tabs\/activity\/expense\/[0-9a-f-]{36}$/);
  await expect(visible(page.getByText(t('expense-detail.created', { name: 'Pippo', date: label(today) })))).toBeVisible();
  await page.getByRole('button', { name: t('expense-detail.edit') }).click();
  await expect(topModal(page).getByText(t('expense-form.title-edit'))).toBeVisible();
  await topModal(page).locator('ion-datetime-button').click();

  const target = otherDayThisMonth(today);
  // dispatchEvent e non click(): portando in vista la cella il calendario
  // puo' scorrere al mese dopo, e il clic per coordinate finiva sul giorno
  // del mese successivo nella stessa posizione (1/11 -> 6/12).
  await topModal(page)
    .locator(
      `.calendar-day[data-day="${target.getDate()}"][data-month="${target.getMonth() + 1}"][data-year="${target.getFullYear()}"]`,
    )
    .dispatchEvent('click');
  await topModal(page).getByRole('button', { name: t('expense-form.date-done') }).click();
  await topModal(page).getByRole('button', { name: t('expense-form.save') }).click();
  await expect(toast(page, t('expense-form.updated'))).toBeVisible();
  // Nel dettaglio, non nella form che sta ancora chiudendosi (anche lei ha
  // una riga "Date").
  await expect(
    visible(page.locator('app-expense-detail .facts ion-item').filter({ hasText: t('expense-detail.date') })),
  ).toContainText(label(target));
  await expect(visible(page.locator('app-expense-history ion-item'))).toContainText(
    t('expense-history.date', { from: label(today), to: label(target) }),
  );

  // `createdDate` non e' nei DTO: mandata dal client viene scartata, sia in
  // modifica sia in creazione.
  const publicId = page.url().split('/').pop() as string;
  const before = await (await page.request.get(`${API_URL}/expense/${publicId}`, { headers: auth })).json();
  const patched = await page.request.patch(`${API_URL}/expense/${publicId}`, {
    headers: auth,
    data: { createdDate: '2000-01-01T00:00:00.000Z' },
  });
  expect(patched.ok()).toBeTruthy();
  expect((await patched.json()).createdDate).toBe(before.createdDate);

  const created = await page.request.post(`${API_URL}/expense`, {
    headers: auth,
    data: { amount: 5, date: '2026-01-15', createdDate: '2000-01-01T00:00:00.000Z' },
  });
  expect(created.ok()).toBeTruthy();
  const body = await created.json();
  expect(body.date.slice(0, 10)).toBe('2026-01-15');
  expect(new Date(body.createdDate).getFullYear()).not.toBe(2000);
});

// Tetti sui dati in arrivo (splitBack/src/app/limits.ts): oltre, 400 e niente
// viene salvato.
test('importi e testi oltre i tetti vengono rifiutati', async ({ request }) => {
  const { accessToken, user } = await apiLogin(request, USERS.pippo);
  const headers = { Authorization: `Bearer ${accessToken}` };
  const post = (path: string, data: unknown) => request.post(`${API_URL}/${path}`, { headers, data });

  expect((await post('expense', { amount: 1_000_000_000 })).status()).toBe(201);
  expect((await post('expense', { amount: 1_000_000_000.01 })).status()).toBe(400);
  expect((await post('expense', { amount: 1e300 })).status()).toBe(400);
  expect((await post('expense', { amount: 5, description: 'x'.repeat(300) })).status()).toBe(201);
  expect((await post('expense', { amount: 5, description: 'x'.repeat(301) })).status()).toBe(400);
  expect(
    (await post('expense', { amount: 5, participantPublicIds: Array.from({ length: 101 }, () => user.publicId) })).status(),
  ).toBe(400);
  expect((await post('group', { name: 'x'.repeat(61) })).status()).toBe(400);
  expect((await post('category', { name: 'x'.repeat(41) })).status()).toBe(400);
  expect(
    (await post('settlement', { fromPublicId: user.publicId, toPublicId: user.publicId, amount: 1e300 })).status(),
  ).toBe(400);

  // La nota di un rimborso ha lo stesso tetto della descrizione: 300 caratteri.
  const [pluto] = await (await request.get(`${API_URL}/user`, { headers, params: { q: 'Pluto' } })).json();
  const settle = (note: string) =>
    post('settlement', { fromPublicId: user.publicId, toPublicId: pluto.publicId, amount: 1, note });
  const withNote = await settle('x'.repeat(300));
  expect(withNote.status()).toBe(201);
  expect((await settle('x'.repeat(301))).status()).toBe(400);
  // Tolto subito: non deve restare nei saldi di Pippo e Pluto.
  const { publicId } = await withNote.json();
  expect((await request.delete(`${API_URL}/settlement/${publicId}`, { headers })).status()).toBe(204);
});

test('in lista il titolo è la descrizione, altrimenti il nome della categoria', async ({ page }) => {
  const session = await loginAs(page, USERS.pippo);
  const food = await presetCategoryId(page.request, session, 'food');
  const transport = await presetCategoryId(page.request, session, 'transport');
  const { publicId: custom } = await (
    await page.request.post(`${API_URL}/category`, {
      headers: { Authorization: `Bearer ${session.accessToken}` },
      data: { name: 'Regali' },
    })
  ).json();

  await createExpense(page.request, session, { amount: 12, categoryPublicId: food });
  await createExpense(page.request, session, { amount: 7, categoryPublicId: custom });
  await createExpense(page.request, session, { amount: 3, description: 'Biglietto bus', categoryPublicId: transport });
  await createExpense(page.request, session, { amount: 4 });

  await page.goto('/tabs/activity');
  const list = visible(page.locator('app-activity app-expense-list'));
  const title = (name: string) => list.getByRole('heading', { name, exact: true });
  // Senza descrizione: il nome della categoria, preset (tradotto) o personale.
  await expect(title(t('categories.food'))).toHaveCount(1);
  await expect(title('Regali')).toHaveCount(1);
  // Con la descrizione la categoria resta solo l'icona.
  await expect(title('Biglietto bus')).toHaveCount(1);
  await expect(title(t('categories.transport'))).toHaveCount(0);
  // Senza nessuna delle due: "Spesa senza titolo".
  await expect(title(t('expense-detail.untitled')).first()).toBeVisible();
});
