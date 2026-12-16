import { Component, inject, input } from '@angular/core';
import { DatePipe } from '@angular/common';
import { IonItem, IonLabel, IonList, IonListHeader } from '@ionic/angular/standalone';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ChangedCategory, ChangedGroup, ExpenseChange } from '../../models/expense-change.model';
import { MoneyPipe } from '../../pipes/money.pipe';
import { UserNamePipe } from '../../pipes/user-name.pipe';
import { AuthService } from '../../services/auth.service';
import { formatDay } from '../../utils/date';
import { initialOf } from '../../utils/initial';

// Storico delle modifiche di una spesa, dalla piu' recente: chi, quando e cosa
// e' cambiato. Presentazionale: lo carica il dettaglio della spesa. Senza
// modifiche non mostra niente (chi ha creato la spesa lo dice gia' il dettaglio).
@Component({
  selector: 'app-expense-history',
  templateUrl: './expense-history.component.html',
  styleUrls: ['./expense-history.component.scss'],
  standalone: true,
  imports: [DatePipe, IonItem, IonLabel, IonList, IonListHeader, MoneyPipe, TranslatePipe, UserNamePipe],
})
export class ExpenseHistoryComponent {
  private translate = inject(TranslateService);
  private authService = inject(AuthService);

  readonly history = input.required<readonly ExpenseChange[]>();
  readonly currency = input('EUR');

  mePublicId = this.authService.currentUser()?.publicId ?? '';
  initial = initialOf;
  formatDay = formatDay;

  groupName(group: ChangedGroup | null): string {
    if (!group) {
      return this.translate.instant('expense-history.no-group');
    }
    return group.name ?? this.translate.instant('expense-history.other-group');
  }

  categoryName(category: ChangedCategory | null): string {
    if (!category) {
      return this.translate.instant('expense-history.no-category');
    }
    if (category.slug) {
      return this.translate.instant(`categories.${category.slug}`);
    }
    return category.name ?? this.translate.instant('expense-history.deleted-category');
  }
}
