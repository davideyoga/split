import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API_URL } from './support/env';
import { t } from './support/i18n';
import { fillInput, toast, topModal, visible } from './support/ionic';
import {
  apiLogin,
  createExpense,
  createGroup,
  createInvite,
  joinGroup,
  loginAs,
  USERS,
  type Session,
} from './support/session';

interface ApiExpense {
  publicId: string;
  description: string;
  expenseContributions: { share: string; user: { nickName: string } }[];
}

function auth(session: Session) {
  return { headers: { Authorization: `Bearer ${session.accessToken}` } };
}

const ids = (...sessions: Session[]) => sessions.map((s) => s.user.publicId);

// { Brontolo: 15, Cucciolo: 15 }
function sharesOf(expense: ApiExpense): Record<string, number> {
  return Object.fromEntries(expense.expenseContributions.map((c) => [c.user.nickName, Number(c.share)]));
}

async function shares(request: APIRequestContext, session: Session, publicId: string) {
  const response = await request.get(`${API_URL}/expense/${publicId}`, auth(session));
  expect(response.ok()).toBeTruthy();
  return sharesOf(await response.json());
}

async function patch(
  request: APIRequestContext,
  session: Session,
  publicId: string,
  data: Record<string, unknown>,
) {
  const response = await request.patch(`${API_URL}/expense/${publicId}`, { ...auth(session), data });
  expect(response.ok(), `modifica ${JSON.stringify(data)}: ${await response.text()}`).toBeTruthy();
  return sharesOf(await response.json());
}

// Le notifiche su una spesa ancora visibile, per tipo.
async function notified(request: APIRequestContext, session: Session, publicId: string): Promise<string[]> {
  const response = await request.get(`${API_URL}/notification`, auth(session));
  expect(response.ok()).toBeTruthy();
  return ((await response.json()) as { type: string; expense: { publicId: string } | null }[])
    .filter((n) => n.expense?.publicId === publicId)
    .map((n) => n.type);
}

function memberBox(page: Page, name: string) {
  return topModal(page).getByRole('checkbox', { name });
}

// Chi divide una spesa di gruppo (2026-12-15): il gruppo dice dove sta la
// spesa, le persone si scelgono, e una modifica non ne aggiunge da sola.
test('API: spesa di gruppo fra alcuni membri, e chi entra dopo non si aggiunge da solo', async ({ request }) => {
  const brontolo = await apiLogin(request, USERS.brontolo);
  const cucciolo = await apiLogin(request, USERS.cucciolo);
  const mammolo = await apiLogin(request, USERS.mammolo);
  const group = await createGroup(request, brontolo, 'Miniera', [cucciolo]);

  // Il caso della domanda: 30 euro in due, poi nel gruppo entra un terzo.
  const hotel = await createExpense(request, brontolo, {
    amount: 30,
    description: 'Albergo',
    groupPublicId: group.publicId,
  });
  await joinGroup(request, mammolo, await createInvite(request, brontolo, group.publicId));
  expect(await patch(request, cucciolo, hotel.publicId, { description: 'Albergo in centro' })).toEqual({
    Brontolo: 15,
    Cucciolo: 15,
  });
  // Anche con l'importo cambiato, o rimandando la divisione equa come fa la form.
  expect(await patch(request, cucciolo, hotel.publicId, { amount: 40, shares: null })).toEqual({
    Brontolo: 20,
    Cucciolo: 20,
  });
  expect(await notified(request, mammolo, hotel.publicId)).toEqual([]);

  // Entra solo se qualcuno lo sceglie, e gli arriva la notifica.
  expect(
    await patch(request, cucciolo, hotel.publicId, {
      amount: 30,
      groupMemberPublicIds: ids(brontolo, cucciolo, mammolo),
    }),
  ).toEqual({ Brontolo: 10, Cucciolo: 10, Mammolo: 10 });
  expect(await notified(request, mammolo, hotel.publicId)).toEqual(['EXPENSE_ADDED']);

  // Una spesa nuova senza scelte prende tutti; con la scelta, solo quelli.
  const all = await createExpense(request, brontolo, { amount: 30, groupPublicId: group.publicId });
  expect(await shares(request, brontolo, all.publicId)).toEqual({ Brontolo: 10, Cucciolo: 10, Mammolo: 10 });
  const dinner = await createExpense(request, brontolo, {
    amount: 30,
    description: 'Cena in due',
    groupPublicId: group.publicId,
    groupMemberPublicIds: ids(brontolo, cucciolo),
  });

  // Chi e' escluso la vede nel gruppo, ma non fra le sue, non la modifica e
  // non riceve niente.
  expect(await shares(request, mammolo, dinner.publicId)).toEqual({ Brontolo: 15, Cucciolo: 15 });
  const list = async (path: string) =>
    ((await (await request.get(`${API_URL}/${path}`, auth(mammolo))).json()) as ApiExpense[]).map((e) => e.publicId);
  expect(await list(`expense/group/${group.publicId}`)).toContain(dinner.publicId);
  expect(await list('expense')).not.toContain(dinner.publicId);
  expect(await notified(request, mammolo, dinner.publicId)).toEqual([]);
  const forbidden = await request.patch(`${API_URL}/expense/${dinner.publicId}`, {
    ...auth(mammolo),
    data: { amount: 1 },
  });
  expect(forbidden.status()).toBe(403);

  // Non si sceglie chi non e' nel gruppo, e chi paga deve dividere la spesa.
  const post = (data: Record<string, unknown>) =>
    request.post(`${API_URL}/expense`, { ...auth(brontolo), data: { amount: 10, ...data } });
  const outsider = await apiLogin(request, 'estraneo@disney.test');
  expect(
    (await post({ groupPublicId: group.publicId, groupMemberPublicIds: ids(brontolo, outsider) })).status(),
  ).toBe(400);
  expect((await post({ groupMemberPublicIds: ids(cucciolo) })).status()).toBe(400);
  expect(
    (
      await post({
        groupPublicId: group.publicId,
        groupMemberPublicIds: ids(brontolo),
        paidByPublicId: mammolo.user.publicId,
      })
    ).status(),
  ).toBe(400);
});

