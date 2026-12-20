import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

/**
 * `true` se da qualche parte in `value` (stringhe, anche dentro oggetti e array)
 * c'e' il carattere nullo U+0000. Iterativa: un JSON annidato in profondita'
 * non esaurisce lo stack.
 */
export function containsNul(value: unknown): boolean {
  const stack: unknown[] = [value];
  const seen = new Set<object>();
  while (stack.length > 0) {
    const current = stack.pop();
    if (current && typeof current === 'object') {
      // Un oggetto con riferimenti circolari si visita una volta sola.
      if (seen.has(current)) {
        continue;
      }
      seen.add(current);
    }
    if (typeof current === 'string') {
      if (current.includes('\u0000')) {
        return true;
      }
    } else if (Array.isArray(current)) {
      // Un elemento alla volta: con lo spread un array enorme supererebbe il
      // numero massimo di argomenti di una chiamata.
      for (const item of current) {
        stack.push(item);
      }
    } else if (current && typeof current === 'object') {
      for (const [key, item] of Object.entries(current)) {
        stack.push(key, item);
      }
    }
  }
  return false;
}

/**
 * Rifiuta con 400 (`INVALID_CHARACTERS`) body, parametri e query che
 * contengono il carattere nullo. Postgres non lo accetta in una colonna di
 * testo: arrivava fino alla query e rispondeva 500.
 */
@Injectable()
export class RejectNulPipe implements PipeTransform {
  transform(value: unknown) {
    if (containsNul(value)) {
      throw new BadRequestException({ statusCode: 400, code: 'INVALID_CHARACTERS', message: 'INVALID_CHARACTERS' });
    }
    return value;
  }
}
