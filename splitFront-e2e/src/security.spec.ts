import { expect, test, type APIRequestContext } from '@playwright/test';
import { API_URL } from './support/env';
import { t } from './support/i18n';
import { topModal, visible } from './support/ionic';
import {
  apiLogin,
  createExpense,
  createGroup,
  createInvite,
  loginAs,
  presetCategoryId,
  USERS,
  type Session,
} from './support/session';

// Le correzioni di sicurezza del 2026-12-17, viste dall'API vera (e dove serve
// dall'app). Utenti: Atomino, Ludwig, Pinocchio, Bambi.

function auth(session: Session) {
  return { headers: { Authorization: `Bearer ${session.accessToken}` } };
}

async function codeOf(response: { json(): Promise<unknown> }): Promise<unknown> {
  return ((await response.json()) as { code?: unknown }).code;
}

test('header di sicurezza e solo le rotte di login che usa l\'app', async ({ request }) => {
  const root = await request.get(`${API_URL}`);
  const headers = root.headers();
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['content-security-policy']).toContain("default-src 'none'");
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['cache-control']).toBe('no-store');
  expect(headers['x-powered-by']).toBeUndefined();

  // Rotte di Better Auth che l'app non usa: 404 (list-sessions dava i token).
  expect((await request.get(`${API_URL}/auth/list-sessions`)).status()).toBe(404);
  expect((await request.get(`${API_URL}/auth/get-session`)).status()).toBe(404);
  const verify = await request.post(`${API_URL}/auth/email-otp/verify-email`, {
    data: { email: USERS.atomino, otp: '000000' },
  });
  expect(verify.status()).toBe(404);

  // Solo codici di accesso, non di verifica email o password dimenticata.
  const otherType = await request.post(`${API_URL}/auth/email-otp/send-verification-otp`, {
    data: { email: USERS.atomino, type: 'email-verification' },
  });
  expect(otherType.status()).toBe(400);
  expect(await codeOf(otherType)).toBe('INVALID_OTP_TYPE');

  // Un body enorme si ferma prima di Better Auth.
  const huge = await request.post(`${API_URL}/auth/sign-in/email-otp`, {
    data: { email: USERS.atomino, otp: '000000', padding: 'x'.repeat(20 * 1024) },
  });
  expect(huge.status()).toBe(413);

  // Il login normale funziona ancora, e un login non ha piu' l'immagine.
  const atomino = await apiLogin(request, USERS.atomino);
  expect(atomino.user.publicId).toBeTruthy();
});

test('input non validi: 400 invece di 500, e niente id interni nelle spese', async ({ request }) => {
  const atomino = await apiLogin(request, USERS.atomino);

  const nul = await request.post(`${API_URL}/expense`, {
    ...auth(atomino),
    data: { amount: 5, description: 'pizza\u0000' },
  });
  expect(nul.status()).toBe(400);
  expect(await codeOf(nul)).toBe('INVALID_CHARACTERS');

  const bidi = await request.post(`${API_URL}/group`, { ...auth(atomino), data: { name: 'Banca‮gro.live' } });
  expect(bidi.status()).toBe(400);
  const blank = await request.post(`${API_URL}/group`, { ...auth(atomino), data: { name: '   ' } });
  expect(blank.status()).toBe(400);

  const icon = await request.post(`${API_URL}/category`, {
    ...auth(atomino),
    data: { name: 'Sport', icon: 'https://example.invalid/x.svg' },
  });
  expect(icon.status()).toBe(400);

  const created = await request.post(`${API_URL}/expense`, {
    ...auth(atomino),
    data: { amount: 5, description: 'Caffe\'' },
  });
  expect(created.status()).toBe(201);
  const expense = (await created.json()) as Record<string, unknown> & {
    publicId: string;
    expenseContributions: Record<string, unknown>[];
  };
  for (const field of ['id', 'createdById', 'paidById', 'groupId', 'categoryId']) {
    expect(expense).not.toHaveProperty(field);
  }
  expect(Object.keys(expense.expenseContributions[0]).sort()).toEqual(['share', 'user']);

  // null dove non vuol dire niente: 400, non 500 o una descrizione cancellata.
  for (const data of [{ description: null }, { amount: null }, { participantPublicIds: null }]) {
    const patch = await request.patch(`${API_URL}/expense/${expense.publicId}`, { ...auth(atomino), data });
    expect(patch.status(), JSON.stringify(data)).toBe(400);
  }
});

