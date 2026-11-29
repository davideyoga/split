# Backup del DB di produzione e creazione utenti

Tutti i comandi si lanciano dalla root del repo. Prendi la stringa di connessione di Neon dal pannello di Neon, *Connect*. Usa quella diretta, cioè senza `-pooler` nell'host.

## 1. Backup del database (Neon)

Fallo prima di ogni deploy che porta una migrazione. Serve Docker acceso.

```bash
SNAPSHOT_DATABASE_URL='<stringa Neon>' npm run db:snapshot -- prima-del-deploy
```

- Su Neon lo script legge soltanto, non modifica niente. L'etichetta finale è facoltativa e finisce nel nome della cartella.
- Il risultato va in `db-snapshots/<nome>/`: `<nome>.dump` per il ripristino, più `csv/` con un file per tabella.
- Se resta una cartella `.partial`, lo snapshot non è finito: cancellala e rilancia.
- Per non incollare la stringa ogni volta, mettila in `.env` come `SNAPSHOT_DATABASE_URL=...`. Poi basta `npm run db:snapshot`.
- Consigliato anche un **branch** su Neon prima del deploy (pannello Neon, *Branches*), per esempio `pre-deploy-AAAA-MM-GG`. Si crea in un istante ed è il modo più rapido per tornare indietro.

Per guardare una copia nel Postgres locale:

```bash
npm run db:restore -- db-snapshots/<nome> split-db-neon
```

Lo script ripristina solo verso localhost. Ripristinare su Neon si fa a mano: la procedura è in [tools/db-snapshot/README.md](../tools/db-snapshot/README.md).

## 2. Creare un utente con una certa email

```bash
DATABASE_URL='<stringa Neon>' npm run db:add-user -- mario@example.com Mario.Rossi
```

- Il nickname è facoltativo. Senza, l'utente riceve un nickname provvisorio e lo sceglie al primo login.
- Regole del nickname: da 5 a 20 caratteri, solo lettere senza accenti, numeri, `.` e `-`. `.` e `-` non vanno all'inizio, alla fine o due di seguito.
- L'utente nasce già confermato: entra subito con la sua email e il codice che riceve.
- Se l'email esiste già, lo script non fa niente e non cambia il nickname. Puoi rilanciarlo senza rischi.
- **Lancialo dopo il deploy**, quando Neon ha già le migrazioni del codice attuale. Prima, la creazione fallisce sulle colonne che a Neon mancano ancora.
- Per più utenti insieme: scrivili in `splitBack/prisma/users.local.json` come `[{ "email": "...", "nickName": "..." }]`, poi lancia `DATABASE_URL='<stringa Neon>' npm run db:add-user`. Il file è gitignored.
- La stringa va sempre scritta nel comando: lo script non legge `.env`, così non scrivi per sbaglio sul database sbagliato. Controlla la prima riga dell'output, `Database: <host>/<db>`.
- L'avviso `MODULE_TYPELESS_PACKAGE_JSON` è innocuo.
