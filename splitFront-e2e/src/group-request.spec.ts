import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { API_URL } from './support/env';
import { t } from './support/i18n';
import { toast, topModal, visible } from './support/ionic';
import { fakeSubscription, readPushes, subscribePush, waitForPushes } from './support/push';
import { apiLogin, createGroup, createInvite, joinGroup, loginAs, USERS, type Session } from './support/session';

// Richieste di entrare in un gruppo (2026-11-29, doc/InvitiGruppo.md): un
// membro invita una persona trovata con la ricerca, che entra solo se accetta.
// Il link d'invito resta (invite.spec.ts).

function auth(session: Session) {
  return { headers: { Authorization: `Bearer ${session.accessToken}` } };
}

test('richieste via API: invito, rifiuto, annullo, accetto, blocco, link', async ({ request }) => {
  const paperina = await apiLogin(request, USERS.paperina);
  const pico = await apiLogin(request, USERS.pico);
  const bumbum = await apiLogin(request, USERS.bumbum);
  const lupetto = await apiLogin(request, USERS.lupetto);
  const group = await createGroup(request, paperina, 'Faro');
  const requests = `${API_URL}/group/${group.publicId}/requests`;
  const invite = (by: Session, userPublicId: string) =>
    request.post(requests, { ...auth(by), data: { userPublicId } });
  const mine = async (session: Session) => (await request.get(`${API_URL}/group-request`, auth(session))).json();
  const one = async (session: Session) =>
    (await request.get(`${API_URL}/group-request/${group.publicId}`, auth(session))).json();
  const pending = async () => (await request.get(requests, auth(paperina))).json();
  const notifications = async (session: Session) =>
    (await (await request.get(`${API_URL}/notification`, auth(session))).json()) as {
      type: string;
      actor: { nickName: string };
      group: { name: string } | null;
    }[];

  // Solo un membro invita.
  expect((await invite(pico, lupetto.user.publicId)).status()).toBe(403);

  // L'invito arriva a Pico anche come push, che apre la pagina dell'invito.
  const pushesBefore = readPushes(pico).length;
  expect((await subscribePush(request, pico, fakeSubscription(), 'it')).status()).toBe(204);
  const first = await invite(paperina, pico.user.publicId);
  expect(first.status()).toBe(201);
  expect(await first.json()).toMatchObject({
    created: true,
    user: { publicId: pico.user.publicId, nickName: 'Pico.Paperis' },
    invitedBy: { nickName: 'Paperina' },
  });
  const [push] = (await waitForPushes(pico, pushesBefore + 1)).slice(pushesBefore);
  expect(push.payload.notification.body).toBe('Paperina ti ha invitato nel gruppo “Faro”');
  expect(push.payload.notification.data.url).toBe(`/tabs/groups/requests/${group.publicId}`);

  // Di nuovo: nessuna seconda richiesta, nessuna seconda notifica.
  expect(await (await invite(paperina, pico.user.publicId)).json()).toMatchObject({ created: false });
  expect((await notifications(pico)).filter((n) => n.type === 'GROUP_REQUEST')).toEqual([
    expect.objectContaining({ actor: expect.objectContaining({ nickName: 'Paperina' }), group: expect.objectContaining({ name: 'Faro' }) }),
  ]);

  // Chi e' gia' dentro, chi non esiste, un id malformato.
  const self = await invite(paperina, paperina.user.publicId);
  expect(self.status()).toBe(409);
  expect((await self.json()).code).toBe('GROUP_REQUEST_ALREADY_MEMBER');
  const unknown = await invite(paperina, randomUUID());
  expect(unknown.status()).toBe(400);
  expect((await unknown.json()).code).toBe('GROUP_REQUEST_USER_NOT_FOUND');
  expect((await invite(paperina, 'non-un-uuid')).status()).toBe(400);

  // Finche' non accetta, Pico non e' un membro: non apre il gruppo, non vede
  // gli inviti degli altri e non e' fra i contatti di Paperina.
  expect((await request.get(`${API_URL}/group/${group.publicId}`, auth(pico))).status()).toBe(403);
  expect((await request.get(requests, auth(pico))).status()).toBe(403);
  const contacts = (await (await request.get(`${API_URL}/user/contacts`, auth(paperina))).json()) as {
    nickName: string;
  }[];
  expect(contacts.map((c) => c.nickName)).not.toContain('Pico.Paperis');

  // I membri vedono l'invito; Pico vede il gruppo, ma solo nome e quanti sono.
  expect(await pending()).toEqual([
    {
      createdDate: expect.any(String),
      user: { publicId: pico.user.publicId, nickName: 'Pico.Paperis' },
      invitedBy: { publicId: paperina.user.publicId, nickName: 'Paperina' },
    },
  ]);
  const received = {
    group: { publicId: group.publicId, name: 'Faro' },
    memberCount: 1,
    invitedBy: { publicId: paperina.user.publicId, nickName: 'Paperina' },
    createdDate: expect.any(String),
  };
  expect(await mine(pico)).toEqual([received]);
  expect(await one(pico)).toEqual({ request: received, alreadyMember: false });

  // Rifiuto silenzioso: la richiesta sparisce, Paperina non riceve niente.
  const decline = await request.post(`${API_URL}/group-request/${group.publicId}/decline`, auth(pico));
  expect(decline.status()).toBe(204);
  expect(await mine(pico)).toEqual([]);
  expect(await pending()).toEqual([]);
  expect(await one(pico)).toEqual({ request: null, alreadyMember: false });
  expect(await notifications(paperina)).toEqual([]);
  const lateAccept = await request.post(`${API_URL}/group-request/${group.publicId}/accept`, auth(pico));
  expect(lateAccept.status()).toBe(404);
  expect((await lateAccept.json()).code).toBe('GROUP_REQUEST_NOT_FOUND');

  // Si puo' invitare di nuovo, e un membro puo' annullare l'invito.
  expect((await (await invite(paperina, pico.user.publicId)).json()).created).toBe(true);
  const cancel = await request.delete(`${requests}/${pico.user.publicId}`, auth(paperina));
  expect(cancel.status()).toBe(204);
  expect(await mine(pico)).toEqual([]);

  // Accettato: Pico entra, e Paperina lo sa come per il link.
  await invite(paperina, pico.user.publicId);
  const accept = await request.post(`${API_URL}/group-request/${group.publicId}/accept`, auth(pico));
  expect(await accept.json()).toEqual({ groupPublicId: group.publicId, joined: true });
  const members = (await (await request.get(`${API_URL}/group/${group.publicId}`, auth(pico))).json()) as {
    members: { nickName: string }[];
  };
  expect(members.members.map((m) => m.nickName).sort()).toEqual(['Paperina', 'Pico.Paperis']);
  expect(await notifications(paperina)).toEqual([
    expect.objectContaining({ type: 'GROUP_JOINED', actor: expect.objectContaining({ nickName: 'Pico.Paperis' }) }),
  ]);
  expect(await one(pico)).toEqual({ request: null, alreadyMember: true });
  expect(await pending()).toEqual([]);
  expect((await invite(paperina, pico.user.publicId)).status()).toBe(409);

  // Chi ha bloccato chi invita non si puo' invitare: stesso errore di chi non esiste.
  const block = (by: Session, target: Session) =>
    request.post(`${API_URL}/user/blocks`, { ...auth(by), data: { publicId: target.user.publicId } });
  expect((await block(bumbum, paperina)).status()).toBe(204);
  const blocked = await invite(paperina, bumbum.user.publicId);
  expect(blocked.status()).toBe(400);
  expect((await blocked.json()).code).toBe('GROUP_REQUEST_USER_NOT_FOUND');

  // Bloccare fa sparire l'invito in sospeso fra i due.
  await invite(paperina, lupetto.user.publicId);
  expect(await mine(lupetto)).toHaveLength(1);
  expect((await block(lupetto, paperina)).status()).toBe(204);
  expect(await mine(lupetto)).toEqual([]);
  const unblock = await request.delete(`${API_URL}/user/blocks/${paperina.user.publicId}`, auth(lupetto));
  expect(unblock.status()).toBe(204);

  // Chi entra col link non resta con un invito in sospeso.
  await invite(pico, bumbum.user.publicId);
  expect(await mine(bumbum)).toHaveLength(1);
  await joinGroup(request, bumbum, await createInvite(request, pico, group.publicId));
  expect(await mine(bumbum)).toEqual([]);
  expect(await pending()).toEqual([]);
});

