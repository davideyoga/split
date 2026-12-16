import {
  changedForThoseWhoStay,
  diffExpense,
  referencedIds,
  type ExpenseState,
} from './expense-history';

const dinner: ExpenseState = {
  description: 'Cena',
  amountCents: 2000,
  day: '2026-12-01',
  paidById: 1,
  groupId: null,
  categoryId: 7,
  shares: [
    { userId: 1, cents: 1000 },
    { userId: 2, cents: 1000 },
  ],
};

describe('diffExpense', () => {
  it('niente di cambiato: null, anche se le quote arrivano in un altro ordine', () => {
    expect(diffExpense(dinner, { ...dinner, shares: [...dinner.shares].reverse() })).toBeNull();
  });

  it('segna prima e dopo solo dei campi cambiati', () => {
    expect(
      diffExpense(dinner, { ...dinner, day: '2026-12-02', paidById: 2, groupId: 5, categoryId: null }),
    ).toEqual({
      day: { from: '2026-12-01', to: '2026-12-02' },
      paidBy: { from: 1, to: 2 },
      group: { from: null, to: 5 },
      category: { from: 7, to: null },
    });
  });

  it('della descrizione dice solo che e\' cambiata, senza il testo', () => {
    const changes = diffExpense(dinner, { ...dinner, description: 'Pranzo' });
    expect(changes).toEqual({ description: true });
    expect(JSON.stringify(changes)).not.toContain('Cena');
  });

  it('importo cambiato: anche le quote di chi resta', () => {
    expect(
      diffExpense(dinner, {
        ...dinner,
        amountCents: 3000,
        shares: [
          { userId: 1, cents: 1500 },
          { userId: 2, cents: 1500 },
        ],
      }),
    ).toEqual({
      amountCents: { from: 2000, to: 3000 },
      shares: [
        { userId: 1, from: 1000, to: 1500 },
        { userId: 2, from: 1000, to: 1500 },
      ],
    });
  });

  it('chi entra e chi esce ha la sua quota, e non compare fra le quote cambiate', () => {
    expect(
      diffExpense(dinner, {
        ...dinner,
        shares: [
          { userId: 1, cents: 2000 },
          { userId: 3, cents: 0 },
        ],
      }),
    ).toEqual({
      added: [{ userId: 3, cents: 0 }],
      removed: [{ userId: 2, cents: 1000 }],
      shares: [{ userId: 1, from: 1000, to: 2000 }],
    });
  });

  it('due righe della stessa persona (spese vecchie) si sommano', () => {
    const doubled = {
      ...dinner,
      shares: [
        { userId: 1, cents: 500 },
        { userId: 1, cents: 500 },
        { userId: 2, cents: 1000 },
      ],
    };
    expect(diffExpense(doubled, dinner)).toBeNull();
  });
});

describe('changedForThoseWhoStay', () => {
  it('chi entra o esce senza spostare altro non riguarda chi resta', () => {
    expect(changedForThoseWhoStay({ added: [{ userId: 3, cents: 0 }] })).toBe(false);
    expect(changedForThoseWhoStay({ removed: [{ userId: 3, cents: 0 }] })).toBe(false);
    expect(
      changedForThoseWhoStay({
        added: [{ userId: 3, cents: 500 }],
        shares: [{ userId: 1, from: 1000, to: 500 }],
      }),
    ).toBe(true);
  });
});

describe('referencedIds', () => {
  it('raccoglie ogni id una volta, senza i null', () => {
    expect(
      referencedIds([
        { paidBy: { from: 1, to: 2 }, group: { from: null, to: 5 } },
        {
          category: { from: 7, to: null },
          added: [{ userId: 3, cents: 1 }],
          removed: [{ userId: 2, cents: 1 }],
          shares: [{ userId: 1, from: 1, to: 2 }],
        },
      ]),
    ).toEqual({ userIds: [1, 2, 3], groupIds: [5], categoryIds: [7] });
  });
});
