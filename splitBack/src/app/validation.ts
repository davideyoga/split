import { applyDecorators } from '@nestjs/common';
import { Matches, ValidateIf } from 'class-validator';

/**
 * Regole comuni dei DTO (2026-12-17).
 *
 * Caratteri vietati nei testi scritti dagli utenti:
 * - di controllo (U+0000–U+001F, U+007F–U+009F), tranne a capo e tab nei testi
 *   lunghi;
 * - direzionali di embedding, override e isolamento (U+202A–U+202E,
 *   U+2066–U+2069): fanno leggere un testo diverso da quello salvato
 *   ("Banca‮gro.live" appare come "Banca evil.org"), anche nelle push.
 * Restano ammessi gli altri caratteri di formato, come il ZWJ delle emoji
 * composte.
 */
// Nomi (gruppi, categorie): almeno un carattere che non sia uno spazio.
// eslint-disable-next-line no-control-regex -- i caratteri di controllo sono proprio quelli da rifiutare
export const NAME_PATTERN = /^(?=[\s\S]*\S)[^\u0000-\u001F\u007F-\u009F‪-‮⁦-⁩]*$/;
// Testi liberi (descrizione di una spesa, nota di un rimborso): anche vuoti,
// con a capo e tab.
// eslint-disable-next-line no-control-regex -- come sopra
export const TEXT_PATTERN = /^[^\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F‪-‮⁦-⁩]*$/;

/** Nome di un gruppo o di una categoria: non vuoto, senza caratteri vietati. */
export const IsCleanName = () => Matches(NAME_PATTERN, { message: '$property must not be blank or contain control characters' });

/** Testo libero: senza caratteri vietati. */
export const IsCleanText = () => Matches(TEXT_PATTERN, { message: '$property must not contain control characters' });

/**
 * Come @IsOptional, ma solo per un campo assente: `null` viene validato (e
 * quindi rifiutato dalle altre regole). Per i campi dei PATCH in cui `null` non
 * vuol dire niente: con @IsOptional passava e arrivava al service, che
 * rispondeva 500 o salvava un valore vuoto.
 */
export const IsOptionalNotNull = () => applyDecorators(ValidateIf((_object, value) => value !== undefined));
