import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GroupService } from '../group/group.service';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { blockersOf } from '../user/blocks';

const USER_SELECT = { publicId: true, nickName: true } as const;

// Una richiesta vista da chi e' invitato: il gruppo (nome e quanti sono, come
// l'anteprima del link: niente nomi dei membri ne' spese) e chi lo invita.
const REQUEST_VIEW_SELECT = {
  createdDate: true,
  invitedBy: { select: USER_SELECT },
  group: {
    select: {
      publicId: true,
      name: true,
      _count: { select: { usersOnGroup: true } },
    },
  },
} satisfies Prisma.GroupRequestSelect;

// Una richiesta vista dai membri del gruppo: chi e' invitato e da chi.
const PENDING_SELECT = {
  createdDate: true,
  user: { select: USER_SELECT },
  invitedBy: { select: USER_SELECT },
} satisfies Prisma.GroupRequestSelect;

type RequestViewRow = Prisma.GroupRequestGetPayload<{ select: typeof REQUEST_VIEW_SELECT }>;

// Errori con un `code` che il frontend traduce (group-requests.error.*), come
// gli INVITE_* dei link.
function failure(statusCode: number, code: string) {
  return { statusCode, code, message: code };
}

/**
 * Richieste di entrare in un gruppo (2026-11-29, doc/InvitiGruppo.md). Un
 * membro invita una persona trovata con la ricerca; lei entra solo se accetta.
 * Il link d'invito (InviteService) resta: serve a chi non ha ancora un account.
 *
 * - Qualsiasi membro invita e annulla (come il resto del gruppo in alpha, vedi
 *   il TODO in GroupService). I membri vedono le richieste aperte.
 * - Al massimo una richiesta aperta per persona e gruppo; nessuna scadenza.
 * - Rifiuto silenzioso: chi ha invitato non riceve niente, la richiesta sparisce.
 *   Si puo' invitare di nuovo; contro chi insiste c'e' "Blocca".
 */
@Injectable()
export class GroupRequestService {
  constructor(
    private prisma: PrismaService,
    private groupService: GroupService,
    private notificationService: NotificationService,
  ) {}

  /**
   * Invita una persona. Idempotente: se la richiesta c'e' gia', non ne crea
   * un'altra e non la notifica di nuovo. Chi ha bloccato chi invita, un account
   * cancellato e un publicId sconosciuto danno lo stesso 400, cosi' chi e'
   * bloccato non lo sa (come per le spese).
   */
  async invite(callerPublicId: string, groupPublicId: string, targetPublicId: string) {
    const { group, userId: meId } = await this.groupService.memberOf(callerPublicId, groupPublicId);
    const target = await this.prisma.user.findUnique({
      where: { publicId: targetPublicId },
      select: { id: true, deletedAt: true },
    });
    if (
      !target ||
      target.deletedAt ||
      (await blockersOf(this.prisma, meId, [target.id])).size > 0
    ) {
      throw new BadRequestException(failure(400, 'GROUP_REQUEST_USER_NOT_FOUND'));
    }
    // Anche chi invita se stesso: e' gia' dentro.
    if (group.usersOnGroup.some((link) => link.userId === target.id)) {
      throw new ConflictException(failure(409, 'GROUP_REQUEST_ALREADY_MEMBER'));
    }

    const created = await this.prisma.$transaction(async (tx) => {
      // skipDuplicates: due inviti quasi simultanei non fanno un 500.
      const { count } = await tx.groupRequest.createMany({
        data: [{ groupId: group.id, userId: target.id, invitedById: meId }],
        skipDuplicates: true,
      });
      if (count > 0) {
        await this.notificationService.notify(tx, [target.id], {
          type: 'GROUP_REQUEST',
          actorId: meId,
          groupId: group.id,
        });
      }
      return count > 0;
    });

    const request = await this.prisma.groupRequest.findUniqueOrThrow({
      where: { groupId_userId: { groupId: group.id, userId: target.id } },
      select: PENDING_SELECT,
    });
    return { ...request, created };
  }

  /** Le richieste aperte del gruppo, per il segmento Membri. */
  async pending(callerPublicId: string, groupPublicId: string) {
    const { group } = await this.groupService.memberOf(callerPublicId, groupPublicId);
    return this.prisma.groupRequest.findMany({
      where: { groupId: group.id },
      orderBy: [{ createdDate: 'asc' }, { id: 'asc' }],
      select: PENDING_SELECT,
    });
  }

