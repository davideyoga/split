import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CategoryService } from '../category/category.service';
import { NotificationService } from '../notification/notification.service';
import { ExpenseSnapshot } from '../notification/notification.types';
import { PrismaService } from '../prisma/prisma.service';
import { blockersOf, newcomers } from '../user/blocks';
import { DELETED_NICKNAME_PREFIX } from '../user/nickname';
import { CreateExpenseDto } from './dto/create-expense.dto';
import { ExpenseShareDto } from './dto/expense-share.dto';
import { UpdateExpenseDto } from './dto/update-expense.dto';
import {
  changedForThoseWhoStay,
  diffExpense,
  referencedIds,
  type ExpenseChanges,
  type ExpenseState,
} from './expense-history';
import { planRebalance, samePlan, type PlannedExpense } from './smart-split-plan';

// Degli utenti collegati a una spesa si espongono solo publicId e nickName:
// includere la riga intera mandava email, id interno e refreshToken di ogni
// partecipante a chiunque vedesse la spesa.
const USER_SELECT = { publicId: true, nickName: true } as const;

// Cosa si legge di una spesa per rispondere (liste, dettaglio, modifica). Esce
// dall'API solo quello che sceglie toResponse.
const EXPENSE_INCLUDE = {
  createdBy: { select: USER_SELECT },
  paidBy: { select: USER_SELECT },
  group: { select: { publicId: true, name: true } },
  category: {
    select: {
      publicId: true,
      slug: true,
      name: true,
      icon: true,
      color: true,
    },
  },
  expenseContributions: {
    select: { share: true, user: { select: USER_SELECT } },
  },
} satisfies Prisma.ExpenseInclude;

// Dalla spesa piu' recente: per giorno scelto dall'utente, poi, a parita' di
// giorno, per ordine di inserimento.
const EXPENSE_ORDER = [
  { date: 'desc' },
  { createdDate: 'desc' },
] satisfies Prisma.ExpenseOrderByWithRelationInput[];

// Categoria preconfigurata delle spese di compensazione della divisione
// intelligente (seed.ts; SMART_SPLIT_SLUG in splitFront models/category.model.ts).
const SMART_SPLIT_SLUG = 'smart-split';

// Le spese di compensazione si creano a gruppi di N senza descrizione: alla
// creazione non notificano (sarebbe solo rumore), all'eliminazione si'.
// Proprio perche' non notificano, si creano solo dal batch e solo se sono
// esattamente il piano che il server ricalcola (smart-split-plan.ts), e non si
// modificano: altrimenti un membro potrebbe spostare debiti in silenzio.
// Il batch ne crea al massimo 50 una per una: il timeout di default delle
// transazioni interattive (5 s) sarebbe stretto con il DB in un'altra regione.
const BATCH_TRANSACTION_TIMEOUT_MS = 20_000;

type ExpenseWithResponse = Prisma.ExpenseGetPayload<{
  include: typeof EXPENSE_INCLUDE;
}>;

// Forma unica delle spese restituite dall'API, campo per campo: niente id
// interni (della spesa, delle quote, di autore, pagatore, gruppo e categoria),
// e un campo aggiunto allo schema non esce finche' non si aggiunge qui.
function toResponse(
  expense: Omit<ExpenseWithResponse, 'group'> & {
    group: { publicId: string; name: string } | null;
  },
) {
  return {
    publicId: expense.publicId,
    description: expense.description,
    amount: expense.amount,
    currency: expense.currency,
    date: expense.date,
    createdDate: expense.createdDate,
    createdBy: expense.createdBy,
    paidBy: expense.paidBy,
    group: expense.group && { publicId: expense.group.publicId, name: expense.group.name },
    category: expense.category,
    expenseContributions: expense.expenseContributions.map((c) => ({
      share: c.share,
      user: c.user,
    })),
  };
}

// La spesa come la leggono modifica ed eliminazione (findEditable): uso
// interno, non esce dall'API.
const EDITABLE_INCLUDE = {
  paidBy: { select: USER_SELECT },
  category: { select: { publicId: true, slug: true } },
  group: { select: { publicId: true, usersOnGroup: true } },
  expenseContributions: {
    select: { userId: true, share: true, user: { select: { publicId: true } } },
  },
} satisfies Prisma.ExpenseInclude;

type EditableExpense = Prisma.ExpenseGetPayload<{
  include: typeof EDITABLE_INCLUDE;
}>;

// Quante modifiche mostra lo storico di una spesa, dalla piu' recente.
const HISTORY_LIMIT = 100;

// Una quota prima di diventare riga: chi e quanto.
type ShareRow = { userId: number; share: Prisma.Decimal | number };

// Una nuova spesa validata (buildCreateData), pronta per essere creata.
type PreparedExpense = {
  data: Prisma.ExpenseCreateInput;
  contributorIds: number[];
  smartSplit: boolean;
  groupId: number | null;
  payerId: number;
  participantIds: number[];
  rows: ShareRow[];
};