test('API: correggere un titolo non sposta nemmeno un centesimo, neanche se qualcuno e\' uscito', async ({
  request,
}) => {
  const brontolo = await apiLogin(request, USERS.brontolo);
  const cucciolo = await apiLogin(request, USERS.cucciolo);
  const mammolo = await apiLogin(request, USERS.mammolo);
  const group = await createGroup(request, brontolo, 'Cava', [cucciolo, mammolo]);
  const lamps = await createExpense(request, brontolo, {
    amount: 20,
    description: 'Lanterne',
    groupPublicId: group.publicId,
  });
  const before = await shares(request, brontolo, lamps.publicId);
  expect(Object.values(before).sort()).toEqual([6.66, 6.67, 6.67]);

  // Mammolo esce dal gruppo: la sua quota resta, e puo' ancora modificarla
  // senza uscirne. Quello che manda la form quando non conosce i membri.
  const left = await request.delete(
    `${API_URL}/group/${group.publicId}/members/${mammolo.user.publicId}`,
    auth(mammolo),
  );
  expect(left.ok()).toBeTruthy();
  expect(
    await patch(request, mammolo, lamps.publicId, {
      description: 'Lanterne nuove',
      amount: 20,
      groupPublicId: group.publicId,
      participantPublicIds: ids(mammolo, cucciolo),
      groupMemberPublicIds: [],
      shares: null,
    }),
  ).toEqual(before);
  // E quello che manda a chi e' ancora nel gruppo.
  expect(
    await patch(request, brontolo, lamps.publicId, {
      description: 'Lanterne a olio',
      participantPublicIds: ids(mammolo),
      groupMemberPublicIds: ids(brontolo, cucciolo),
      shares: null,
    }),
  ).toEqual(before);

  // Chi e' uscito dal gruppo non ci mette dentro un membro che l'ha bloccato.
  const solo = await createExpense(request, brontolo, {
    amount: 10,
    groupPublicId: group.publicId,
    groupMemberPublicIds: ids(brontolo),
    participantPublicIds: ids(mammolo),
  });
  const blocked = await request.post(`${API_URL}/user/blocks`, {
    ...auth(cucciolo),
    data: { publicId: mammolo.user.publicId },
  });
  expect(blocked.status()).toBe(204);
  const refused = await request.patch(`${API_URL}/expense/${solo.publicId}`, {
    ...auth(mammolo),
    data: { groupMemberPublicIds: ids(brontolo, cucciolo) },
  });
  expect(refused.status()).toBe(400);
  const unblocked = await request.delete(`${API_URL}/user/blocks/${mammolo.user.publicId}`, auth(cucciolo));
  expect(unblocked.status()).toBe(204);
});

