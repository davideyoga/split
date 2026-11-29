import { Component, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  IonBadge,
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
  NavController,
} from '@ionic/angular/standalone';
import { TranslatePipe } from '@ngx-translate/core';
import { addIcons } from 'ionicons';
import { add, chevronForward, peopleOutline } from 'ionicons/icons';

import { LoadingSkeletonComponent } from '../../../components/loading-skeleton/loading-skeleton.component';
import { NotificationBellComponent } from '../../../components/notification-bell/notification-bell.component';
import { ProfileButtonComponent } from '../../../components/profile-button/profile-button.component';
import { Group } from '../../../models/group.model';
import { GroupRequest } from '../../../models/group-request.model';
import { UserNamePipe } from '../../../pipes/user-name.pipe';
import { AuthService } from '../../../services/auth.service';
import { NotificationService } from '../../../services/notification.service';
import { GroupRequestService } from '../../../services/group-request.service';
import { GroupService } from '../../../services/group.service';
import { NewGroupModal } from '../new-group/new-group.modal';

type GroupsSegment = 'mine' | 'requests';

// Tab Gruppi, due segmenti (2026-11-29): "I miei gruppi" (il primo, con la
// creazione in una modale aperta dal FAB o dall'empty state) e "Richieste",
// gli inviti ricevuti, che si aprono nella pagina "Invito al gruppo".
// ?segment=requests apre il secondo (ci torna chi ha appena rifiutato).
@Component({
  selector: 'app-group-list',
  templateUrl: './group-list.html',
  standalone: true,
  imports: [
    RouterLink,
    IonBadge,
    TranslatePipe,
    UserNamePipe,
    LoadingSkeletonComponent,
    NotificationBellComponent,
    ProfileButtonComponent,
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
export class GroupList {
  private modalCtrl = inject(ModalController);
  private navCtrl = inject(NavController);
  private groupService = inject(GroupService);
  private authService = inject(AuthService);
  private notificationService = inject(NotificationService);
  private groupRequestService = inject(GroupRequestService);

  segment: GroupsSegment = 'mine';

  groups: Group[] = [];
  loadError = false;
  loaded = false;

  requests: GroupRequest[] = [];
  requestsError = false;
  requestsLoaded = false;

  constructor() {
    addIcons({ add, 'chevron-forward': chevronForward, 'people-outline': peopleOutline });
    // L'observable e non lo snapshot: la pagina resta montata nella tab, e
    // tornandoci con ?segment=requests Ionic aggiorna i parametri della stessa
    // istanza. Senza il parametro (tocco sulla tab) il segmento non cambia.
    inject(ActivatedRoute)
      .queryParamMap.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((params) => {
        const segment = params.get('segment');
        if (segment === 'mine' || segment === 'requests') {
          this.segment = segment;
        }
      });
  }

  onSegmentChange(event: Event) {
    const value = (event as CustomEvent<{ value?: GroupsSegment }>).detail.value;
    this.segment = value ?? 'mine';
  }

  membersKey(count: number): string {
    return count === 1 ? 'join.members-one' : 'join.members-many';
  }

  // Gli altri membri del gruppo, per il sottotitolo della riga ('' se ci sono
  // solo io).
  otherMembers(group: Group): string {
    const me = this.authService.currentUser()?.publicId;
    return group.members
      .filter((member) => member.publicId !== me)
      .map((member) => member.nickName)
      .join(', ');
  }

  // Non ngOnInit: la pagina resta montata nella tab, e un gruppo puo' sparire
  // altrove (es. togliendo se stessi da group-settings, che torna qui).
  ionViewWillEnter() {
    this.loadGroups();
    this.loadRequests();
    this.notificationService.refreshCount();
  }

  loadGroups(onDone?: () => void) {
    this.loadError = false;
    this.groupService.getMyGroups().subscribe({
      next: (groups) => {
        this.groups = groups;
        this.loaded = true;
        onDone?.();
      },
      error: () => {
        this.loadError = true;
        onDone?.();
      },
    });
  }

  // Le richieste si caricano sempre, anche col primo segmento: il loro numero
  // sta sull'etichetta di "Richieste".
  loadRequests(onDone?: () => void) {
    this.requestsError = false;
    this.groupRequestService.mine().subscribe({
      next: (requests) => {
        this.requests = requests;
        this.requestsLoaded = true;
        onDone?.();
      },
      error: () => {
        this.requestsError = true;
        onDone?.();
      },
    });
  }

  // Ricarica gruppi e richieste; lo spinner si chiude quando ci sono entrambi.
  refresh(event: Event) {
    let pending = 2;
    const done = () => {
      if (--pending === 0) {
        (event.target as HTMLIonRefresherElement).complete();
      }
    };
    this.loadGroups(done);
    this.loadRequests(done);
  }

  async openNewGroup() {
    const modal = await this.modalCtrl.create({ component: NewGroupModal });
    await modal.present();

    // Appena creato il gruppo ha solo te: si apre sui Membri, dove c'e' il
    // link d'invito.
    const { data, role } = await modal.onWillDismiss<Group>();
    if (role === 'created' && data) {
      this.navCtrl.navigateForward(['/tabs/groups', data.publicId], {
        queryParams: { segment: 'members' },
      });
    }
  }
}
