import { join } from 'node:path';
import { planRebalance, samePlan, type PlanExpenseInput, type PlannedExpense } from './smart-split-plan';

// La copia del frontend (splitFront/src/app/utils/simplify.ts): le due devono
// dare lo stesso piano, altrimenti il server rifiuterebbe quello dell'app.
// Caricata per percorso, non con un import: e' un confronto fra le due copie
// fatto solo dai test, il backend non dipende dal frontend.
type FrontUser = { publicId: string; nickName: string };
type FrontExpense = {
  paidBy: FrontUser;
  expenseContributions: { share: string; user: FrontUser }[];
};
type FrontPlan = {
  expenses: { payer: FrontUser; shares: { user: FrontUser; cents: number }[] }[];
};
let frontPlan: (expenses: FrontExpense[]) => FrontPlan;

beforeAll(async () => {
  const front = await import(join(__dirname, '../../../../splitFront/src/app/utils/simplify.ts'));
  frontPlan = front.planRebalance;
});

const expense = (payerId: string, shares: Record<string, number>): PlanExpenseInput => ({
  payerId,
  shares: Object.entries(shares).map(([userId, cents]) => ({ userId, cents })),
});

const planned = (payerId: string, shares: Record<string, number>): PlannedExpense => ({
  payerId,
  shares: new Map(Object.entries(shares)),
});

const asObject = (plan: PlannedExpense[]) =>
  plan.map((e) => ({ payerId: e.payerId, shares: Object.fromEntries([...e.shares].sort()) }));

describe('planRebalance', () => {
  it('non propone niente senza debiti', () => {
    expect(planRebalance([])).toEqual([]);
    expect(planRebalance([expense('a', { a: 1000 })])).toEqual([]);
  });

  it('non propone niente quando i pagamenti sono gia\' il minimo', () => {
    // b deve 5 € ad a: un solo debito, niente da semplificare.
    expect(planRebalance([expense('a', { a: 500, b: 500 })])).toEqual([]);
  });

  it('trasforma la catena a -> b -> c in un solo pagamento a -> c', () => {
    // b deve 10 ad a, c deve 10 a b: alla fine c deve 10 ad a.
    const plan = planRebalance([expense('a', { a: 0, b: 1000 }), expense('b', { b: 0, c: 1000 })]);
    // Si aggiunge il debito c -> a (spesa pagata da a) e si annullano b -> a e
    // c -> b (spese pagate da b per a, e da c per b).
    expect(asObject(plan)).toEqual([
      { payerId: 'a', shares: { c: 1000 } },
      { payerId: 'b', shares: { a: 1000 } },
      { payerId: 'c', shares: { b: 1000 } },
    ]);
  });

  it('da\' lo stesso piano della copia del frontend', () => {
    // Generatore deterministico: un errore si riproduce sempre uguale.
    let seed = 42;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const ids = ['u-a', 'u-B', 'u-c', 'U-d', 'u-e'];
    let nonEmpty = 0;

    for (let round = 0; round < 300; round++) {
      const people = ids.slice(0, 2 + Math.floor(random() * (ids.length - 1)));
      const expenses: PlanExpenseInput[] = [];
      for (let i = 0; i < 1 + Math.floor(random() * 6); i++) {
        const payerId = people[Math.floor(random() * people.length)];
        const shares: Record<string, number> = {};
        for (const id of people) {
          if (random() < 0.7) {
            // Importi piccoli e ripetuti: servono parita' e coincidenze.
            shares[id] = Math.floor(random() * 4) * 500 + (random() < 0.2 ? 1 : 0);
          }
        }
        expenses.push(expense(payerId, shares));
      }

      const user = (id: string) => ({ publicId: id, nickName: id });
      const front = frontPlan(
        expenses.map((e) => ({
          paidBy: user(e.payerId),
          expenseContributions: e.shares.map((s) => ({ share: (s.cents / 100).toFixed(2), user: user(s.userId) })),
        })),
      );
      const fromFront = front.expenses.map((e) => ({
        payerId: e.payer.publicId,
        shares: new Map(e.shares.map((s) => [s.user.publicId, s.cents])),
      }));

      const back = planRebalance(expenses);
      expect(asObject(back)).toEqual(asObject(fromFront));
      expect(samePlan(back, fromFront)).toBe(true);
      if (back.length > 0) {
        nonEmpty++;
      }
    }
    // Il confronto deve aver visto anche piani non vuoti.
    expect(nonEmpty).toBeGreaterThan(30);
  });
});

describe('samePlan', () => {
  const plan = [planned('a', { c: 1000 }), planned('b', { a: 300, c: 200 })];

  it('accetta lo stesso piano, in qualsiasi ordine e con quote a 0', () => {
    expect(samePlan(plan, [planned('b', { c: 200, a: 300, b: 0, d: 0 }), planned('a', { c: 1000, a: 0 })])).toBe(true);
  });

  it('rifiuta una quota diversa', () => {
    expect(samePlan(plan, [planned('a', { c: 1000 }), planned('b', { a: 300, c: 201 })])).toBe(false);
  });

  it('rifiuta una persona in piu\' o in meno', () => {
    expect(samePlan(plan, [planned('a', { c: 1000, d: 1 }), planned('b', { a: 300, c: 200 })])).toBe(false);
    expect(samePlan(plan, [planned('a', { c: 1000 }), planned('b', { a: 300 })])).toBe(false);
  });

  it('rifiuta una quota del pagatore', () => {
    expect(samePlan(plan, [planned('a', { a: 5, c: 1000 }), planned('b', { a: 300, c: 200 })])).toBe(false);
  });

  it('rifiuta spese mancanti, in piu\' o ripetute', () => {
    expect(samePlan(plan, [planned('a', { c: 1000 })])).toBe(false);
    expect(samePlan(plan, [...plan, planned('c', { a: 1 })])).toBe(false);
    expect(samePlan(plan, [planned('a', { c: 1000 }), planned('a', { c: 1000 })])).toBe(false);
  });

  it('rifiuta un piano non vuoto quando non c\'e\' niente da fare', () => {
    expect(samePlan([], [planned('a', { b: 100 })])).toBe(false);
  });
});