  /** Un membro ritira un invito. Idempotente: se non c'e' piu', va bene lo stesso. */
  async cancel(callerPublicId: string, groupPublicId: string, targetPublicId: string) {
    const { group } = await this.groupService.memberOf(callerPublicId, groupPublicId);
    await this.prisma.groupRequest.deleteMany({
      where: { groupId: group.id, user: { publicId: targetPublicId } },
    });
  }

  /** Le richieste ricevute dal chiamante, la piu' recente prima (tab Gruppi, "Richieste"). */
  async mine(callerPublicId: string) {
    const rows = await this.prisma.groupRequest.findMany({
      where: { user: { publicId: callerPublicId } },
      orderBy: [{ createdDate: 'desc' }, { id: 'desc' }],
      select: REQUEST_VIEW_SELECT,
    });
    return rows.map((row) => this.toView(row));
  }

  /**
   * La richiesta del chiamante per un gruppo, per la pagina "Invito al gruppo".
   * Risponde sempre 200: `request` null vuol dire che non c'e' (mai stata,
   * annullata, gia' rifiutata o accettata), e `alreadyMember` dice se il
   * chiamante e' gia' dentro. Un gruppo che non esiste risponde come uno senza
   * richiesta: chi non e' invitato non scopre niente.
   */
  async one(callerPublicId: string, groupPublicId: string) {
    const me = await this.me(callerPublicId);
    const group = await this.prisma.group.findUnique({
      where: { publicId: groupPublicId },
      select: { id: true, usersOnGroup: { where: { userId: me.id }, select: { id: true } } },
    });
    if (!group) {
      return { request: null, alreadyMember: false };
    }
    if (group.usersOnGroup.length > 0) {
      return { request: null, alreadyMember: true };
    }
    const row = await this.prisma.groupRequest.findUnique({
      where: { groupId_userId: { groupId: group.id, userId: me.id } },
      select: REQUEST_VIEW_SELECT,
    });
    return { request: row ? this.toView(row) : null, alreadyMember: false };
  }

  /**
   * Accetta: la richiesta sparisce e il chiamante diventa membro. Come per il
   * link, lo sanno tutti i membri (GROUP_JOINED): chi entra vede tutto lo
   * storico. Chi e' gia' membro (entrato col link nel frattempo) riceve lo
   * stesso il gruppo.
   */
  async accept(callerPublicId: string, groupPublicId: string) {
    const me = await this.me(callerPublicId);
    const group = await this.prisma.group.findUnique({
      where: { publicId: groupPublicId },
      select: { id: true, publicId: true, usersOnGroup: { select: { userId: true } } },
    });
    if (!group) {
      throw new NotFoundException(failure(404, 'GROUP_REQUEST_NOT_FOUND'));
    }
    const memberIds = group.usersOnGroup.map((link) => link.userId);

    const joined = await this.prisma.$transaction(async (tx) => {
      const { count: requests } = await tx.groupRequest.deleteMany({
        where: { groupId: group.id, userId: me.id },
      });
      if (memberIds.includes(me.id)) {
        return false;
      }
      if (requests === 0) {
        throw new NotFoundException(failure(404, 'GROUP_REQUEST_NOT_FOUND'));
      }
      const { count } = await tx.userOnGroup.createMany({
        data: [{ groupId: group.id, userId: me.id }],
        skipDuplicates: true,
      });
      // Se era stato tolto dal gruppo, l'invito accettato lo riammette: da qui
      // in poi rientra anche col link.
      await tx.groupBan.deleteMany({ where: { groupId: group.id, userId: me.id } });
      if (count > 0) {
        await this.notificationService.notify(tx, memberIds, {
          type: 'GROUP_JOINED',
          actorId: me.id,
          groupId: group.id,
        });
      }
      return count > 0;
    });
    return { groupPublicId: group.publicId, joined };
  }

  /** Rifiuta, senza dirlo a nessuno. Idempotente. */
  async decline(callerPublicId: string, groupPublicId: string) {
    await this.prisma.groupRequest.deleteMany({
      where: { user: { publicId: callerPublicId }, group: { publicId: groupPublicId } },
    });
  }

  private async me(callerPublicId: string) {
    const me = await this.prisma.user.findUnique({
      where: { publicId: callerPublicId },
      select: { id: true },
    });
    if (!me) {
      throw new NotFoundException('Utente non trovato');
    }
    return me;
  }

  private toView(row: RequestViewRow) {
    return {
      group: { publicId: row.group.publicId, name: row.group.name },
      memberCount: row.group._count.usersOnGroup,
      invitedBy: row.invitedBy,
      createdDate: row.createdDate,
    };
  }
}
