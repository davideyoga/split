/**
 * Storico delle modifiche di una spesa: cosa e' cambiato fra prima e dopo un
 * PATCH. Parte pura, senza DB (expense-history.spec.ts); la scrive e la legge
 * ExpenseService.
 */

/** La spesa come la confronta lo storico. Le persone sono id interni. */
export interface ExpenseState {
  description: string;
  amountCents: number;
  // 'YYYY-MM-DD'.
  day: string;
  paidById: number;
  groupId: number | null;
  categoryId: number | null;
  shares: { userId: number; cents: number }[];
}

/**
 * Colonna `ExpenseChange.changes`: solo i campi cambiati, importi in centesimi
 * interi.
 *
 * - Persone, gruppi e categorie sono id, mai nomi: si risolvono alla lettura
 *   nella lingua e col nome di adesso, e un account eliminato resta anonimo.
 * - Della descrizione si segna solo che e' cambiata, non il testo di prima:
 *   l'informativa (doc/privacy/) promette che si puo' correggere prima di
 *   cancellare l'account, e una copia qui renderebbe inutile la correzione.
 *
 * `type` e non `interface`: solo cosi' TypeScript lo accetta come JSON di Prisma.
 */
export type ExpenseChanges = {
  amountCents?: { from: number; to: number };
  description?: true;
  day?: { from: string; to: string };
  paidBy?: { from: number; to: number };
  group?: { from: number | null; to: number | null };
  category?: { from: number | null; to: number | null };
  // Chi entra (anche chi si e' unito al gruppo dopo la spesa, che ci finisce
  // dentro alla prima modifica) e chi esce, con la quota.
  added?: { userId: number; cents: number }[];
  removed?: { userId: number; cents: number }[];
  // Le quote cambiate di chi c'era gia' e resta.
  shares?: { userId: number; from: number; to: number }[];
};

/** `null` se non e' cambiato niente (una form salvata senza toccarla). */
export function diffExpense(before: ExpenseState, after: ExpenseState): ExpenseChanges | null {
  const changes: ExpenseChanges = {};

  if (before.amountCents !== after.amountCents) {
    changes.amountCents = { from: before.amountCents, to: after.amountCents };
  }
  if (before.description !== after.description) {
    changes.description = true;
  }
  if (before.day !== after.day) {
    changes.day = { from: before.day, to: after.day };
  }
  if (before.paidById !== after.paidById) {
    changes.paidBy = { from: before.paidById, to: after.paidById };
  }
  if (before.groupId !== after.groupId) {
    changes.group = { from: before.groupId, to: after.groupId };
  }
  if (before.categoryId !== after.categoryId) {
    changes.category = { from: before.categoryId, to: after.categoryId };
  }

  const was = sharesByUser(before);
  const is = sharesByUser(after);
  const added = [...is].filter(([userId]) => !was.has(userId));
  const removed = [...was].filter(([userId]) => !is.has(userId));
  const shares = [...is].flatMap(([userId, to]) => {
    const from = was.get(userId);
    return from === undefined || from === to ? [] : [{ userId, from, to }];
  });
  if (added.length > 0) {
    changes.added = added.map(([userId, cents]) => ({ userId, cents }));
  }
  if (removed.length > 0) {
    changes.removed = removed.map(([userId, cents]) => ({ userId, cents }));
  }
  if (shares.length > 0) {
    changes.shares = shares;
  }

  return Object.keys(changes).length > 0 ? changes : null;
}

/**
 * Se per chi resta nella spesa e' cambiato qualcosa oltre a chi entra e chi
 * esce: e' la condizione della notifica EXPENSE_UPDATED.
 */
export function changedForThoseWhoStay(changes: ExpenseChanges): boolean {
  return Object.keys(changes).some((field) => field !== 'added' && field !== 'removed');
}

/** Gli id da risolvere per mostrare delle modifiche. */
export function referencedIds(all: ExpenseChanges[]) {
  const isId = (id: number | null | undefined): id is number => typeof id === 'number';
  const unique = (ids: (number | null | undefined)[]) => [...new Set(ids.filter(isId))];
  return {
    userIds: unique(
      all.flatMap((c) => [
        c.paidBy?.from,
        c.paidBy?.to,
        ...[...(c.added ?? []), ...(c.removed ?? []), ...(c.shares ?? [])].map((p) => p.userId),
      ]),
    ),
    groupIds: unique(all.flatMap((c) => [c.group?.from, c.group?.to])),
    categoryIds: unique(all.flatMap((c) => [c.category?.from, c.category?.to])),
  };
}

// Sommate: le spese piu' vecchie possono avere due righe per la stessa persona.
function sharesByUser(state: ExpenseState): Map<number, number> {
  const byUser = new Map<number, number>();
  for (const { userId, cents } of state.shares) {
    byUser.set(userId, (byUser.get(userId) ?? 0) + cents);
  }
  return byUser;
}