@Injectable()
export class ExpenseService {
  constructor(
    private prisma: PrismaService,
    private categoryService: CategoryService,
    private notificationService: NotificationService,
  ) {}

  async findMine(userPublicId: string) {
    const user = await this.findUser(userPublicId);

    const expenses = await this.prisma.expense.findMany({
      where: { expenseContributions: { some: { userId: user.id } } },
      orderBy: EXPENSE_ORDER,
      include: EXPENSE_INCLUDE,
    });
    return expenses.map(toResponse);
  }

  // Spese di un gruppo: visibili solo ai suoi membri.
  async findByGroup(userPublicId: string, groupPublicId: string) {
    const user = await this.findUser(userPublicId);

    const group = await this.prisma.group.findUnique({
      where: { publicId: groupPublicId },
      include: { usersOnGroup: true },
    });
    if (!group) {
      throw new NotFoundException('Gruppo non trovato');
    }
    if (!group.usersOnGroup.some((link) => link.userId === user.id)) {
      throw new ForbiddenException('Non fai parte di questo gruppo');
    }

    const expenses = await this.prisma.expense.findMany({
      where: { groupId: group.id },
      orderBy: EXPENSE_ORDER,
      include: EXPENSE_INCLUDE,
    });
    return expenses.map(toResponse);
  }

  // Una spesa e' visibile a chi ci contribuisce e, se e' di un gruppo, a tutti
  // i membri del gruppo (stessa regola di findByGroup).
  async findOne(userPublicId: string, expensePublicId: string) {
    const user = await this.findUser(userPublicId);
    // toResponse lascia fuori anche il controllo di appartenenza al gruppo.
    return toResponse(await this.findVisible(user, expensePublicId));
  }