test('le spese della divisione intelligente passano solo se sono il piano del server', async ({ page, request }) => {
  const ludwig = await apiLogin(request, USERS.ludwig);
  const pinocchio = await apiLogin(request, USERS.pinocchio);
  const atomino = await loginAs(page, USERS.atomino);
  const ids = { a: atomino.user.publicId, l: ludwig.user.publicId, p: pinocchio.user.publicId };
  const group = await createGroup(request, atomino, 'Officina', [ludwig, pinocchio]);
  const smartSplit = await presetCategoryId(request, atomino, 'smart-split');

  // Debiti a catena: Ludwig deve 10 ad Atomino, Pinocchio deve 10 a Ludwig.
  await createExpense(request, atomino, {
    amount: 10,
    description: 'Viti',
    groupPublicId: group.publicId,
    groupMemberPublicIds: [ids.a, ids.l],
    shares: [
      { userPublicId: ids.a, share: 0 },
      { userPublicId: ids.l, share: 10 },
    ],
  });
  await createExpense(request, ludwig, {
    amount: 10,
    description: 'Bulloni',
    groupPublicId: group.publicId,
    groupMemberPublicIds: [ids.l, ids.p],
    shares: [
      { userPublicId: ids.l, share: 0 },
      { userPublicId: ids.p, share: 10 },
    ],
  });

  // Una spesa di compensazione (non notifica nessuno): `owes` = quanti euro
  // deve ognuno a `payer`.
  const balancing = (payer: string, owes: Record<string, number>) => ({
    amount: Object.values(owes).reduce((sum, euros) => sum + euros, 0),
    groupPublicId: group.publicId,
    categoryPublicId: smartSplit,
    paidByPublicId: payer,
    shares: Object.values(ids).map((id) => ({ userPublicId: id, share: owes[id] ?? 0 })),
  });

  const single = await request.post(`${API_URL}/expense`, {
    ...auth(atomino),
    data: balancing(ids.a, { [ids.p]: 10 }),
  });
  expect(single.status()).toBe(400);
  expect(await codeOf(single)).toBe('SMART_SPLIT_BATCH_ONLY');

  const invented = await request.post(`${API_URL}/expense/batch`, {
    ...auth(atomino),
    data: { expenses: [balancing(ids.a, { [ids.p]: 10 })] },
  });
  expect(invented.status()).toBe(400);
  expect(await codeOf(invented)).toBe('SMART_SPLIT_STALE');

  const mixed = await request.post(`${API_URL}/expense/batch`, {
    ...auth(atomino),
    data: { expenses: [balancing(ids.a, { [ids.p]: 10 }), { amount: 3, description: 'Olio' }] },
  });
  expect(mixed.status()).toBe(400);
  expect(await codeOf(mixed)).toBe('SMART_SPLIT_INVALID');

  // Atomino apre l'anteprima nell'app; intanto Ludwig applica lo stesso
  // piano (Pinocchio deve 10 ad Atomino), che il server accetta.
  await page.goto(`/tabs/groups/${group.publicId}`);
  await visible(page.locator('ion-segment-button[value="balances"]')).click();
  await visible(page.getByRole('button', { name: t('smart-split.button') })).click();
  await expect(topModal(page).getByRole('button', { name: t('smart-split.apply') })).toBeEnabled();

  const plan = [balancing(ids.a, { [ids.p]: 10 }), balancing(ids.l, { [ids.a]: 10 }), balancing(ids.p, { [ids.l]: 10 })];
  const applied = await request.post(`${API_URL}/expense/batch`, { ...auth(ludwig), data: { expenses: plan } });
  expect(applied.status()).toBe(201);
  const [first] = (await applied.json()) as { publicId: string }[];

  // L'anteprima di Atomino ora e' vecchia: il server la rifiuta e l'app lo dice.
  await topModal(page).getByRole('button', { name: t('smart-split.apply') }).click();
  await expect(topModal(page).getByText(t('smart-split.stale-error'))).toBeVisible();

  // Lo stesso piano una seconda volta: non c'e' piu' niente da semplificare.
  const again = await request.post(`${API_URL}/expense/batch`, { ...auth(ludwig), data: { expenses: plan } });
  expect(again.status()).toBe(400);
  expect(await codeOf(again)).toBe('SMART_SPLIT_STALE');

  // Non si modificano (cambierebbero i netti), si possono solo eliminare.
  const patch = await request.patch(`${API_URL}/expense/${first.publicId}`, {
    ...auth(ludwig),
    data: { amount: 99, shares: null },
  });
  expect(patch.status()).toBe(400);
  expect(await codeOf(patch)).toBe('SMART_SPLIT_NOT_EDITABLE');
  const toSmartSplit = await createExpense(request, ludwig, { amount: 4, description: 'Grasso' });
  const recategorized = await request.patch(`${API_URL}/expense/${toSmartSplit.publicId}`, {
    ...auth(ludwig),
    data: { categoryPublicId: smartSplit },
  });
  expect(recategorized.status()).toBe(400);
  expect(await codeOf(recategorized)).toBe('SMART_SPLIT_BATCH_ONLY');
});

async function preview(request: APIRequestContext, session: Session, token: string) {
  return request.post(`${API_URL}/invite/preview`, { ...auth(session), data: { token } });
}

async function join(request: APIRequestContext, session: Session, token: string) {
  return request.post(`${API_URL}/invite/join`, { ...auth(session), data: { token } });
}

