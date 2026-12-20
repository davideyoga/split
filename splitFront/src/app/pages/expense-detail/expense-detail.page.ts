import { Component, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute } from '@angular/router';
import {
  ActionSheetController,
  AlertController,
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonNote,
  IonTitle,
  IonToolbar,
  ModalController,
  NavController,
  ToastController,
} from '@ionic/angular/standalone';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { addIcons } from 'ionicons';
import { createOutline, receiptOutline, trashOutline } from 'ionicons/icons';

import { ExpenseHistoryComponent } from '../../components/expense-history/expense-history.component';
import { CATEGORY_ICONS, isSmartSplit } from '../../models/category.model';
import { ExpenseChange } from '../../models/expense-change.model';
import { User } from '../../models/user.model';
import { AuthService } from '../../services/auth.service';
import { UserService } from '../../services/user.service';
import { ExpenseListItem, ExpenseService } from '../../services/expense.service';
import { AmountPipe } from '../../pipes/amount.pipe';
import { initialOf } from '../../utils/initial';
import { ExpenseFormModal } from '../expense-form/expense-form.modal';
import { UserNamePipe } from '../../pipes/user-name.pipe';
import { isDeletedNickname } from '../../utils/nickname';

// Dettaglio di una spesa. Stessa pagina su due rotte, cosi' resta nella tab da
// cui e' stata aperta:
//   /tabs/activity/expense/:expensePublicId            -> back verso Attivita'
//   /tabs/groups/:publicId/expense/:expensePublicId    -> back verso il gruppo
// Modifica (ExpenseFormModal con `expense`) ed eliminazione sono mostrate solo
// ai contributori, gli stessi a cui il backend le permette: un membro del
// gruppo senza quota vede la spesa in sola lettura.
@Component({
  selector: 'app-expense-detail',
  templateUrl: './expense-detail.page.html',
  styleUrls: ['./expense-detail.page.scss'],
  standalone: true,
  imports: [
    UserNamePipe,
    AmountPipe,
    CommonModule,
    ExpenseHistoryComponent,
    TranslatePipe,
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonListHeader,
    IonNote,
    IonTitle,
    IonToolbar,
  ],
})
export class ExpenseDetailPage implements OnInit {
  private route = inject(ActivatedRoute);
  private actionSheetCtrl = inject(ActionSheetController);
  private alertCtrl = inject(AlertController);
  private userService = inject(UserService);
  private modalCtrl = inject(ModalController);
  private navCtrl = inject(NavController);
  private toastCtrl = inject(ToastController);
  private translate = inject(TranslateService);
  private expenseService = inject(ExpenseService);
  private authService = inject(AuthService);

  expense: ExpenseListItem | null = null;
  loadError = false;
  notFound = false;
  history: ExpenseChange[] = [];
  historyError = false;

  groupPublicId = '';
  backHref = '/tabs/activity';
  mePublicId = this.authService.currentUser()?.publicId ?? '';
  initial = initialOf;
  canEdit = false;
  deleting = false;
  isSmartSplit = isSmartSplit;

  constructor() {
    // Le icone delle categorie arrivano dal DB: vanno registrate tutte.
    addIcons({
      'create-outline': createOutline,
      'trash-outline': trashOutline,
      ...CATEGORY_ICONS,
      'receipt-outline': receiptOutline,
    });
  }

  ngOnInit() {
    const params = this.route.snapshot.paramMap;
    this.groupPublicId = params.get('publicId') ?? '';
    if (this.groupPublicId) {
      this.backHref = `/tabs/groups/${this.groupPublicId}`;
    }
    this.loadExpense(params.get('expensePublicId') ?? '');
  }

  private loadExpense(publicId: string) {
    this.expenseService.get(publicId).subscribe({
      next: (expense) => {
        this.setExpense(expense);
        this.loadHistory(publicId);
      },
      // 404 = eliminata (o link sbagliato), 403 = non piu' visibile a me
      // (es. tolto dalla spesa da un'altra modifica): per l'utente e' lo stesso.
      error: (err: HttpErrorResponse) => {
        if (err.status === 404 || err.status === 403) {
          this.notFound = true;
        } else {
          this.loadError = true;
        }
      },
    });
  }