  // Storico delle modifiche, dalla piu' recente: lo vede chi vede la spesa.
  // I nomi si leggono adesso, non sono salvati nella riga (expense-history.ts).
  async findHistory(userPublicId: string, expensePublicId: string) {
    const user = await this.findUser(userPublicId);
    const expense = await this.findVisible(user, expensePublicId);

    const rows = await this.prisma.expenseChange.findMany({
      where: { expenseId: expense.id },
      // Per id e non per data: di due modifiche quasi contemporanee la seconda
      // puo' essere iniziata prima, e aver aspettato il lock (vedi update).
      orderBy: { id: 'desc' },
      take: HISTORY_LIMIT,
      select: {
        publicId: true,
        createdDate: true,
        changes: true,
        actor: { select: USER_SELECT },
      },
    });

    const { userIds, groupIds, categoryIds } = referencedIds(
      rows.map((row) => row.changes as ExpenseChanges),
    );
    const [users, groups, categories] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, ...USER_SELECT },
      }),
      // Il nome di un gruppo lo vede solo chi ne fa parte, o chi lo vede gia'
      // su questa spesa: degli altri (e di quelli cancellati) `name` e' null.
      this.prisma.group.findMany({
        where: {
          id: { in: groupIds },
          // Non `id: undefined` per una spesa senza gruppo: dentro un OR Prisma
          // lo legge come "qualsiasi".
          OR: [
            ...(expense.groupId !== null ? [{ id: expense.groupId }] : []),
            { usersOnGroup: { some: { userId: user.id } } },
          ],
        },
        select: { id: true, name: true },
      }),
      this.prisma.category.findMany({
        where: { id: { in: categoryIds } },
        select: { id: true, slug: true, name: true },
      }),
    ]);

    const person = (id: number) => {
      const found = users.find((u) => u.id === id);
      return found
        ? { publicId: found.publicId, nickName: found.nickName }
        : { publicId: '', nickName: DELETED_NICKNAME_PREFIX };
    };
    const group = (id: number | null) =>
      id === null ? null : { name: groups.find((g) => g.id === id)?.name ?? null };
    // Una categoria personale sparisce con l'account di chi l'aveva creata.
    const category = (id: number | null) => {
      const found = categories.find((c) => c.id === id);
      return id === null ? null : { slug: found?.slug ?? null, name: found?.name ?? null };
    };

    return rows.map(({ changes: json, ...row }) => {
      const { paidBy, group: moved, category: filed, added, removed, shares, ...plain } =
        json as ExpenseChanges;
      return {
        ...row,
        changes: {
          ...plain,
          ...(paidBy ? { paidBy: { from: person(paidBy.from), to: person(paidBy.to) } } : {}),
          ...(moved ? { group: { from: group(moved.from), to: group(moved.to) } } : {}),
          ...(filed ? { category: { from: category(filed.from), to: category(filed.to) } } : {}),
          ...(added ? { added: added.map((p) => ({ user: person(p.userId), cents: p.cents })) } : {}),
          ...(removed
            ? { removed: removed.map((p) => ({ user: person(p.userId), cents: p.cents })) }
            : {}),
          ...(shares
            ? { shares: shares.map((p) => ({ user: person(p.userId), from: p.from, to: p.to })) }
            : {}),
        },
      };
    });
  }

  // La spesa, se `user` la puo' vedere (findOne, findHistory).
  private async findVisible(
    user: { id: number; publicId: string },
    expensePublicId: string,
  ) {
    const expense = await this.prisma.expense.findUnique({
      where: { publicId: expensePublicId },
      include: {
        ...EXPENSE_INCLUDE,
        group: {
          select: {
            publicId: true,
            name: true,
            usersOnGroup: { where: { userId: user.id } },
          },
        },
      },
    });
    if (!expense) {
      throw new NotFoundException('Spesa non trovata');
    }

    const isContributor = expense.expenseContributions.some(
      (c) => c.user.publicId === user.publicId,
    );
    const isGroupMember = (expense.group?.usersOnGroup.length ?? 0) > 0;
    if (!isContributor && !isGroupMember) {
      throw new ForbiddenException('Non puoi vedere questa spesa');
    }
    return expense;
  }

  async create(creatorPublicId: string, dto: CreateExpenseDto) {
    const creator = await this.findUser(creatorPublicId, 'Creatore non trovato');
    const { data, contributorIds, smartSplit } = await this.buildCreateData(creator, dto);
    if (smartSplit) {
      throw smartSplitError('SMART_SPLIT_BATCH_ONLY');
    }

    return this.prisma.$transaction(async (tx) => {
      const expense = await tx.expense.create({ data, include: EXPENSE_INCLUDE });
      await this.notifyCreated(tx, creator.id, expense, contributorIds);
      return toResponse(expense);
    });
  }

  // Crea piu' spese tutte insieme o nessuna: le usa la divisione intelligente,
  // le cui spese di compensazione lasciano invariato il netto di ognuno solo
  // prese tutte insieme (una da sola sposta soldi da una persona a un'altra).
  // Ogni spesa passa dalle stesse validazioni di `create`.
  async createMany(creatorPublicId: string, dtos: CreateExpenseDto[]) {
    const creator = await this.findUser(creatorPublicId, 'Creatore non trovato');

    const prepared: Awaited<ReturnType<ExpenseService['buildCreateData']>>[] = [];
    for (const dto of dtos) {
      prepared.push(await this.buildCreateData(creator, dto));
    }
    const smartSplitGroupId = this.smartSplitGroup(prepared);

    return this.prisma.$transaction(
      async (tx) => {
        if (smartSplitGroupId !== null) {
          await this.assertSmartSplitPlan(tx, smartSplitGroupId, prepared);
        }
        const created: ExpenseWithResponse[] = [];
        for (const { data, contributorIds } of prepared) {
          const expense = await tx.expense.create({ data, include: EXPENSE_INCLUDE });
          await this.notifyCreated(tx, creator.id, expense, contributorIds);
          created.push(expense);
        }
        return created.map(toResponse);
      },
      { timeout: BATCH_TRANSACTION_TIMEOUT_MS },
    );
  }

  // Le spese di compensazione di un batch: o tutte o nessuna, tutte dello
  // stesso gruppo. Restituisce il gruppo, o null se il batch non ne contiene.
  private smartSplitGroup(prepared: PreparedExpense[]): number | null {
    const smart = prepared.filter((p) => p.smartSplit);
    if (smart.length === 0) {
      return null;
    }
    const groupId = smart[0].groupId;
    if (
      smart.length !== prepared.length ||
      groupId === null ||
      smart.some((p) => p.groupId !== groupId)
    ) {
      throw smartSplitError('SMART_SPLIT_INVALID');
    }
    return groupId;
  }

  // Le spese di compensazione devono essere esattamente il piano che il
  // server calcola sulle spese del gruppo di adesso, con il gruppo bloccato:
  // due membri che applicano la divisione nello stesso momento non la
  // applicano due volte (il secondo trova il piano gia' cambiato).
  private async assertSmartSplitPlan(
    tx: Prisma.TransactionClient,
    groupId: number,
    prepared: PreparedExpense[],
  ) {
    await tx.$queryRaw`SELECT id FROM "Group" WHERE id = ${groupId} FOR UPDATE`;
    const expenses = await tx.expense.findMany({
      where: { groupId },
      select: {
        paidBy: { select: { publicId: true } },
        expenseContributions: {
          select: { share: true, user: { select: { publicId: true } } },
        },
      },
    });
    const planned = planRebalance(
      expenses.map((expense) => ({
        payerId: expense.paidBy.publicId,
        shares: expense.expenseContributions.map((c) => ({
          userId: c.user.publicId,
          cents: toCents(c.share.toNumber()),
        })),
      })),
    );

    // Quote e pagatori arrivano per id interno: servono i publicId, su cui il
    // piano decide le parita'.
    const ids = new Set(prepared.flatMap((p) => [p.payerId, ...p.rows.map((r) => r.userId)]));
    const users = await tx.user.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, publicId: true },
    });
    const publicIdOf = new Map(users.map((u) => [u.id, u.publicId]));
    const submitted: PlannedExpense[] = prepared.map((p) => ({
      payerId: publicIdOf.get(p.payerId) ?? '',
      shares: new Map(
        p.rows.map((r) => [publicIdOf.get(r.userId) ?? '', toCents(Number(r.share))]),
      ),
    }));

    // I partecipanti aggiunti a mano devono essere coinvolti (pagatore o con
    // una quota): un estraneo con quota 0 vedrebbe la spesa senza motivo.
    const uninvolved = prepared.some((p) =>
      p.participantIds.some(
        (id) =>
          id !== p.payerId &&
          !p.rows.some((r) => r.userId === id && toCents(Number(r.share)) > 0),
      ),
    );
    if (uninvolved || !samePlan(planned, submitted)) {
      throw smartSplitError('SMART_SPLIT_STALE');
    }
  }

  // Validazioni di una nuova spesa e dati per Prisma (condivise da `create` e
  // `createMany`), piu' quello che serve dopo e che la risposta dell'API non
  // contiene: gli id dei contributori (notifiche) e, per le spese di
  // compensazione, gruppo, pagatore, partecipanti e quote.
  private async buildCreateData(
    creator: { id: number; publicId: string },
    dto: CreateExpenseDto,
  ): Promise<PreparedExpense> {
    const participantIds = await this.resolveParticipants(
      dto.participantPublicIds ?? [],
    );

    // Se la spesa è legata a un gruppo, i suoi membri diventano contributori:
    // tutti, o solo quelli scelti.
    let groupId: number | null = null;
    let groupMemberIds: number[] = [];
    if (dto.groupPublicId) {
      ({ groupId, groupMemberIds } = await this.resolveGroup(
        dto.groupPublicId,
        creator.id,
      ));
    }
    if (dto.groupMemberPublicIds) {
      groupMemberIds = await this.pickGroupMembers(
        dto.groupMemberPublicIds,
        groupMemberIds,
      );
    }

    // La categoria e' facoltativa: deve essere una preconfigurata o una del
    // creatore (la validazione sta in CategoryService).
    let categoryId: number | null = null;
    let smartSplit = false;
    if (dto.categoryPublicId) {
      const category = await this.categoryService.assertUsable(
        creator.id,
        dto.categoryPublicId,
      );
      categoryId = category.id;
      smartSplit = category.slug === SMART_SPLIT_SLUG;
    }
    // Chi ha bloccato il creatore non entra, nemmeno come membro del gruppo
    // (2026-12-17). Le spese di compensazione no: il server le accetta solo se
    // coincidono col piano, che lascia a tutti lo stesso netto.
    if (!smartSplit) {
      await this.assertAddable(
        creator.id,
        newcomers(creator.id, [...participantIds, ...groupMemberIds], []),
      );
    }

    const contributorIds = this.contributorIds(
      creator.id,
      participantIds,
      groupMemberIds,
    );
    const payerId = await this.resolvePayer(
      dto.paidByPublicId ?? creator.publicId,
      contributorIds,
    );
    const rows = dto.shares
      ? await this.customContributions(dto.amount, contributorIds, dto.shares)
      : this.equalContributions(dto.amount, contributorIds);

    const data: Prisma.ExpenseCreateInput = {
      description: dto.description?.trim() ?? '',
      amount: dto.amount,
      // Omessa = default del DB (CURRENT_DATE). `createdDate` non si passa
      // mai: la scrive il DB.
      ...(dto.date ? { date: toDay(dto.date) } : {}),
      createdBy: { connect: { id: creator.id } },
      paidBy: { connect: { id: payerId } },
      ...(groupId ? { group: { connect: { id: groupId } } } : {}),
      ...(categoryId ? { category: { connect: { id: categoryId } } } : {}),
      expenseContributions: { create: this.contributionInputs(rows) },
    };
    return { data, contributorIds, smartSplit, groupId, payerId, participantIds, rows };
  }

  private async notifyCreated(
    tx: Prisma.TransactionClient,
    actorId: number,
    expense: ExpenseWithResponse,
    contributorIds: number[],
  ) {
    if (expense.category?.slug === SMART_SPLIT_SLUG) {
      return;
    }
    await this.notificationService.notify(tx, contributorIds, {
      type: 'EXPENSE_ADDED',
      actorId,
      expenseId: expense.id,
    });
  }

  // Modifica (PATCH parziale). Le ExpenseContribution vengono sempre
  // ricostruite da zero, perche' importo, partecipanti e gruppo cambiano tutti
  // la quota di ognuno. Il creatore originale resta sempre un contributore,
  // come alla creazione, anche quando a modificare e' un altro.
  async update(
    userPublicId: string,
    expensePublicId: string,
    dto: UpdateExpenseDto,
  ) {
    const user = await this.findUser(userPublicId);
    const expense = await this.findEditable(user.id, expensePublicId);
    if (expense.category?.slug === SMART_SPLIT_SLUG) {
      throw smartSplitError('SMART_SPLIT_NOT_EDITABLE');
    }
    const currentContributorIds = expense.expenseContributions.map((c) => c.userId);
    await this.assertNotLocked(user.id, currentContributorIds);
    // Un body vuoto arriva come undefined: e' un PATCH che non cambia niente.
    dto = dto ?? {};

    const currentGroupMemberIds =
      expense.group?.usersOnGroup.map((link) => link.userId) ?? [];

    // Gruppo: omesso = invariato, null = rimosso. Per spostare la spesa in un
    // altro gruppo bisogna esserne membri.
    // Una modifica lascia dentro le stesse persone (2026-12-15): chi e' entrato
    // nel gruppo dopo la spesa ci entra solo se qualcuno lo sceglie. Prima si
    // aggiungeva da solo, e correggere un titolo spostava soldi.
    let groupId = expense.groupId;
    let availableMemberIds = currentGroupMemberIds;
    let groupMemberIds = currentGroupMemberIds.filter((id) =>
      currentContributorIds.includes(id),
    );
    if (dto.groupPublicId === null) {
      groupId = null;
      availableMemberIds = [];
      groupMemberIds = [];
    } else if (
      dto.groupPublicId !== undefined &&
      dto.groupPublicId !== expense.group?.publicId
    ) {
      ({ groupId, groupMemberIds } = await this.resolveGroup(
        dto.groupPublicId,
        user.id,
      ));
      availableMemberIds = groupMemberIds;
    }
    if (dto.groupMemberPublicIds) {
      groupMemberIds = await this.pickGroupMembers(
        dto.groupMemberPublicIds,
        availableMemberIds,
      );
    }

    // Partecipanti singoli: omessi = quelli di prima, cioe' i contributori
    // attuali tolti il creatore e i membri del gruppo attuale.
    const participantIds =
      dto.participantPublicIds !== undefined
        ? await this.resolveParticipants(dto.participantPublicIds)
        : currentContributorIds.filter(
            (id) =>
              id !== expense.createdById && !currentGroupMemberIds.includes(id),
          );
    // Chi c'era gia' l'ha controllato assertNotLocked: qui solo chi entra
    // adesso, membri del gruppo compresi.
    await this.assertAddable(
      user.id,
      newcomers(user.id, [...participantIds, ...groupMemberIds], currentContributorIds),
    );

    const contributorIds = this.contributorIds(
      expense.createdById,
      participantIds,
      groupMemberIds,
    );
    const payerId = await this.resolvePayer(
      dto.paidByPublicId ?? expense.paidBy.publicId,
      contributorIds,
    );

    // Categoria: omessa o invariata = nessun controllo (puo' essere una
    // categoria custom del creatore, che per chi modifica non sarebbe
    // "usabile"); una nuova deve essere preconfigurata o di chi modifica.
    let categoryId = expense.categoryId;
    if (dto.categoryPublicId === null) {
      categoryId = null;
    } else if (
      dto.categoryPublicId !== undefined &&
      dto.categoryPublicId !== expense.category?.publicId
    ) {
      const category = await this.categoryService.assertUsable(
        user.id,
        dto.categoryPublicId,
      );
      if (category.slug === SMART_SPLIT_SLUG) {
        throw smartSplitError('SMART_SPLIT_BATCH_ONLY');
      }
      categoryId = category.id;
    }

    const amount = dto.amount ?? expense.amount.toNumber();

    // Quote: array = diseguali, null = eque. Omesse = restano quelle attuali
    // finche' valgono (stesso importo, stessi contributori), altrimenti eque.
    // Restano anche con null se erano gia' eque: ridividerle potrebbe solo
    // spostare il centesimo di resto da una persona a un'altra.
    const sameSplit =
      toCents(amount) === toCents(expense.amount.toNumber()) &&
      this.sameIds(contributorIds, currentContributorIds);
    let rows: ShareRow[];
    if (dto.shares) {
      rows = await this.customContributions(
        amount,
        contributorIds,
        dto.shares,
      );
    } else if (
      sameSplit &&
      (dto.shares === undefined ||
        isEqualSplit(
          amount,
          expense.expenseContributions.map((c) => c.share.toNumber()),
        ))
    ) {
      rows = expense.expenseContributions.map((c) => ({
        userId: c.userId,
        share: c.share,
      }));
    } else {
      rows = this.equalContributions(amount, contributorIds);
    }

    return this.prisma.$transaction(async (tx) => {
      // "Prima" si rilegge qui, con la riga bloccata: di due modifiche
      // contemporanee la seconda deve partire da quello che ha lasciato la
      // prima, altrimenti lo storico racconterebbe un passaggio mai avvenuto.
      await tx.$queryRaw`SELECT id FROM "Expense" WHERE id = ${expense.id} FOR UPDATE`;
      const before = await tx.expense.findUnique({
        where: { id: expense.id },
        include: EDITABLE_INCLUDE,
      });
      if (!before) {
        throw new NotFoundException('Spesa non trovata');
      }

      const updated = await tx.expense.update({
        where: { id: expense.id },
        data: {
          description:
            dto.description !== undefined
              ? dto.description.trim()
              : expense.description,
          amount,
          ...(dto.date ? { date: toDay(dto.date) } : {}),
          paidBy: { connect: { id: payerId } },
          group: groupId ? { connect: { id: groupId } } : { disconnect: true },
          category: categoryId
            ? { connect: { id: categoryId } }
            : { disconnect: true },
          expenseContributions: {
            deleteMany: {},
            create: this.contributionInputs(rows),
          },
        },
        include: EXPENSE_INCLUDE,
      });

      const changes = diffExpense(
        stateOf(before, before.expenseContributions),
        stateOf(updated, rows),
      );
      if (changes) {
        await tx.expenseChange.create({
          data: { expenseId: expense.id, actorId: user.id, changes },
        });
        await this.notifyUpdated(tx, user.id, before, contributorIds, changes);
      }
      return toResponse(updated);
    });
  }

  /**
   * Notifiche di una modifica, dalle stesse differenze che vanno nello storico:
   * - chi entra nella spesa: EXPENSE_ADDED;
   * - chi resta: EXPENSE_UPDATED, solo se e' cambiato qualcosa che vede (per un
   *   PATCH identico, come quello di una form salvata senza toccare niente,
   *   questo metodo non viene nemmeno chiamato);
   * - chi esce: perde le notifiche su questa spesa e riceve EXPENSE_REMOVED
   *   con la spesa com'era, perche' non puo' piu' aprirla.
   */
  private async notifyUpdated(
    tx: Prisma.TransactionClient,
    actorId: number,
    before: EditableExpense,
    contributorIds: number[],
    changes: ExpenseChanges,
  ) {
    const added = (changes.added ?? []).map((p) => p.userId);
    const removed = (changes.removed ?? []).map((p) => p.userId);
    const kept = contributorIds.filter((id) => !added.includes(id));

    await this.notificationService.notify(tx, added, {
      type: 'EXPENSE_ADDED',
      actorId,
      expenseId: before.id,
    });

    if (changedForThoseWhoStay(changes)) {
      await this.notificationService.notify(tx, kept, {
        type: 'EXPENSE_UPDATED',
        actorId,
        expenseId: before.id,
      });
    }

    await this.notificationService.forgetExpense(tx, removed, before.id);
    await this.notificationService.notify(tx, removed, {
      type: 'EXPENSE_REMOVED',
      actorId,
      params: snapshot(before),
    });
  }

  // Eliminazione definitiva (hard delete, confermata dall'utente il
  // 2026-12-15): la spesa, le sue quote e il suo storico spariscono e i saldi
  // si ricalcolano senza. Stesso permesso della modifica.
  async remove(userPublicId: string, expensePublicId: string) {
    const user = await this.findUser(userPublicId);
    const expense = await this.findEditable(user.id, expensePublicId);
    const contributorIds = expense.expenseContributions.map((c) => c.userId);
    await this.assertNotLocked(user.id, contributorIds);

    // EXPENSE_DELETED non punta alla spesa (porta l'istantanea), quindi
    // resta; il cascade cancella invece le notifiche vecchie su questa spesa.
    // Anche le spese della divisione intelligente notificano: eliminarne una
    // sposta i netti dei membri.
    await this.prisma.$transaction(async (tx) => {
      await this.notificationService.notify(tx, contributorIds, {
        type: 'EXPENSE_DELETED',
        actorId: user.id,
        params: snapshot(expense),
      });
      // Anche i membri del gruppo senza quota (entrati dopo la spesa, o
      // esclusi) la vedevano nella lista del gruppo. La loro notifica punta al gruppo:
      // cosi' se ne va con chi ne esce (forgetGroup), che della spesa non
      // deve piu' vedere niente.
      if (expense.groupId !== null && expense.group) {
        await this.notificationService.notify(
          tx,
          expense.group.usersOnGroup
            .map((link) => link.userId)
            .filter((id) => !contributorIds.includes(id)),
          {
            type: 'EXPENSE_DELETED',
            actorId: user.id,
            groupId: expense.groupId,
            params: snapshot(expense),
          },
        );
      }
      await tx.expenseContribution.deleteMany({
        where: { expenseId: expense.id },
      });
      await tx.expense.delete({ where: { id: expense.id } });
    });
  }

  private async findUser(publicId: string, notFoundMessage = 'Utente non trovato') {
    const user = await this.prisma.user.findUnique({ where: { publicId } });
    if (!user) {
      throw new NotFoundException(notFoundMessage);
    }
    return user;
  }

  // Permesso di modifica/eliminazione — decisione di prodotto (2026-09-25):
  // qualsiasi contributore della spesa, non solo il creatore. Un membro del
  // gruppo senza quota la vede ma non la tocca.
  private async findEditable(
    userId: number,
    expensePublicId: string,
  ): Promise<EditableExpense> {
    const expense = await this.prisma.expense.findUnique({
      where: { publicId: expensePublicId },
      include: EDITABLE_INCLUDE,
    });
    if (!expense) {
      throw new NotFoundException('Spesa non trovata');
    }
    if (!expense.expenseContributions.some((c) => c.userId === userId)) {
      throw new ForbiddenException(
        'Solo chi partecipa alla spesa puo\' modificarla o eliminarla',
      );
    }
    return expense;
  }

  // Chi ha bloccato chi agisce non si puo' mettere in una spesa, e un account
  // cancellato resta nelle spese in cui era gia' ma non entra in altre. Stesso
  // errore di un utente che non esiste: per un partecipante singolo chi e'
  // bloccato non lo distingue. Per un membro del gruppo lo puo' intuire.
  private async assertAddable(actorId: number, participantIds: number[]) {
    const deleted = await this.prisma.user.count({
      where: { id: { in: participantIds }, deletedAt: { not: null } },
    });
    if (deleted > 0 || (await blockersOf(this.prisma, actorId, participantIds)).size > 0) {
      throw participantUnavailable();
    }
  }

  // Blocco (2026-12-17, scelta dell'utente): chi e' stato bloccato da uno dei
  // partecipanti non puo' piu' modificare ne' eliminare la spesa. Prima poteva,
  // e chi l'aveva bloccato non riceveva le notifiche di quello che cambiava.
  // Gli altri partecipanti la modificano come prima.
  private async assertNotLocked(actorId: number, contributorIds: number[]) {
    if ((await blockersOf(this.prisma, actorId, contributorIds)).size > 0) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'EXPENSE_LOCKED',
        message: 'EXPENSE_LOCKED',
      });
    }
  }

  private async resolveParticipants(publicIds: string[]) {
    const participants = await this.prisma.user.findMany({
      where: { publicId: { in: publicIds } },
    });
    if (participants.length !== new Set(publicIds).size) {
      throw participantUnavailable();
    }
    return participants.map((p) => p.id);
  }

  private async resolveGroup(groupPublicId: string, actorId: number) {
    const group = await this.prisma.group.findUnique({
      where: { publicId: groupPublicId },
      include: { usersOnGroup: true },
    });
    if (!group) {
      throw new NotFoundException('Gruppo non trovato');
    }
    if (!group.usersOnGroup.some((link) => link.userId === actorId)) {
      throw new ForbiddenException('Non fai parte di questo gruppo');
    }
    return {
      groupId: group.id as number | null,
      groupMemberIds: group.usersOnGroup.map((link) => link.userId),
    };
  }

  // I membri del gruppo che dividono la spesa, scelti per publicId.
  private async pickGroupMembers(publicIds: string[], memberIds: number[]) {
    const picked = await this.prisma.user.findMany({
      where: { publicId: { in: publicIds }, id: { in: memberIds } },
      select: { id: true },
    });
    if (picked.length !== new Set(publicIds).size) {
      throw new BadRequestException('Uno o più membri non fanno parte del gruppo');
    }
    // Nell'ordine del gruppo, da cui dipende a chi va il centesimo di resto.
    const pickedIds = new Set(picked.map((user) => user.id));
    return memberIds.filter((id) => pickedIds.has(id));
  }

  // Unione deduplicata: creatore + partecipanti + membri del gruppo.
  // (Chiude anche il vecchio buco del doppio conteggio quando lo stesso
  // utente compariva due volte tra i partecipanti.)
  private contributorIds(
    creatorId: number,
    participantIds: number[],
    groupMemberIds: number[],
  ) {
    return [...new Set<number>([creatorId, ...participantIds, ...groupMemberIds])];
  }

  // Chi ha pagato deve essere uno dei contributori, cosi' la spesa resta
  // sempre visibile a chi l'ha pagata (findMine filtra sulle
  // ExpenseContribution) e i saldi restano completi.
  private async resolvePayer(payerPublicId: string, contributorIds: number[]) {
    const payer = await this.prisma.user.findUnique({
      where: { publicId: payerPublicId },
    });
    if (!payer) {
      throw new BadRequestException('Chi ha pagato non esiste');
    }
    if (!contributorIds.includes(payer.id)) {
      throw new BadRequestException(
        'Chi ha pagato deve essere tra i partecipanti alla spesa',
      );
    }
    return payer.id;
  }

  // Divisione equa al centesimo: i centesimi che avanzano (10 EUR in 3 = 3,33
  // con 1 cent di resto) vanno uno a testa ai primi contributori, cioe' al
  // creatore per primo. Cosi' la somma delle quote fa sempre esattamente
  // `amount`, come nella divisione diseguale. Il frontend (utils/split.ts)
  // divide allo stesso modo.
  private equalContributions(amount: number, contributorIds: number[]) {
    const total = toCents(amount);
    const base = Math.floor(total / contributorIds.length);
    const remainder = total - base * contributorIds.length;
    return contributorIds.map((userId, index): ShareRow => ({
      userId,
      share: (base + (index < remainder ? 1 : 0)) / 100,
    }));
  }

  // Divisione diseguale: una quota per ciascun contributore, nessuno escluso e
  // nessuno in piu', e somma (in centesimi) uguale all'importo.
  private async customContributions(
    amount: number,
    contributorIds: number[],
    shares: ExpenseShareDto[],
  ) {
    const publicIds = shares.map((s) => s.userPublicId);
    if (new Set(publicIds).size !== publicIds.length) {
      throw new BadRequestException('Una persona compare due volte nelle quote');
    }

    const users = await this.prisma.user.findMany({
      where: { publicId: { in: publicIds } },
      select: { id: true, publicId: true },
    });
    const idByPublicId = new Map(users.map((u) => [u.publicId, u.id]));
    const shareIds = publicIds.map((publicId) => idByPublicId.get(publicId));
    if (
      shareIds.some((id) => id === undefined) ||
      !this.sameIds(shareIds as number[], contributorIds)
    ) {
      throw new BadRequestException(
        'Le quote devono riguardare esattamente i partecipanti alla spesa',
      );
    }

    const sum = shares.reduce((acc, s) => acc + toCents(s.share), 0);
    if (sum !== toCents(amount)) {
      throw new BadRequestException(
        "La somma delle quote deve essere uguale all'importo della spesa",
      );
    }

    return shares.map((s, index): ShareRow => ({
      userId: shareIds[index] as number,
      share: toCents(s.share) / 100,
    }));
  }

  private contributionInputs(
    rows: ShareRow[],
  ): Prisma.ExpenseContributionCreateWithoutExpenseInput[] {
    return rows.map(({ userId, share }) => ({
      share,
      user: { connect: { id: userId } },
    }));
  }

  private sameIds(a: number[], b: number[]) {
    const setA = new Set(a);
    return setA.size === new Set(b).size && b.every((id) => setA.has(id));
  }
}

