import { expect, test, type APIRequestContext } from '@playwright/test';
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
  presetCategoryId,
  USERS,
  type Session,
} from './support/session';

interface ApiChange {
  actor: { publicId: string; nickName: string };
  changes: Record<string, unknown>;
}

interface ApiNotification {
  type: string;
  group: { publicId: string; name: string } | null;
  params: { description: string } | null;
}

function auth(session: Session) {
  return { headers: { Authorization: `Bearer ${session.accessToken}` } };
}

async function history(request: APIRequestContext, session: Session, publicId: string): Promise<ApiChange[]> {
  const response = await request.get(`${API_URL}/expense/${publicId}/history`, auth(session));
  expect(response.ok(), `storico visto da ${session.user.nickName}`).toBeTruthy();
  return response.json();
}

async function patch(
  request: APIRequestContext,
  session: Session,
  publicId: string,
  data: Record<string, unknown>,
) {
  const response = await request.patch(`${API_URL}/expense/${publicId}`, { ...auth(session), data });
  expect(response.ok(), `modifica ${JSON.stringify(data)}`).toBeTruthy();
}

// Le notifiche "eliminata" di una spesa, per descrizione (unica in ogni test).
async function deletions(request: APIRequestContext, session: Session, description: string) {
  const response = await request.get(`${API_URL}/notification`, auth(session));
  expect(response.ok()).toBeTruthy();
  return ((await response.json()) as ApiNotification[]).filter(
    (n) => n.type === 'EXPENSE_DELETED' && n.params?.description === description,
  );
}

// Storico (2026-12-15): una riga per modifica, con chi, prima e dopo.
test('storico via API: cosa registra, chi lo vede, cosa non conserva', async ({ request }) => {
  const malachia = await apiLogin(request, USERS.malachia);
  const sgrizzo = await apiLogin(request, USERS.sgrizzo);
  const dinamite = await apiLogin(request, USERS.dinamite);
  const bubbo = await apiLogin(request, USERS.bubbo);
  const food = await presetCategoryId(request, malachia, 'food');
  const people = (...sessions: Session[]) => ({
    participantPublicIds: sessions.map((s) => s.user.publicId),
  });

  const { publicId } = await createExpense(request, malachia, {
    amount: 20,
    description: 'Testo da dimenticare',
    date: '2026-12-01',
    ...people(sgrizzo),
  });
  expect(await history(request, malachia, publicId)).toEqual([]);

  // Salvare senza cambiare niente non lascia righe.
  await patch(request, malachia, publicId, { amount: 20, description: 'Testo da dimenticare', date: '2026-12-01' });
  expect(await history(request, malachia, publicId)).toEqual([]);

  // A modificare e' l'altro: importo, e con lui le quote.
  await patch(request, sgrizzo, publicId, { amount: 30 });
  const malachiaRef = { publicId: malachia.user.publicId, nickName: 'Malachia' };
  const sgrizzoRef = { publicId: sgrizzo.user.publicId, nickName: 'Sgrizzo' };
  const dinamiteRef = { publicId: dinamite.user.publicId, nickName: 'Dinamite' };
  const [amount] = await history(request, malachia, publicId);
  expect(amount.actor).toEqual(sgrizzoRef);
  expect(amount.changes).toEqual({
    amountCents: { from: 2000, to: 3000 },
    shares: [
      { user: malachiaRef, from: 1000, to: 1500 },
      { user: sgrizzoRef, from: 1000, to: 1500 },
    ],
  });

  // Tutto il resto in una volta: una riga sola, e nessuna traccia del testo.
  await patch(request, malachia, publicId, {
    description: 'Corretta',
    date: '2026-12-02',
    categoryPublicId: food,
    paidByPublicId: dinamite.user.publicId,
    ...people(dinamite),
  });
  const rows = await history(request, malachia, publicId);
  expect(rows).toHaveLength(2);
  expect(rows[0].changes).toEqual({
    description: true,
    day: { from: '2026-12-01', to: '2026-12-02' },
    category: { from: null, to: { slug: 'food', name: null } },
    paidBy: { from: malachiaRef, to: dinamiteRef },
    added: [{ user: dinamiteRef, cents: 1500 }],
    removed: [{ user: sgrizzoRef, cents: 1500 }],
  });
  expect(JSON.stringify(rows)).not.toContain('Testo da dimenticare');

  // Lo vede solo chi vede la spesa: ne' chi ne e' uscito, ne' un estraneo.
  for (const outsider of [sgrizzo, bubbo]) {
    const response = await request.get(`${API_URL}/expense/${publicId}/history`, auth(outsider));
    expect(response.status()).toBe(403);
  }

  // Due modifiche insieme: ogni riga parte da dove e' arrivata l'altra.
  await Promise.all([
    patch(request, malachia, publicId, { amount: 40 }),
    patch(request, dinamite, publicId, { amount: 50 }),
  ]);
  const [last, first] = (await history(request, malachia, publicId)).map(
    (row) => row.changes['amountCents'] as { from: number; to: number },
  );
  expect(first.from).toBe(3000);
  expect(last.from).toBe(first.to);
});

