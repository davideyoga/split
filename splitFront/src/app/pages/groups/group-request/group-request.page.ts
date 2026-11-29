import { Component, inject } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonNote,
  IonSpinner,
  IonTitle,
  IonToolbar,
  NavController,
  ToastController,
} from '@ionic/angular/standalone';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { addIcons } from 'ionicons';
import { peopleOutline } from 'ionicons/icons';

import { GroupRequest } from '../../../models/group-request.model';
import { UserNamePipe } from '../../../pipes/user-name.pipe';
import { GroupRequestService } from '../../../services/group-request.service';

/**
 * "Invito al gruppo" (2026-11-29): un membro ti ha invitato, e qui accetti o
 * rifiuti. Ci si arriva dalla notifica (campanella o push) e dalla lista
 * Richieste della tab Gruppi. La rotta porta il gruppo, non la richiesta: la
 * stessa notifica, toccata dopo aver risposto, dice che l'invito non c'e' piu'
 * o apre il gruppo.
 */
@Component({
  selector: 'app-group-request',
  templateUrl: './group-request.page.html',
  styleUrls: ['./group-request.page.scss'],
  standalone: true,
  imports: [
    TranslatePipe,
    UserNamePipe,
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonIcon,
    IonNote,
    IonSpinner,
    IonTitle,
    IonToolbar,
  ],
})
export class GroupRequestPage {
  private route = inject(ActivatedRoute);
  private navCtrl = inject(NavController);
  private toastCtrl = inject(ToastController);
  private translate = inject(TranslateService);
  private groupRequestService = inject(GroupRequestService);

  groupPublicId = '';
  request: GroupRequest | null = null;
  alreadyMember = false;
  loaded = false;
  loadError = false;
  answering = false;

  constructor() {
    addIcons({ 'people-outline': peopleOutline });
  }

  // Non ngOnInit: chi torna qui dopo aver risposto altrove deve vedere lo
  // stato attuale.
  ionViewWillEnter() {
    this.groupPublicId = this.route.snapshot.paramMap.get('groupPublicId') ?? '';
    this.load();
  }

  load() {
    this.loaded = false;
    this.loadError = false;
    this.answering = false;
    this.groupRequestService.get(this.groupPublicId).subscribe({
      next: ({ request, alreadyMember }) => {
        this.request = request;
        this.alreadyMember = alreadyMember;
        this.loaded = true;
      },
      error: () => {
        this.loadError = true;
        this.loaded = true;
      },
    });
  }

  membersKey(count: number): string {
    return count === 1 ? 'join.members-one' : 'join.members-many';
  }

  accept() {
    if (!this.request || this.answering) {
      return;
    }
    const groupName = this.request.group.name;
    this.answering = true;
    this.groupRequestService.accept(this.groupPublicId).subscribe({
      next: async ({ groupPublicId }) => {
        await this.showToast(this.translate.instant('group-requests.accepted', { group: groupName }), 'success');
        // Root: dal gruppo la freccia torna alla lista, non a questa pagina.
        this.navCtrl.navigateRoot(['/tabs/groups', groupPublicId]);
      },
      error: (error: HttpErrorResponse) => this.answerFailed(error),
    });
  }

  decline() {
    if (!this.request || this.answering) {
      return;
    }
    this.answering = true;
    this.groupRequestService.decline(this.groupPublicId).subscribe({
      next: async () => {
        await this.showToast(this.translate.instant('group-requests.declined'));
        this.navCtrl.navigateBack(['/tabs/groups'], { queryParams: { segment: 'requests' } });
      },
      error: (error: HttpErrorResponse) => this.answerFailed(error),
    });
  }

  openGroup() {
    this.navCtrl.navigateRoot(['/tabs/groups', this.groupPublicId]);
  }

  // 404 = la richiesta e' sparita nel frattempo (annullata da un membro): si
  // mostra lo stato vero invece di un errore generico.
  private async answerFailed(error: HttpErrorResponse) {
    this.answering = false;
    if (error.status === 404) {
      this.load();
      return;
    }
    // Un 401 lo gestisce l'interceptor (login e ritorno qui).
    if (error.status !== 401) {
      await this.showToast(this.translate.instant('group-requests.answer-error'), 'danger');
    }
  }

  private async showToast(message: string, color?: 'success' | 'danger') {
    const toast = await this.toastCtrl.create({ message, duration: 2000, position: 'bottom', color });
    await toast.present();
  }
}