test('chi viene tolto da un gruppo non rientra col link, solo se lo reinvitano', async ({ page, request }) => {
  const bambi = await apiLogin(request, USERS.bambi);
  const atomino = await loginAs(page, USERS.atomino);
  const group = await createGroup(request, bambi, 'Bosco', [atomino]);
  const token = await createInvite(request, bambi, group.publicId);

  const removed = await request.delete(
    `${API_URL}/group/${group.publicId}/members/${atomino.user.publicId}`,
    auth(bambi),
  );
  expect(removed.ok()).toBeTruthy();

  // Il link e' ancora valido per gli altri, non per lui.
  const refusedPreview = await preview(request, atomino, token);
  expect(refusedPreview.status()).toBe(403);
  expect(await codeOf(refusedPreview)).toBe('INVITE_REMOVED');
  const refusedJoin = await join(request, atomino, token);
  expect(refusedJoin.status()).toBe(403);
  expect(await codeOf(refusedJoin)).toBe('INVITE_REMOVED');
  expect((await request.post(`${API_URL}/invite/preview`, { data: { token } })).ok()).toBeTruthy();

  await page.goto(`/join#${token}`);
  await expect(visible(page.getByText(t('join.error-removed')))).toBeVisible();

  // Reinvitato e accettato: rientra, e da qui in poi anche col link.
  const invited = await request.post(`${API_URL}/group/${group.publicId}/requests`, {
    ...auth(bambi),
    data: { userPublicId: atomino.user.publicId },
  });
  expect(invited.ok()).toBeTruthy();
  const accepted = await request.post(`${API_URL}/group-request/${group.publicId}/accept`, auth(atomino));
  expect(((await accepted.json()) as { joined: boolean }).joined).toBe(true);

  // Chi esce da solo puo' rientrare col link.
  const left = await request.delete(
    `${API_URL}/group/${group.publicId}/members/${atomino.user.publicId}`,
    auth(atomino),
  );
  expect(left.ok()).toBeTruthy();
  expect((await preview(request, atomino, token)).ok()).toBeTruthy();
  const rejoined = await join(request, atomino, token);
  expect(((await rejoined.json()) as { joined: boolean }).joined).toBe(true);
});

test('un rimborso eliminato lo sa anche l\'altra persona', async ({ page, request }) => {
  const bambi = await apiLogin(request, USERS.bambi);
  const ludwig = await loginAs(page, USERS.ludwig);

  const created = await request.post(`${API_URL}/settlement`, {
    ...auth(ludwig),
    data: { fromPublicId: ludwig.user.publicId, toPublicId: bambi.user.publicId, amount: 5 },
  });
  expect(created.ok()).toBeTruthy();
  const settlement = (await created.json()) as { publicId: string };

  const deleted = await request.delete(`${API_URL}/settlement/${settlement.publicId}`, auth(bambi));
  expect(deleted.status()).toBe(204);

  const response = await request.get(`${API_URL}/notification`, auth(ludwig));
  const [latest] = (await response.json()) as { type: string; params: Record<string, unknown> | null }[];
  expect(latest.type).toBe('SETTLEMENT_DELETED');
  expect(latest.params).toEqual({ amount: '5', currency: 'EUR', toRecipient: false });

  await page.goto('/notifications');
  await expect(
    visible(page.getByText(t('notifications.type.SETTLEMENT_DELETED_FROM_ME', { actor: 'Bambi', amount: '€5.00' }))),
  ).toBeVisible();
});

// Token del dispositivo (2026-12-19): i limiti di login per email si contano a
// parte per chi rientra da un dispositivo gia' usato. Lo stack e2e ha i limiti
// spenti, quindi qui si prova solo come si ottiene; i limiti sono provati a mano.
test('il token del dispositivo: serve una sessione, resta lo stesso dispositivo, vale per una sola email', async ({
  request,
}) => {
  const atomino = await apiLogin(request, USERS.atomino);
  const ludwig = await apiLogin(request, USERS.ludwig);

  expect((await request.post(`${API_URL}/user/me/device`)).status()).toBe(401);

  const device = async (session: Session, current?: string) => {
    const response = await request.post(`${API_URL}/user/me/device`, {
      headers: { ...auth(session).headers, ...(current ? { 'X-Split-Device': current } : {}) },
    });
    expect(response.status()).toBe(200);
    const { deviceToken } = (await response.json()) as { deviceToken: string };
    expect(deviceToken).toMatch(/^v1\.[A-Za-z0-9_-]{22}\.\d+\.[A-Za-z0-9_-]{43}$/);
    return deviceToken;
  };
  const idOf = (token: string) => token.split('.')[1];

  const first = await device(atomino);
  // Rinnovato col token attuale: stesso dispositivo.
  expect(idOf(await device(atomino, first))).toBe(idOf(first));
  // Senza, o con quello di un altro utente: un dispositivo nuovo.
  expect(idOf(await device(atomino))).not.toBe(idOf(first));
  expect(idOf(await device(ludwig, first))).not.toBe(idOf(first));
  // Un token qualsiasi non rompe niente.
  expect(idOf(await device(atomino, 'v1.inventato.1.firma'))).not.toBe(idOf(first));

  // Le chiamate di login lo accettano nell'header.
  const code = await request.post(`${API_URL}/auth/email-otp/send-verification-otp`, {
    headers: { 'X-Split-Device': first },
    data: { email: USERS.pinocchio, type: 'sign-in' },
  });
  expect(code.status()).toBe(200);
});