test('gruppo: il nome di un gruppo altrui non si vede, e l\'eliminazione avvisa tutti i membri', async ({ request }) => {
  const malachia = await apiLogin(request, USERS.malachia);
  const sgrizzo = await apiLogin(request, USERS.sgrizzo);
  const dinamite = await apiLogin(request, USERS.dinamite);

  const secret = await createGroup(request, malachia, 'Gruppo segreto');
  const trip = await createGroup(request, malachia, 'Gita in barca', [sgrizzo]);
  const { publicId } = await createExpense(request, malachia, {
    amount: 60,
    description: 'Traghetto',
    groupPublicId: secret.publicId,
  });
  await patch(request, malachia, publicId, { groupPublicId: trip.publicId });

  // Dinamite entra dopo: vede la spesa del gruppo, ma non ha una quota.
  await joinGroup(request, dinamite, await createInvite(request, malachia, trip.publicId));
  const group = async (session: Session) =>
    (await history(request, session, publicId))[0].changes['group'];
  expect(await group(malachia)).toEqual({ from: { name: 'Gruppo segreto' }, to: { name: 'Gita in barca' } });
  expect(await group(dinamite)).toEqual({ from: { name: null }, to: { name: 'Gita in barca' } });

  // Anche tolta dal gruppo, il nome resta nascosto a chi non ne fa parte.
  const moved = await createExpense(request, malachia, {
    amount: 10,
    description: 'Parcheggio',
    groupPublicId: secret.publicId,
    participantPublicIds: [sgrizzo.user.publicId],
  });
  await patch(request, malachia, moved.publicId, {
    groupPublicId: null,
    participantPublicIds: [sgrizzo.user.publicId],
  });
  const [row] = await history(request, sgrizzo, moved.publicId);
  expect(row.changes['group']).toEqual({ from: { name: null }, to: null });

  // Eliminata: lo sa chi aveva una quota e anche chi e' solo nel gruppo, non
  // chi l'ha eliminata. Lo storico se ne va con la spesa.
  const deleted = await request.delete(`${API_URL}/expense/${publicId}`, auth(sgrizzo));
  expect(deleted.status()).toBe(204);
  expect(await deletions(request, sgrizzo, 'Traghetto')).toEqual([]);
  expect(await deletions(request, malachia, 'Traghetto')).toEqual([expect.objectContaining({ group: null })]);
  expect(await deletions(request, dinamite, 'Traghetto')).toEqual([
    expect.objectContaining({ group: { publicId: trip.publicId, name: 'Gita in barca' } }),
  ]);
  const gone = await request.get(`${API_URL}/expense/${publicId}/history`, auth(malachia));
  expect(gone.status()).toBe(404);

  // Chi esce dal gruppo perde anche quella notifica, chi aveva una quota no.
  for (const session of [dinamite, malachia]) {
    const left = await request.delete(
      `${API_URL}/group/${trip.publicId}/members/${session.user.publicId}`,
      auth(session),
    );
    expect(left.ok()).toBeTruthy();
  }
  expect(await deletions(request, dinamite, 'Traghetto')).toEqual([]);
  expect(await deletions(request, malachia, 'Traghetto')).toHaveLength(1);
});

test('dettaglio: lo storico compare e si aggiorna dopo una modifica; la notifica apre il gruppo', async ({ page }) => {
  const malachia = await loginAs(page, USERS.malachia);
  const sgrizzo = await apiLogin(page.request, USERS.sgrizzo);
  const { publicId } = await createExpense(page.request, sgrizzo, {
    amount: 20,
    description: 'Noleggio canoa',
    participantPublicIds: [malachia.user.publicId],
  });

  // Senza modifiche: solo chi l'ha inserita.
  await page.goto(`/tabs/activity/expense/${publicId}`);
  await expect(page.getByRole('heading', { name: '€20.00' })).toBeVisible();
  await expect(page.getByText(/^\s*Added by Sgrizzo on /)).toBeVisible();
  await expect(page.locator('app-expense-history ion-item')).toHaveCount(0);

  await patch(page.request, sgrizzo, publicId, { amount: 30 });
  await page.reload();
  const entries = visible(page.locator('app-expense-history ion-item'));
  await expect(entries).toHaveCount(1);
  await expect(entries.first()).toContainText('Sgrizzo');
  await expect(entries.first()).toContainText(t('expense-history.amount', { from: '€20.00', to: '€30.00' }));
  await expect(entries.first()).toContainText(
    t('expense-history.share', { name: 'Malachia', from: '€10.00', to: '€15.00' }),
  );

  // Modifica dall'app: la riga nuova in cima, senza ricaricare la pagina.
  await page.getByRole('button', { name: t('expense-detail.edit') }).click();
  await fillInput(topModal(page).getByRole('textbox', { name: t('expense-form.description-label') }), 'Canoa');
  await topModal(page).getByRole('button', { name: t('expense-form.save') }).click();
  await expect(toast(page, t('expense-form.updated'))).toBeVisible();
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText(`Malachia (${t('expense-detail.you')})`);
  await expect(entries.first()).toContainText(t('expense-history.description'));

  // Spesa di gruppo eliminata in cui non avevo una quota: la notifica dice il
  // gruppo e lo apre.
  const club = await createGroup(page.request, sgrizzo, 'Club nautico');
  const buoy = await createExpense(page.request, sgrizzo, {
    amount: 8,
    description: 'Boa',
    groupPublicId: club.publicId,
  });
  await joinGroup(page.request, malachia, await createInvite(page.request, sgrizzo, club.publicId));
  const deleted = await page.request.delete(`${API_URL}/expense/${buoy.publicId}`, auth(sgrizzo));
  expect(deleted.status()).toBe(204);

  await page.goto('/notifications');
  await visible(
    page.getByText(
      t('notifications.type.EXPENSE_DELETED_IN_GROUP', {
        actor: 'Sgrizzo',
        description: 'Boa',
        amount: '€8.00',
        group: 'Club nautico',
      }),
    ),
  ).click();
  await expect(page).toHaveURL(new RegExp(`/tabs/groups/${club.publicId}$`));
});
