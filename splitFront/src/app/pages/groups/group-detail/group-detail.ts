import { Component, inject, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  AlertController,
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonFab,
  IonFabButton,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonRefresher,
  IonRefresherContent,
  IonSegment,
  IonSegmentButton,
  IonTitle,
  IonToolbar,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { addIcons } from 'ionicons';
import {
  add,
  chevronForward,
  closeCircleOutline,
  ellipsisVertical,
  personAddOutline,
  settingsOutline,
  sparklesOutline,
} from 'ionicons/icons';

import { GroupInviteComponent } from '../../../components/group-invite/group-invite.component';
import { ExpenseBalancesComponent } from '../../../components/expense-balances/expense-balances.component';
import { GroupExpensesComponent } from '../../../components/group-expenses/group-expenses.component';
import { LoadingSkeletonComponent } from '../../../components/loading-skeleton/loading-skeleton.component';
import {
  ParticipantSelection,
  SelectParticipantComponent,
} from '../../../components/select-participant/select-participant.component';
import { SmartSplitModal } from '../../../components/smart-split/smart-split.modal';
import { ExpenseFormModal } from '../../expense-form/expense-form.modal';
import { Group } from '../../../models/group.model';
import { PendingGroupRequest } from '../../../models/group-request.model';
import { User } from '../../../models/user.model';
import { initialOf } from '../../../utils/initial';
import { AuthService } from '../../../services/auth.service';
import { ExpenseListItem } from '../../../services/expense.service';
import { GroupRequestService } from '../../../services/group-request.service';
import { GroupService } from '../../../services/group.service';

type GroupSegment = 'expenses' | 'balances' | 'members';

// Dettaglio gruppo come contenitore a segmenti (Spese / Saldi / Membri).
// Rinomina e rimozione dei membri stanno in group-settings (⋮ nell'header).
// Dai Membri si invitano persone con la ricerca (entrano solo se accettano,
// 2026-11-29) o col link d'invito.
@Component({
  selector: 'app-group-detail',
  templateUrl: './group-detail.html',
  styleUrls: ['./group-detail.scss'],
  standalone: true,
  imports: [
    GroupInviteComponent,
    CommonModule,
    RouterLink,
    TranslatePipe,
    ExpenseBalancesComponent,
    GroupExpensesComponent,
    LoadingSkeletonComponent,
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonFab,
    IonFabButton,
    IonHeader,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonRefresher,
    IonRefresherContent,
    IonSegment,
    IonSegmentButton,
    IonTitle,
    IonToolbar,
  ],
})
export class GroupDetail implements OnInit {
  private route = inject(ActivatedRoute);
  private modalCtrl = inject(ModalController);
  private authService = inject(AuthService);
  private groupService = inject(GroupService);
  private groupRequestService = inject(GroupRequestService);
  private alertCtrl = inject(AlertController);
  private toastCtrl = inject(ToastController);
  private translate = inject(TranslateService);

  group: Group | null = null;
  // Gli inviti fatti con la ricerca che aspettano una risposta.
  pendingRequests: PendingGroupRequest[] = [];
  // Popolata da `app-group-expenses`, che le carica gia' per la sua lista.
  groupExpenses: ExpenseListItem[] = [];
  loadError = false;
  segment: GroupSegment = 'expenses';

  publicId = '';
  mePublicId = this.authService.currentUser()?.publicId ?? '';
  initial = initialOf;

  // Serve per ricaricare la lista dopo aver creato una spesa dalla modale.
  @ViewChild(GroupExpensesComponent) private expensesList?: GroupExpensesComponent;

  constructor() {
    addIcons({
      add,
      'chevron-forward': chevronForward,
      'close-circle-outline': closeCircleOutline,
      'ellipsis-vertical': ellipsisVertical,
      'person-add-outline': personAddOutline,
      'settings-outline': settingsOutline,
      'sparkles-outline': sparklesOutline,
    });
  }

  ngOnInit() {
    this.publicId = this.route.snapshot.paramMap.get('publicId') ?? '';
    // ?segment=members: un gruppo appena creato si apre dove si invita.
    const segment = this.route.snapshot.queryParamMap.get('segment');
    if (segment === 'expenses' || segment === 'balances' || segment === 'members') {
      this.segment = segment;
    }
  }

  // Non ngOnInit: tornando indietro da group-settings la pagina e' ancora
  // montata, e nome/membri potrebbero essere cambiati.
  ionViewWillEnter() {
    this.loadGroup();
  }

  loadGroup(onDone?: () => void) {
    this.loadError = false;
    this.loadPendingRequests();
    this.groupService.getGroup(this.publicId).subscribe({
      next: (group) => {
        this.group = group;
        onDone?.();
      },
      error: () => {
        this.loadError = true;
        onDone?.();
      },
    });
  }

  // Ricarica gruppo e spese (che alimentano anche il segmento Saldi); lo
  // spinner si chiude quando sono arrivati entrambi.
  refresh(event: Event) {
    let pending = 2;
    const done = () => {
      if (--pending === 0) {
        (event.target as HTMLIonRefresherElement).complete();
      }
    };
    this.loadGroup(done);
    if (this.expensesList) {
      this.expensesList.loadExpenses(done);
    } else {
      done();
    }
  }

  // Se non arrivano, il segmento Membri mostra solo i membri: gli inviti
  // aperti non sono indispensabili per usare il gruppo.
  loadPendingRequests() {
    this.groupRequestService.pending(this.publicId).subscribe({
      next: (requests) => (this.pendingRequests = requests),
      error: () => undefined,
    });
  }

  // "Aggiungi membri": la stessa ricerca della nuova spesa, solo persone.
  // La persona scelta riceve una richiesta, ed entra solo se accetta.
  async addMembers() {
    if (!this.group) {
      return;
    }
    const modal = await this.modalCtrl.create({
      component: SelectParticipantComponent,
      componentProps: {
        allowGroups: false,
        titleKey: 'groups.add-member-title',
        excludePublicIds: [
          ...this.group.members.map((member) => member.publicId),
          ...this.pendingRequests.map((request) => request.user.publicId),
        ],
      },
    });
    await modal.present();

    const { data, role } = await modal.onWillDismiss<ParticipantSelection>();
    if (role === 'selected' && data?.user) {
      this.invite(data.user);
    }
  }

  private invite(user: User) {
    this.groupRequestService.invite(this.publicId, user.publicId).subscribe({
      next: (result) => {
        this.showToast(
          this.translate.instant(result.created ? 'groups.request-sent' : 'groups.request-already-sent', {
            name: user.nickName,
          }),
          result.created ? 'success' : undefined,
        );
        this.loadPendingRequests();
      },
      error: (error: HttpErrorResponse) => {
        const code = error.error?.code;
        const key =
          code === 'GROUP_REQUEST_ALREADY_MEMBER'
            ? 'groups.request-error-member'
            : code === 'GROUP_REQUEST_USER_NOT_FOUND'
              ? 'groups.request-error-user'
              : 'groups.request-error';
        this.showToast(this.translate.instant(key, { name: user.nickName }), 'danger');
      },
    });
  }

  // Ritira un invito, dopo una conferma. I pulsanti dell'alert hanno solo un
  // `role`: gli handler girano fuori dalla zona di Angular (vedi CLAUDE.md).
  async cancelRequest(request: PendingGroupRequest) {
    const name = request.user.nickName;
    const alert = await this.alertCtrl.create({
      header: this.translate.instant('groups.cancel-request-confirm', { name }),
      message: this.translate.instant('groups.cancel-request-message'),
      buttons: [
        { text: this.translate.instant('groups.keep-request'), role: 'cancel' },
        { text: this.translate.instant('groups.cancel-request-ok'), role: 'destructive' },
      ],
    });
    await alert.present();
    const { role } = await alert.onWillDismiss();
    if (role !== 'destructive') {
      return;
    }
    this.groupRequestService.cancel(this.publicId, request.user.publicId).subscribe({
      next: () => {
        this.showToast(this.translate.instant('groups.request-cancelled'));
        this.loadPendingRequests();
      },
      error: () => this.showToast(this.translate.instant('groups.cancel-request-error'), 'danger'),
    });
  }

  private async showToast(message: string, color?: 'success' | 'danger') {
    const toast = await this.toastCtrl.create({ message, duration: 2000, position: 'bottom', color });
    await toast.present();
  }

  onSegmentChange(event: Event) {
    const value = (event as CustomEvent<{ value?: GroupSegment }>).detail.value;
    this.segment = value ?? 'expenses';
  }

  // Nuova spesa con il gruppo gia' selezionato: dal dettaglio gruppo e' 1 tap.
  async openExpenseForm() {
    if (!this.group) {
      return;
    }
    const modal = await this.modalCtrl.create({
      component: ExpenseFormModal,
      componentProps: { group: this.group },
    });
    await modal.present();

    const { role } = await modal.onWillDismiss();
    if (role === 'created') {
      this.expensesList?.loadExpenses();
    }
  }

  // Divisione intelligente: la modale crea le spese di compensazione, qui si
  // ricarica solo la lista (che alimenta anche i saldi).
  async openSmartSplit() {
    if (!this.group) {
      return;
    }
    const modal = await this.modalCtrl.create({
      component: SmartSplitModal,
      componentProps: { group: this.group },
    });
    await modal.present();

    const { role } = await modal.onWillDismiss();
    if (role === 'applied') {
      this.expensesList?.loadExpenses();
    }
  }
}
