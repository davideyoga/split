import { User } from './user.model';

// Una modifica di una spesa, da GET /api/expense/:publicId/history. Solo i
// campi cambiati, importi in centesimi (splitBack/src/app/expense/expense-history.ts).
export interface ExpenseChange {
  publicId: string;
  createdDate: string;
  actor: User;
  changes: {
    amountCents?: { from: number; to: number };
    // Solo che e' cambiata: il testo di prima non si conserva.
    description?: true;
    // 'YYYY-MM-DD'.
    day?: { from: string; to: string };
    paidBy?: { from: User; to: User };
    group?: { from: ChangedGroup | null; to: ChangedGroup | null };
    category?: { from: ChangedCategory | null; to: ChangedCategory | null };
    added?: { user: User; cents: number }[];
    removed?: { user: User; cents: number }[];
    shares?: { user: User; from: number; to: number }[];
  };
}

// `name` null: un gruppo cancellato, o di cui non faccio parte.
export interface ChangedGroup {
  name: string | null;
}

// Preconfigurata (`slug`) o personale (`name`); nessuno dei due se e' stata
// cancellata con l'account di chi l'aveva creata.
export interface ChangedCategory {
  slug: string | null;
  name: string | null;
}
