import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateCategoryDto } from './category/dto/create-category.dto';
import { UpdateCategoryDto } from './category/dto/update-category.dto';
import { UpdateExpenseDto } from './expense/dto/update-expense.dto';
import { CreateGroupDto } from './group/dto/create-group.dto';
import { containsNul } from './reject-nul.pipe';
import { NAME_PATTERN, TEXT_PATTERN } from './validation';

const errorsOf = <T extends object>(cls: new () => T, body: object) =>
  validateSync(plainToInstance(cls, body)).map((e) => e.property);

describe('NAME_PATTERN', () => {
  it('accetta nomi normali, accenti ed emoji', () => {
    for (const name of ['Lisbona', 'Cena da Àngelo', 'Viaggio 🇵🇹', 'Famiglia 👨‍👩‍👧']) {
      expect(NAME_PATTERN.test(name)).toBe(true);
    }
  });

  it('rifiuta nomi vuoti, caratteri di controllo e direzionali', () => {
    for (const name of ['', '   ', 'a\nb', 'a\u0007', 'a\u0085', 'Banca‮gro.live', 'a⁦b⁩']) {
      expect(NAME_PATTERN.test(name)).toBe(false);
    }
  });
});

describe('TEXT_PATTERN', () => {
  it('accetta testi vuoti, a capo e tab', () => {
    for (const text of ['', 'Cena\nal lago', 'a\tb', 'riga\r\nriga']) {
      expect(TEXT_PATTERN.test(text)).toBe(true);
    }
  });

  it('rifiuta gli altri caratteri di controllo e i direzionali', () => {
    for (const text of ['a\u0000', 'a\u001B[31m', 'a\u007F', 'x‭y', 'x⁧y']) {
      expect(TEXT_PATTERN.test(text)).toBe(false);
    }
  });
});

describe('DTO', () => {
  it('rifiuta null nei campi di un PATCH che non lo prevedono', () => {
    expect(errorsOf(UpdateExpenseDto, { description: null })).toEqual(['description']);
    expect(errorsOf(UpdateExpenseDto, { amount: null })).toEqual(['amount']);
    expect(errorsOf(UpdateExpenseDto, { participantPublicIds: null })).toEqual(['participantPublicIds']);
    expect(errorsOf(UpdateCategoryDto, { name: null })).toEqual(['name']);
  });

  it('accetta null dove vuol dire "togli"', () => {
    expect(errorsOf(UpdateExpenseDto, { groupPublicId: null, categoryPublicId: null, shares: null })).toEqual([]);
    expect(errorsOf(UpdateExpenseDto, {})).toEqual([]);
  });

  it('accetta solo le icone dell\'app e i colori #rrggbb', () => {
    expect(errorsOf(CreateCategoryDto, { name: 'Sport', icon: 'bus-outline', color: '#0F5E56' })).toEqual([]);
    expect(errorsOf(CreateCategoryDto, { name: 'Sport', icon: 'https://evil.example/x.svg' })).toEqual(['icon']);
    expect(errorsOf(CreateCategoryDto, { name: 'Sport', color: 'red;background:url(x)' })).toEqual(['color']);
  });

  it('rifiuta un nome di gruppo vuoto o con caratteri di controllo', () => {
    expect(errorsOf(CreateGroupDto, { name: '   ' })).toEqual(['name']);
    expect(errorsOf(CreateGroupDto, { name: 'Lisbona‮' })).toEqual(['name']);
    expect(errorsOf(CreateGroupDto, { name: 'Lisbona' })).toEqual([]);
  });
});

describe('containsNul', () => {
  it('trova il carattere nullo ovunque', () => {
    expect(containsNul('a\u0000')).toBe(true);
    expect(containsNul({ a: [{ b: 'x\u0000' }] })).toBe(true);
    expect(containsNul({ ['k\u0000']: 1 })).toBe(true);
    expect(containsNul({ a: ['x', 1, null, true], b: { c: 'y' } })).toBe(false);
    expect(containsNul(undefined)).toBe(false);
  });

  it('regge annidamenti profondi, array enormi e riferimenti circolari', () => {
    let deep: unknown = 'x\u0000';
    for (let i = 0; i < 100_000; i++) {
      deep = [deep];
    }
    expect(containsNul(deep)).toBe(true);
    expect(containsNul(new Array(200_000).fill('a'))).toBe(false);
    const loop: Record<string, unknown> = { a: 'x' };
    loop['self'] = loop;
    expect(containsNul(loop)).toBe(false);
  });
});
