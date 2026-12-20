/**
 * Tipi di notifica (colonna `Notification.type`). Il frontend li traduce
 * come `notifications.type.<TYPE>`: aggiungerne uno vuol dire toccare anche
 * splitFront/src/app/models/notification.model.ts e le due lingue.
 *
 * Niente enum, come in nickname.ts.
 */
export type NotificationType =
  // Qualcuno ti ha messo in una spesa (alla creazione o a una modifica).
  | 'EXPENSE_ADDED'
  // Qualcuno ha cambiato una spesa in cui eri gia'.
  | 'EXPENSE_UPDATED'
  // Qualcuno ti ha tolto da una spesa: istantanea in `params`.
  | 'EXPENSE_REMOVED'
  // Qualcuno ha eliminato una spesa in cui eri, o (con `groupId`) una spesa di
  // un gruppo di cui fai parte e in cui non avevi una quota: istantanea in
  // `params`.
  | 'EXPENSE_DELETED'
  // Qualcuno ti ha messo in un gruppo. Non si crea piu' (dal 2026-11-07 nei
  // gruppi si entra solo col link), ma le righe vecchie restano.
  | 'GROUP_ADDED'
  // Qualcuno e' entrato in un gruppo di cui fai parte (col link, o accettando
  // una richiesta).
  | 'GROUP_JOINED'
  // Un membro ti ha invitato in un gruppo: entri solo se accetti (GroupRequest).
  | 'GROUP_REQUEST'
  // L'altra persona ha registrato un rimborso fra voi due.
  | 'SETTLEMENT_ADDED'
  // L'altra persona ha eliminato un rimborso fra voi due (2026-12-17): prima
  // spariva in silenzio, e il saldo cambiava senza che nessuno lo dicesse.
  // Istantanea in `params`. Solo campanella, niente push.
  | 'SETTLEMENT_DELETED';

/**
 * `params` di SETTLEMENT_DELETED: il rimborso com'era. `toRecipient` = l'aveva
 * ricevuto chi legge la notifica (altrimenti l'aveva dato lui).
 */
export type SettlementSnapshot = {
  amount: string;
  currency: string;
  toRecipient: boolean;
};

/** `params` di EXPENSE_REMOVED / EXPENSE_DELETED: la spesa com'era. */
// `type` e non `interface`: solo cosi' TypeScript lo accetta come JSON di Prisma.
export type ExpenseSnapshot = {
  description: string;
  amount: string;
  currency: string;
  categorySlug: string | null;
};