test('Aggiungi membri: ricerca, invito in attesa, annullo', async ({ page }) => {
  const paperina = await loginAs(page, USERS.paperina);
  const group = await createGroup(page.request, paperina, 'Molo');
  await page.goto(`/tabs/groups/${group.publicId}?segment=members`);

  // La riga sta fra i membri e le impostazioni del gruppo.
  await visible(page.getByRole('button', { name: t('groups.add-members') })).click();
  const modal = topModal(page);
  await expect(modal.locator('ion-title')).toHaveText(t('groups.add-member-title'));
  // Solo persone: niente segmento Gruppo.
  await expect(modal.locator('ion-segment')).toHaveCount(0);

  // Lupetto non e' fra i contatti: ricerca esatta.
  await modal.getByPlaceholder(t('select-participant.search-placeholder')).fill('Lupetto');
  await modal.getByRole('button', { name: t('select-participant.search'), exact: true }).click();
  await modal.getByRole('button', { name: 'Lupetto', exact: true }).click();
  await expect(toast(page, t('groups.request-sent', { name: 'Lupetto' }))).toBeVisible();

  // Resta fra i membri come invito in attesa, finche' non risponde.
  const row = visible(page.locator('ion-item.pending-request').filter({ hasText: 'Lupetto' }));
  await expect(row).toContainText(t('groups.pending', { name: 'Paperina' }));

  // Annullo, dopo una conferma.
  await row.getByRole('button', { name: t('groups.cancel-request', { name: 'Lupetto' }) }).click();
  await page.locator('ion-alert').getByRole('button', { name: t('groups.cancel-request-ok') }).click();
  await expect(toast(page, t('groups.request-cancelled'))).toBeVisible();
  await expect(row).toHaveCount(0);
  const lupetto = await apiLogin(page.request, USERS.lupetto);
  expect(await (await page.request.get(`${API_URL}/group-request`, auth(lupetto))).json()).toEqual([]);
});