  // A parte dalla spesa: se non arriva, il dettaglio resta comunque leggibile.
  private loadHistory(publicId: string) {
    this.historyError = false;
    this.expenseService.history(publicId).subscribe({
      next: (history) => (this.history = history),
      error: () => (this.historyError = true),
    });
  }

  private setExpense(expense: ExpenseListItem) {
    this.expense = expense;
    this.canEdit = expense.expenseContributions.some(
      (c) => c.user.publicId === this.mePublicId,
    );
  }

  async edit() {
    if (!this.expense) {
      return;
    }
    const modal = await this.modalCtrl.create({
      component: ExpenseFormModal,
      componentProps: { expense: this.expense },
    });
    await modal.present();

    // La modale restituisce la spesa aggiornata dal PATCH: si ricarica solo lo
    // storico, che ha una riga in piu'.
    // Le liste sotto si aggiornano da sole al ritorno (ionViewWillEnter).
    const { data, role } = await modal.onWillDismiss<ExpenseListItem>();
    if (role === 'updated' && data) {
      this.setExpense(data);
      this.loadHistory(data.publicId);
    }
  }

  async confirmDelete() {
    const alert = await this.alertCtrl.create({
      header: this.translate.instant('expense-detail.delete-confirm'),
      // Eliminare una sola spesa della divisione intelligente sposta il netto
      // di chi ci e' coinvolto: l'avviso lo dice.
      message: this.translate.instant(
        isSmartSplit(this.expense)
          ? 'expense-detail.delete-smart-split-message'
          : 'expense-detail.delete-confirm-message',
      ),
      buttons: [
        { text: this.translate.instant('expense-detail.cancel'), role: 'cancel' },
        { text: this.translate.instant('expense-detail.delete'), role: 'destructive' },
      ],
    });
    await alert.present();

    // Si aspetta la chiusura dell'alert invece di usare `handler`: Ionic
    // esegue gli handler dei bottoni fuori dalla zona di Angular, quindi quello
    // che cambia dopo (liste ricaricate, errori) non verrebbe ridisegnato.
    const { role } = await alert.onWillDismiss();
    if (role === 'destructive') {
      this.deleteExpense();
    }
  }

  private deleteExpense() {
    if (!this.expense || this.deleting) {
      return;
    }
    this.deleting = true;
    this.expenseService.remove(this.expense.publicId).subscribe({
      next: async () => {
        await this.presentToast('expense-detail.deleted', 'success');
        this.navCtrl.navigateBack(this.backHref);
      },
      error: async (err: HttpErrorResponse) => {
        this.deleting = false;
        await this.presentToast(
          err.error?.code === 'EXPENSE_LOCKED' ? 'expense-detail.locked' : 'expense-detail.delete-error',
          'danger',
        );
      },
    });
  }

  // Toccando un altro partecipante: "Blocca" (2026-11-07). Come per gli
  // alert, niente `handler`: si legge il ruolo alla chiusura.
  // Ne' se stessi ne' un account cancellato, che non si puo' bloccare.
  canAct(person: User): boolean {
    return person.publicId !== this.mePublicId && !isDeletedNickname(person.nickName);
  }

  async openPersonActions(person: User) {
    if (!this.canAct(person)) {
      return;
    }
    const sheet = await this.actionSheetCtrl.create({
      header: person.nickName,
      subHeader: this.translate.instant('block.explain'),
      buttons: [
        { text: this.translate.instant('block.block-name', { name: person.nickName }), role: 'destructive' },
        { text: this.translate.instant('expense-detail.cancel'), role: 'cancel' },
      ],
    });
    await sheet.present();
    const { role } = await sheet.onWillDismiss();
    if (role === 'destructive') {
      this.userService.block(person.publicId).subscribe({
        next: () => this.presentToast('block.blocked', 'success', { name: person.nickName }),
        error: () => this.presentToast('block.error', 'danger'),
      });
    }
  }

  private async presentToast(
    messageKey: string,
    color: 'success' | 'danger',
    params: Record<string, string> = {},
  ) {
    const toast = await this.toastCtrl.create({
      message: this.translate.instant(messageKey, params),
      duration: 2000,
      position: 'bottom',
      color,
    });
    await toast.present();
  }
}