test('form: le spunte sui membri, in una spesa nuova e in modifica', async ({ page }) => {
  const brontolo = await loginAs(page, USERS.brontolo);
  const cucciolo = await apiLogin(page.request, USERS.cucciolo);
  const mammolo = await apiLogin(page.request, USERS.mammolo);
  const group = await createGroup(page.request, brontolo, 'Baita', [cucciolo, mammolo]);

  // Spesa nuova dal gruppo: tutti con la spunta, la mia non si toglie.
  await page.goto(`/tabs/groups/${group.publicId}`);
  await visible(page.getByRole('button', { name: t('groups.add-first-expense') })).click();
  await expect(topModal(page).getByText('Baita · 3')).toBeVisible();
  await expect(memberBox(page, 'Brontolo')).toBeDisabled();
  await expect(memberBox(page, 'Cucciolo')).toBeChecked();
  await expect(memberBox(page, 'Mammolo')).toBeChecked();
  await fillInput(topModal(page).getByRole('textbox', { name: t('expense-form.amount') }), '30');
  await expect(topModal(page).getByText(t('expense-form.split-each', { amount: '€10.00' }))).toBeVisible();

  // Tolta la spunta si divide in due.
  await memberBox(page, 'Mammolo').click();
  await expect(topModal(page).getByText(`Baita · ${t('expense-form.people-of', { count: 2, total: 3 })}`)).toBeVisible();
  await expect(topModal(page).getByText(t('expense-form.split-each', { amount: '€15.00' }))).toBeVisible();
  await fillInput(topModal(page).getByRole('textbox', { name: t('expense-form.description-label') }), 'Legna');
  await topModal(page).getByRole('button', { name: t('expense-form.save') }).click();
  await expect(toast(page, t('expense-form.created'))).toBeVisible();

  // Nel dettaglio ci sono solo i due, e correggere il titolo non aggiunge il terzo.
  await visible(page.locator('app-expense-list ion-item').filter({ hasText: 'Legna' })).click();
  const participants = page.locator('app-expense-detail .participants ion-item');
  await expect(participants).toHaveCount(2);
  await page.getByRole('button', { name: t('expense-detail.edit') }).click();
  await expect(memberBox(page, 'Cucciolo')).toBeChecked();
  await expect(memberBox(page, 'Mammolo')).not.toBeChecked();
  await fillInput(topModal(page).getByRole('textbox', { name: t('expense-form.description-label') }), 'Legna secca');
  await topModal(page).getByRole('button', { name: t('expense-form.save') }).click();
  await expect(toast(page, t('expense-form.updated'))).toBeVisible();
  await expect(topModal(page)).toHaveCount(0);
  await expect(participants).toHaveCount(2);

  // Rimessa la spunta, entra: dallo storico si vede.
  await page.getByRole('button', { name: t('expense-detail.edit') }).click();
  await memberBox(page, 'Mammolo').click();
  await expect(topModal(page).getByText(t('expense-form.split-each', { amount: '€10.00' }))).toBeVisible();
  // Se e' Mammolo ad aver pagato, la sua spunta si blocca.
  await topModal(page).locator('ion-select').click();
  await page.locator('ion-popover').getByText('Mammolo').click();
  await expect(memberBox(page, 'Mammolo')).toBeDisabled();
  await expect(topModal(page).getByText(t('expense-form.always-in-payer'))).toBeVisible();
  await topModal(page).getByRole('button', { name: t('expense-form.save') }).click();
  await expect(participants).toHaveCount(3);
  await expect(visible(page.locator('app-expense-history ion-item')).first()).toContainText(
    t('expense-history.added', { name: 'Mammolo', amount: '€10.00' }),
  );
});
