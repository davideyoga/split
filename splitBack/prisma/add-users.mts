/**
 * Aggiunge utenti veri (gli alpha tester) al database indicato da DATABASE_URL.
 * La registrazione e' chiusa di default (vedi CLAUDE.md, "Registration"), quindi
 * e' cosi' che si da' accesso a qualcuno: dopo questo script puo' fare login con
 * la sua email.
 *
 * Uso, dalla root del repo (anche come `npm run db:add-user -- ...`):
 *   DATABASE_URL='<stringa Neon>' node splitBack/prisma/add-users.mts <email> [nickname]
 *   DATABASE_URL='<stringa Neon>' node splitBack/prisma/add-users.mts [file.json]
 *
 * - `<email> [nickname]`: un utente solo, senza file. Senza nickname riceve un
 *   nickname provvisorio (`user` + 8 cifre) e `needsName`, quindi al primo login
 *   l'app gli chiede di sceglierlo (/welcome), come a chi si registra da solo.
 * - `file.json`: una lista `[{ "email": "...", "nickName": "..." }]`, di default
 *   splitBack/prisma/users.local.json, che e' gitignored: le email degli amici
 *   non devono finire nel repository. Qui il nickname e' obbligatorio.
 *
 * Non usa .env: il database va indicato ogni volta, cosi' e' chiaro se si sta
 * scrivendo su quello locale o su quello di produzione. Attenzione: importare
 * @prisma/client carica da solo il .env della root, quindi DATABASE_URL va
 * controllato PRIMA di importarlo (per questo l'import e' dinamico, in main()).
 * Idempotente: un'email
 * gia' presente non viene ricreata, e il suo nickname NON viene toccato anche
 * se nel file e' diverso: gli utenti possono cambiarlo dal Profilo, e rilanciare
 * lo script per aggiungere un tester non deve annullare le loro scelte (lo
 * segnala e basta). I nickname devono rispettare le regole di
 * splitBack/src/app/user/nickname.ts, altrimenti lo script si ferma prima di
 * scrivere qualsiasi cosa.
 * Non crea le categorie preset: quelle le crea seed.ts.
 *
 * `.mts` e non `.ts` per lo stesso motivo di splitFront-e2e/scripts/prepare-db.mts.
 */
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { nicknameError, normalizeNickname } from '../src/app/user/nickname.ts';

const DEFAULT_FILE = 'splitBack/prisma/users.local.json';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USAGE =
  "Uso: DATABASE_URL='<stringa>' npm run db:add-user -- <email> [nickname]\n" +
  "  oppure: DATABASE_URL='<stringa>' npm run db:add-user -- [file.json]";

interface NewUser {
  email: string;
  /** null = nickname provvisorio + needsName: lo sceglie l'utente al primo login. */
  nickName: string | null;
}

function parseUser(rawEmail: string, rawNick: string | null, label: string): NewUser {
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    throw new Error(`${label}: email non valida "${rawEmail}"`);
  }
  if (rawNick === null) {
    return { email, nickName: null };
  }
  const nickName = normalizeNickname(rawNick);
  const error = nicknameError(nickName);
  if (error) {
    throw new Error(
      `${label} (${email}): nickname "${nickName}" non valido (${error}). ` +
        'Da 5 a 20 caratteri, solo lettere senza accenti, numeri, "." e "-" (mai all\'inizio, alla fine o due di seguito).',
    );
  }
  return { email, nickName };
}

function readUsers(path: string): NewUser[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new Error(
      `Non riesco a leggere ${path}: ${(e as Error).message}\n` +
        `Crea ${DEFAULT_FILE} con [{ "email": "...", "nickName": "..." }], oppure passa direttamente <email> [nickname].`,
    );
  }
  if (!Array.isArray(raw)) {
    throw new Error(`${path} deve contenere una lista: [{ "email": "...", "nickName": "..." }, ...]`);
  }
  // Nel file il nickname resta obbligatorio: un nickName mancante diventa '' e fallisce le regole.
  return raw.map((entry, i) => parseUser(String(entry?.email ?? ''), String(entry?.nickName ?? ''), `Elemento ${i + 1}`));
}

function readArgs(args: string[]): NewUser[] {
  if (args[0]?.includes('@')) {
    if (args.length > 2) {
      throw new Error(USAGE);
    }
    return [parseUser(args[0], args[1] ?? null, 'Argomenti')];
  }
  if (args.length > 1) {
    throw new Error(USAGE);
  }
  return readUsers(args[0] ?? DEFAULT_FILE);
}

/**
 * Stessa forma del nickname provvisorio di chi si registra col codice
 * (src/app/auth/provisional-nickname.ts, non importabile da qui: i suoi import
 * sono senza estensione), che /welcome riconosce e non propone.
 */
async function placeholderNickname(isTaken: (nickName: string) => Promise<boolean>): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = `user${randomInt(10_000_000, 100_000_000)}`;
    if (!(await isTaken(candidate))) {
      return candidate;
    }
  }
  throw new Error('Nessun nickname provvisorio libero dopo 5 tentativi');
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(`DATABASE_URL non impostato.\n${USAGE}`);
  }
  const target = new URL(databaseUrl);
  const users = readArgs(process.argv.slice(2));
  console.log(`Database: ${target.host}${target.pathname} — ${users.length} utenti\n`);

  const { PrismaClient, Prisma } = await import('@prisma/client');
  const prisma = new PrismaClient();
  const isTaken = async (nickName: string) =>
    (await prisma.user.findUnique({ where: { nickName }, select: { id: true } })) !== null;
  let failed = 0;
  try {
    for (const u of users) {
      try {
        const existing = await prisma.user.findUnique({ where: { email: u.email } });
        if (!existing) {
          const nickName = u.nickName ?? (await placeholderNickname(isTaken));
          await prisma.user.create({
            data: { email: u.email, nickName, confirmed: true, needsName: u.nickName === null },
          });
          const note = u.nickName === null ? ' (provvisorio: lo sceglie al primo login)' : '';
          console.log(`✔ creato      ${nickName.padEnd(14)} <${u.email}>${note}`);
        } else if (u.nickName !== null && existing.nickName !== u.nickName) {
          console.log(`· gia' presente ${existing.nickName.padEnd(12)} <${u.email}> (richiesto "${u.nickName}": nickname lasciato com'e')`);
        } else {
          console.log(`· gia' presente ${existing.nickName.padEnd(12)} <${u.email}>`);
        }
      } catch (e) {
        failed++;
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          console.error(`✘ ${u.email}: il nickname "${u.nickName}" e' gia' usato da un altro utente (anche con maiuscole diverse), scegline un altro`);
        } else {
          console.error(`✘ ${u.email}: ${(e as Error).message}`);
        }
      }
    }
  } finally {
    await prisma.$disconnect();
  }

  if (failed > 0) {
    console.error(`\n${failed} utenti non aggiunti.`);
    process.exit(1);
  }
  console.log('\nFatto.');
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
