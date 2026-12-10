# CI con GitHub Actions

Data: 2026-12-07. File: [`.github/workflows/ci.yml`](../.github/workflows/ci.yml).

## Cosa fa

GitHub esegue il workflow su una macchina Ubuntu pulita a ogni push su `dev`, `test` e `main` e a ogni pull request. Due job girano in parallelo:

| Job | Cosa controlla | Durata indicativa |
|---|---|---|
| `check` | `tsc --noEmit`, lint di `splitFront` e `splitFront-e2e`, `eslint splitBack/src`, Jest dei due progetti, build di produzione di `splitFront` e build di `splitBack` | pochi minuti |
| `e2e` | la suite Playwright intera (`nx e2e splitFront-e2e`) contro un Postgres 17 in un container usa e getta | circa 10 minuti, installazione compresa |

L'esito compare accanto al commit su GitHub: ✓ verde, ✗ rossa (con una mail), giallo mentre gira. Nella scheda **Actions** del repo c'è il log di ogni step. Se gli e2e falliscono, la run conserva per 14 giorni l'artifact `playwright-report` (report HTML, screenshot, trace).

## Decisioni

- **Stessa versione di Node di Render** (`22.21.1`, variabile `NODE_VERSION` del workflow). Se cambia su Render, va cambiata anche qui.
- **Nessun segreto vero.** Il DB è un container creato per la run, con password e `BETTER_AUTH_SECRET` finti scritti nel file. La CI non deve mai conoscere la connection string di Neon né le chiavi di Brevo. Le migrazioni in produzione le applica la build di Render, non la CI.
- **Le action sono fissate a un commit (SHA)**, non a un tag (`@v7`): un tag può essere spostato su codice diverso, un commit no. Il commento accanto dice la versione. Per aggiornarle: `git ls-remote https://github.com/actions/checkout.git 'refs/tags/v*'` e si sostituisce lo SHA.
- **`permissions: contents: read`**: il workflow può solo leggere il repo, quindi un'action compromessa non potrebbe spingere commit.
- **`concurrency`**: un push nuovo sullo stesso branch annulla la run precedente ancora in corso.
- **Retry solo in CI** (`retries: process.env['CI'] ? 2 : 0` in `splitFront-e2e/playwright.config.ts`). Un test che passa al secondo tentativo risulta "flaky" nel report: non blocca il deploy, ma si vede. In locale niente retry, così l'instabilità salta fuori subito (vedi CLAUDE.md, "Known gaps").
- **`e2e` e non `e2e-ci`**: il target `e2e-ci` dedotto da Nx lancia un processo per file, che si contenderebbero le porte 3100/4300 e il reset del DB.

## Collegamento con Render (da fare a mano)

**Impostato il 2026-12-10** su backend e static site. Da sola la CI avvisa ma non ferma niente: Render fa il deploy di ogni push su `test`. Per farla diventare una barriera, in **Render → servizio → Settings → Build & Deploy → Auto-Deploy** scegliere **"After CI Checks Pass"**, sia per il backend sia per lo static site. Da quel momento Render aspetta il ✓ di GitHub, e con una ✗ resta online la versione precedente.

## Costo

Repo pubblico: minuti illimitati. Repo privato: 2000 minuti al mese gratuiti su Linux. Una run completa consuma circa 15 minuti (i due job sommati), cioè più di 100 push al mese.