test('dalla notifica alla pagina dell\'invito: Accetta apre il gruppo', async ({ page }) => {
  const paperina = await apiLogin(page.request, USERS.paperina);
  const lupetto = await loginAs(page, USERS.lupetto);
  const group = await createGroup(page.request, paperina, 'Darsena');
  const sent = await page.request.post(`${API_URL}/group/${group.publicId}/requests`, {
    ...auth(paperina),
    data: { userPublicId: lupetto.user.publicId },
  });
  expect(sent.ok()).toBeTruthy();

  await page.goto('/notifications');
  const text = t('notifications.type.GROUP_REQUEST', { actor: 'Paperina', group: 'Darsena' });
  const notification = visible(page.locator('ion-item').filter({ hasText: text }));
  await notification.click();
  await expect(page).toHaveURL(new RegExp(`/tabs/groups/requests/${group.publicId}$`));
  // La pagina Notifiche e' ancora nel DOM durante la transizione: exact e visible.
  await expect(visible(page.getByRole('heading', { name: 'Darsena', exact: true }))).toBeVisible();
  await expect(visible(page.getByText(t('group-requests.invited-by', { name: 'Paperina' })))).toBeVisible();
  await expect(visible(page.getByText(t('join.members-one')))).toBeVisible();

  await page.getByRole('button', { name: t('group-requests.accept') }).click();
  await expect(toast(page, t('group-requests.accepted', { group: 'Darsena' }))).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/tabs/groups/${group.publicId}$`));
  await expect(visible(page.locator('ion-title').filter({ hasText: 'Darsena' }))).toBeVisible();

  // La stessa notifica, toccata dopo: si e' gia' dentro.
  await page.goto('/notifications');
  await visible(page.locator('ion-item').filter({ hasText: text })).click();
  await expect(visible(page.getByText(t('join.already-member')))).toBeVisible();
  await page.getByRole('button', { name: t('join.open-group') }).click();
  await expect(page).toHaveURL(new RegExp(`/tabs/groups/${group.publicId}$`));
});

test('tab Gruppi, segmento Richieste: Rifiuta torna alla lista vuota', async ({ page }) => {
  const bumbum = await apiLogin(page.request, USERS.bumbum);
  const pico = await loginAs(page, USERS.pico);
  const group = await createGroup(page.request, bumbum, 'Chiusa');
  const sent = await page.request.post(`${API_URL}/group/${group.publicId}/requests`, {
    ...auth(bumbum),
    data: { userPublicId: pico.user.publicId },
  });
  expect(sent.ok()).toBeTruthy();

  // Si apre su "I miei gruppi"; "Richieste" porta il numero.
  await page.goto('/tabs/groups');
  const requestsSegment = visible(page.locator('ion-segment-button[value="requests"]'));
  await expect(requestsSegment).toContainText(t('groups.segment-requests'));
  await expect(requestsSegment.locator('ion-badge')).toHaveText('1');

  await requestsSegment.click();
  const row = visible(page.locator('ion-item').filter({ hasText: 'Chiusa' }));
  await expect(row).toContainText(
    t('group-requests.row', { name: 'BumBum', members: t('join.members-one') }),
  );
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/tabs/groups/requests/${group.publicId}$`));

  await page.getByRole('button', { name: t('group-requests.decline') }).click();
  await expect(toast(page, t('group-requests.declined'))).toBeVisible();
  await expect(page).toHaveURL(/\/tabs\/groups\?segment=requests$/);
  await expect(visible(page.getByText(t('group-requests.empty-title')))).toBeVisible();
  await expect(requestsSegment.locator('ion-badge')).toHaveCount(0);

  // Chi ha invitato non lo sa: nessuna notifica su quel gruppo.
  const notifications = await page.request.get(`${API_URL}/notification`, auth(bumbum));
  expect(
    ((await notifications.json()) as { group: { name: string } | null }[]).filter(
      (n) => n.group?.name === 'Chiusa',
    ),
  ).toEqual([]);
});
