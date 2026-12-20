import type { Prisma } from '@prisma/client';

/**
 * "Blocca" (2026-11-07, doc/InvitiGruppo.md). Se A blocca B, B:
 * - non trova piu' A con la ricerca ne' fra i contatti;
 * - non puo' mettere A in una spesa, nuova o modificandone una, nemmeno come
 *   membro di un gruppo in comune, ne' registrare un rimborso con A; per un
 *   partecipante singolo riceve lo stesso errore di un utente che non esiste;
 * - non puo' piu' modificare ne' eliminare le spese in cui c'e' A, ne' i
 *   rimborsi con A (2026-12-17): le sue notifiche ad A non arrivano, quindi
 *   altrimenti cambierebbe i saldi di A senza che A lo sappia;
 * - con le sue azioni non manda piu' notifiche ad A.
 * Spese e gruppi gia' in comune restano: i saldi sono debiti veri, A e gli
 * altri partecipanti li possono ancora modificare, e da un gruppo si esce.
 */

// Basta il delegato della tabella: va bene sia PrismaService sia una
// transazione.
type BlockReader = Pick<Prisma.TransactionClient, 'userBlock'>;

/** Fra `userIds`, chi ha bloccato `actorId`. */
export async function blockersOf(db: BlockReader, actorId: number, userIds: number[]): Promise<Set<number>> {
  const ids = [...new Set(userIds)].filter((id) => id !== actorId);
  if (ids.length === 0) {
    return new Set();
  }
  const rows = await db.userBlock.findMany({
    where: { blockedId: actorId, blockerId: { in: ids } },
    select: { blockerId: true },
  });
  return new Set(rows.map((row) => row.blockerId));
}

/**
 * Chi controllare quando `actorId` mette delle persone in una spesa: solo chi
 * entra adesso (chi c'era gia' lo controlla il blocco della modifica), e chi
 * agisce non conta.
 */
export function newcomers(actorId: number, participantIds: number[], alreadyInIds: number[]): number[] {
  const already = new Set(alreadyInIds);
  return [...new Set(participantIds)].filter((id) => id !== actorId && !already.has(id));
}

/** I destinatari di una notifica, tolti quelli che hanno bloccato chi agisce. */
export function withoutBlockers(recipientIds: number[], blockerIds: Set<number>): number[] {
  return recipientIds.filter((id) => !blockerIds.has(id));
}