// 'YYYY-MM-DD' -> Date a mezzanotte UTC, che Prisma salva nella colonna DATE
// come quello stesso giorno. Nelle risposte torna come
// 'YYYY-MM-DDT00:00:00.000Z': il giorno sono i primi 10 caratteri.
// Errori delle spese di compensazione, con un `code` che il frontend traduce:
// - SMART_SPLIT_BATCH_ONLY: si creano solo con POST /api/expense/batch;
// - SMART_SPLIT_INVALID: un batch che le mescola con altre spese, o senza gruppo;
// - SMART_SPLIT_STALE: non sono il piano di adesso (spese del gruppo cambiate
//   nel frattempo, o quote inventate);
// - SMART_SPLIT_NOT_EDITABLE: non si modificano, si eliminano.
function smartSplitError(code: string) {
  return new BadRequestException({ statusCode: 400, code, message: code });
}

// Utente che non esiste, account cancellato o chi ti ha bloccato: stesso
// errore, con un codice che il frontend traduce.
function participantUnavailable() {
  return new BadRequestException({
    statusCode: 400,
    code: 'PARTICIPANT_UNAVAILABLE',
    message: 'Uno o più partecipanti non esistono',
  });
}

function toDay(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

// Importi in centesimi interi: confronti e somme senza errori di virgola mobile.
function toCents(value: number) {
  return Math.round(value * 100);
}

// Quote eque che fanno il totale: differiscono al massimo del centesimo di
// resto. Quelle salvate prima del 2026-09-26 potevano non fare il totale, e la
// prima modifica le sistema. Stessa regola di utils/split.ts nel frontend.
function isEqualSplit(amount: number, shares: number[]) {
  const cents = shares.map(toCents);
  return (
    Math.max(...cents) - Math.min(...cents) <= 1 &&
    cents.reduce((sum, share) => sum + share, 0) === toCents(amount)
  );
}

// La spesa come la confronta lo storico. Le quote a parte: dopo una modifica
// sono quelle appena calcolate, che hanno l'id della persona (la risposta
// dell'API no).
function stateOf(
  expense: Pick<
    EditableExpense,
    'description' | 'amount' | 'date' | 'paidById' | 'groupId' | 'categoryId'
  >,
  shares: ShareRow[],
): ExpenseState {
  return {
    description: expense.description,
    amountCents: toCents(expense.amount.toNumber()),
    day: expense.date.toISOString().slice(0, 10),
    paidById: expense.paidById,
    groupId: expense.groupId,
    categoryId: expense.categoryId,
    shares: shares.map(({ userId, share }) => ({ userId, cents: toCents(Number(share)) })),
  };
}

// La spesa com'era, per chi non potra' piu' aprirla (eliminata, o tolto).
function snapshot(expense: EditableExpense): ExpenseSnapshot {
  return {
    description: expense.description,
    amount: expense.amount.toString(),
    currency: expense.currency,
    categorySlug: expense.category?.slug ?? null,
  };
}
