/**
 * Il piano della divisione intelligente, calcolato dal server per controllare
 * le spese di compensazione che arrivano a POST /api/expense/batch (2026-12-17).
 *
 * Seconda copia di `planRebalance` di splitFront/src/app/utils/simplify.ts,
 * con gli utenti ridotti al loro publicId: si cambiano insieme.
 * smart-split-plan.spec.ts confronta le due copie su casi a caso.
 *
 * Perche' il server lo ricalcola: le spese di compensazione non notificano
 * nessuno alla creazione e non hanno descrizione. Prima il server le creava
 * come arrivavano, quindi un membro poteva spostare un debito su un altro
 * senza che questi lo sapesse. Ora passano solo se coincidono col piano, che
 * lascia invariato il netto di ognuno.
 */

// Una spesa del gruppo: chi l'ha pagata e la quota di ognuno, in centesimi.
export interface PlanExpenseInput {
  payerId: string;
  shares: readonly { userId: string; cents: number }[];
}

// Una spesa di compensazione: pagata da `payerId` (quota 0), con le quote
// (> 0) di chi deve, per publicId.
export interface PlannedExpense {
  payerId: string;
  shares: Map<string, number>;
}

interface Debt {
  from: string;
  to: string;
  cents: number;
}

// Le spese di compensazione che servono, ordinate per pagatore. Vuoto se non
// c'e' niente da semplificare.
export function planRebalance(expenses: readonly PlanExpenseInput[]): PlannedExpense[] {
  const current = groupDebts(expenses);
  const simplified = simplifyDebts(current);
  if (simplified.length >= current.length) {
    return [];
  }

  const delta = new Map<string, number>();
  for (const debt of simplified) {
    addToPair(delta, debt.from, debt.to, debt.cents);
  }
  for (const debt of current) {
    addToPair(delta, debt.from, debt.to, -debt.cents);
  }

  const byPayer = new Map<string, PlannedExpense>();
  for (const debt of pairsToDebts(delta)) {
    let expense = byPayer.get(debt.to);
    if (!expense) {
      expense = { payerId: debt.to, shares: new Map() };
      byPayer.set(debt.to, expense);
    }
    expense.shares.set(debt.from, debt.cents);
  }
  return [...byPayer.values()].sort((a, b) => compareIds(a.payerId, b.payerId));
}

// `true` se `submitted` e' esattamente `planned`: stessi pagatori, e per ognuno
// le stesse persone con le stesse quote. Le quote a 0 di `submitted` non
// contano (il backend vuole una quota per ogni contributore, anche 0).
export function samePlan(planned: readonly PlannedExpense[], submitted: readonly PlannedExpense[]): boolean {
  if (planned.length !== submitted.length) {
    return false;
  }
  const byPayer = new Map(planned.map((expense) => [expense.payerId, expense.shares]));
  const seen = new Set<string>();
  for (const expense of submitted) {
    const expected = byPayer.get(expense.payerId);
    if (!expected || seen.has(expense.payerId)) {
      return false;
    }
    seen.add(expense.payerId);
    const nonZero = [...expense.shares].filter(([, cents]) => cents !== 0);
    if (nonZero.length !== expected.size) {
      return false;
    }
    if (nonZero.some(([userId, cents]) => expected.get(userId) !== cents)) {
      return false;
    }
  }
  return true;
}

// Debiti a coppie di tutto il gruppo, al netto delle due direzioni.
function groupDebts(expenses: readonly PlanExpenseInput[]): Debt[] {
  const pairs = new Map<string, number>();
  for (const expense of expenses) {
    for (const { userId, cents } of expense.shares) {
      if (userId !== expense.payerId) {
        addToPair(pairs, userId, expense.payerId, cents);
      }
    }
  }
  return pairsToDebts(pairs);
}

// Il minimo di pagamenti che lascia a ognuno il suo netto: prima gli importi
// identici, poi il debitore piu' grande paga il creditore piu' grande.
function simplifyDebts(debts: readonly Debt[]): Debt[] {
  const nets = new Map<string, number>();
  for (const debt of debts) {
    nets.set(debt.from, (nets.get(debt.from) ?? 0) - debt.cents);
    nets.set(debt.to, (nets.get(debt.to) ?? 0) + debt.cents);
  }

  type Side = { id: string; cents: number };
  const debtors: Side[] = [...nets].filter(([, c]) => c < 0).map(([id, c]) => ({ id, cents: -c }));
  const creditors: Side[] = [...nets].filter(([, c]) => c > 0).map(([id, c]) => ({ id, cents: c }));
  const byAmount = (a: Side, b: Side) => b.cents - a.cents || compareIds(a.id, b.id);

  const result: Debt[] = [];
  debtors.sort(byAmount);
  creditors.sort(byAmount);
  for (const debtor of debtors) {
    const match = creditors.find((c) => c.cents > 0 && c.cents === debtor.cents);
    if (match) {
      result.push({ from: debtor.id, to: match.id, cents: debtor.cents });
      match.cents = 0;
      debtor.cents = 0;
    }
  }

  for (;;) {
    const debtor = debtors.filter((d) => d.cents > 0).sort(byAmount)[0];
    const creditor = creditors.filter((c) => c.cents > 0).sort(byAmount)[0];
    if (!debtor || !creditor) {
      break;
    }
    const cents = Math.min(debtor.cents, creditor.cents);
    result.push({ from: debtor.id, to: creditor.id, cents });
    debtor.cents -= cents;
    creditor.cents -= cents;
  }
  return result;
}

// Coppie indicizzate coi due id in ordine; valore con segno: > 0 = il primo
// deve al secondo.
function addToPair(pairs: Map<string, number>, debtorId: string, creditorId: string, cents: number): void {
  if (cents === 0) {
    return;
  }
  const [first, second] = compareIds(debtorId, creditorId) < 0 ? [debtorId, creditorId] : [creditorId, debtorId];
  const key = `${first}|${second}`;
  pairs.set(key, (pairs.get(key) ?? 0) + (first === debtorId ? cents : -cents));
}

function pairsToDebts(pairs: Map<string, number>): Debt[] {
  const debts: Debt[] = [];
  for (const [key, cents] of pairs) {
    if (cents === 0) {
      continue;
    }
    const [first, second] = key.split('|');
    debts.push(cents > 0 ? { from: first, to: second, cents } : { from: second, to: first, cents: -cents });
  }
  return debts;
}

// Sui codici dei caratteri, come nel frontend: non dipende dalla lingua.
function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
