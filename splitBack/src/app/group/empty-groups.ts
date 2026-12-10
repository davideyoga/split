import { Prisma } from '@prisma/client';

/**
 * Cancella, fra i gruppi indicati, quelli rimasti senza membri: nessuno li puo'
 * piu' aprire (ogni rotta chiede di esserne membri), e un link d'invito o una
 * richiesta ancora aperti farebbero entrare qualcuno da solo nello storico.
 *
 * Le spese di quei gruppi restano, come spese senza gruppo fra i loro
 * partecipanti: i saldi non cambiano, e una modifica non ricalcola piu' i
 * partecipanti da un gruppo vuoto. Link d'invito, richieste e notifiche del
 * gruppo spariscono con lui (FK `onDelete: Cascade`).
 *
 * Va chiamata nella transazione che ha tolto i membri. La usano l'uscita
 * dal gruppo (GroupService.removeMember) e la cancellazione dell'account.
 * Restituisce gli id dei gruppi cancellati.
 */
export async function deleteEmptyGroups(
  tx: Prisma.TransactionClient,
  groupIds: number[],
): Promise<number[]> {
  if (groupIds.length === 0) {
    return [];
  }
  const emptied = await tx.group.findMany({
    where: { id: { in: groupIds }, usersOnGroup: { none: {} } },
    select: { id: true },
  });
  const emptiedIds = emptied.map((g) => g.id);
  if (emptiedIds.length === 0) {
    return [];
  }
  await tx.expense.updateMany({
    where: { groupId: { in: emptiedIds } },
    data: { groupId: null },
  });
  await tx.group.deleteMany({ where: { id: { in: emptiedIds } } });
  return emptiedIds;
}
