import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { workspaceRoot } from '@nx/devkit';
import { config as loadEnv } from 'dotenv';
import { join } from 'node:path';
import { API_PORT, API_URL, E2E_DATABASE_NAME, MAIL_OUTBOX_DIR, PUSH_OUTBOX_DIR, WEB_URL } from './src/support/env';

// BETTER_AUTH_SECRET e DATABASE_URL arrivano dal .env della root. `nx e2e` lo carica
// già, `npx playwright test` lanciato a mano no. Non sovrascrive variabili già
// impostate.
loadEnv({ path: join(workspaceRoot, '.env') });

/**
 * URL del database dei test: E2E_DATABASE_URL se impostato, altrimenti lo
 * stesso server di DATABASE_URL con il database split-db-e2e. Mai il database
 * di sviluppo: prepare-db.mts lo svuota a ogni esecuzione.
 *
 * Senza DATABASE_URL restituisce undefined invece di lanciare un errore: il
 * plugin @nx/playwright carica questo file a ogni comando nx (anche
 * `nx build splitFront` sullo static site di Render, che non ha DATABASE_URL),
 * e un errore qui li farebbe fallire tutti. Se si lanciano davvero i test,
 * prepare-db.mts si ferma da solo quando DATABASE_URL manca.
 */
function e2eDatabaseUrl(): string | undefined {
  const explicit = process.env['E2E_DATABASE_URL'];
  if (explicit) {
    return explicit;
  }
  const dev = process.env['DATABASE_URL'];
  if (!dev) {
    return undefined;
  }
  const url = new URL(dev);
  url.pathname = `/${E2E_DATABASE_NAME}`;
  return url.toString();
}

const databaseUrl = e2eDatabaseUrl();

export default defineConfig({
  ...nxE2EPreset(__filename, { testDir: './src' }),
  // I file di test girano in parallelo (ognuno usa utenti suoi, vedi
  // support/session.ts); i test dentro un file in ordine.
  fullyParallel: false,
  // In CI un test che fallisce viene ritentato fino a 2 volte: se poi passa
  // risulta "flaky" nel report, non blocca il deploy ma resta visibile.
  // In locale nessun retry, cosi' l'instabilita' si vede subito.
  retries: process.env['CI'] ? 2 : 0,
  use: {
    baseURL: WEB_URL,
    locale: 'en-US',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      // DB e2e da zero + build + API sulla porta 3100. Mai riusata: ogni
      // esecuzione riparte dal seed, e una porta già occupata è un errore.
      name: 'api',
      command:
        'node splitFront-e2e/scripts/prepare-db.mts' +
        ' && npx nx build splitBack --configuration=development' +
        ' && node splitBack/dist/main.js',
      url: API_URL,
      cwd: workspaceRoot,
      // Email scritte in MAIL_OUTBOX_DIR invece che inviate (i test ci leggono
      // il codice di login), push scritte in PUSH_OUTBOX_DIR (push.spec.ts),
      // niente rate limit (tanti login dallo stesso IP, e un utente che fa in
      // pochi secondi le richieste di molte sessioni) e registrazione aperta
      // (registration.spec.ts). Il limite orario della ricerca utenti resta
      // acceso: ha il suo test. Senza chiavi VAPID il frontend vede le push
      // come spente: nei test non c'e' service worker che possa riceverle.
      env: {
        ...(databaseUrl && { DATABASE_URL: databaseUrl }),
        PORT: String(API_PORT),
        MAIL_TRANSPORT: 'outbox',
        MAIL_OUTBOX_DIR,
        PUSH_TRANSPORT: 'outbox',
        PUSH_OUTBOX_DIR,
        AUTH_RATE_LIMIT: 'off',
        API_RATE_LIMIT: 'off',
        AUTH_SIGN_UP: 'open',
      },
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      // Dev server Angular con environment.e2e.ts (API sulla 3100), porta 4300.
      name: 'web',
      command: 'npx nx serve splitFront --configuration=e2e',
      url: WEB_URL,
      cwd: workspaceRoot,
      reuseExistingServer: !process.env['CI'],
      timeout: 180_000,
    },
  ],
  // L'app è pensata prima di tutto per il telefono.
  projects: [{ name: 'mobile-chrome', use: { ...devices['Pixel 7'] } }],
});
