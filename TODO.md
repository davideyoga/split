# TODO

Elenco centralizzato di tutti i TODO presenti nel codice. Ogni `TODO` aggiunto nei sorgenti va riportato qui (con riferimento `file:riga`); quando un TODO viene risolto o rimosso dal codice, va tolto anche da qui. Vedi CLAUDE.md, sezione "Documenting decisions".

Ordine delle sezioni = ordine in cui affrontarle (revisione del 2026-12-07).

## TODO nel codice

### Frontend (`splitFront`)

- (nessuno)

### Backend (`splitBack`)

- [group.service.ts:26](splitBack/src/app/group/group.service.ts#L26) — permessi gruppo: oggi qualsiasi membro puo' rinominare il gruppo, creare o revocare il link d'invito, invitare persone (e annullarne gli inviti) e rimuovere membri. Prima della beta aggiungere `Group.createdById` (owner) e limitare le mutazioni all'owner. (Anche sotto, in "Prima della beta".)


## 1. Bug riscontrati durante l'alpha (subito)
- [group.service.ts:16](splitFront/src/app/services/group.service.ts#L16) — `getMyGroups` trasforma ogni errore in `[]`: se il caricamento fallisce si legge "nessun gruppo" invece di un errore.
- [group.service.ts:94](splitBack/src/app/group/group.service.ts#L94) — gruppo orfano: `removeMember` lascia uscire anche l'ultimo membro, e il gruppo resta nel DB senza che nessuno possa piu' accedervi. La cancellazione dell'account elimina gia' i gruppi rimasti vuoti: riusare la stessa regola.


## 2. Prima di impostare `AUTH_SIGN_UP=open` in produzione
La registrazione esiste gia' (codice via email, Google, Apple, collegamento per email, `/welcome`; vedi CLAUDE.md, "Registration"). Manca:
- Informativa privacy: in [doc/privacy/](doc/privacy/) mancano titolare, contatto e data, e va pubblicata nell'app. Serve anche a Google per pubblicare la schermata di consenso OAuth fuori dalla modalita' "Testing" (max 100 utenti).
- Dominio per le email: con Brevo e mittente Gmail i codici di login possono finire in spam, e chi non riceve il codice non entra. Con un dominio autenticato in Brevo (SPF/DKIM) no.
- Captcha (plugin `captcha` di Better Auth) se arrivano abusi: chiunque puo' far mandare codici a indirizzi a caso, e Brevo gratuito si ferma a ~300 email al giorno.


## 3. Prima della beta: fiducia nei dati
- Owner del gruppo: vedi il TODO di [group.service.ts:26](splitBack/src/app/group/group.service.ts#L26) sopra.
- Storico delle modifiche alle spese (alzato da bassa a media il 2026-12-07): qualsiasi partecipante puo' modificare o eliminare una spesa, l'eliminazione e' definitiva e non resta traccia di chi l'ha fatto. E' la prima cosa da aggiungere se i tester contestano delle modifiche.
- Nickname liberati da un rename: oggi un nickname appena lasciato puo' essere preso subito da un altro utente, e chi cerca il vecchio nome aggiunge alla spesa la persona sbagliata. Possibili rimedi: riservare per qualche settimana i nickname liberati, o un limite di cambi. Restano possibili anche i nickname simili (`Pippo`/`Pipp0`/`Pip.po`). Vedi CLAUDE.md, "Nickname".
- Segmento Saldi del gruppo e rimborsi: e' calcolato solo sulle spese del gruppo e ignora i `Settlement` (non hanno gruppo), quindi dopo un "Settle up" il gruppo mostra ancora il debito. Rimedio previsto in CLAUDE.md ("Settlements"): rinominare o togliere il segmento, non mettere i gruppi sui rimborsi.


## 4. Rete di sicurezza operativa
- CI: il workflow c'e' (`.github/workflows/ci.yml`, vedi [doc/CI.md](doc/CI.md)), ma non e' ancora stato provato su GitHub. Da fare: primo push e correzione di quello che fallisce; poi su Render "Auto-Deploy: After CI Checks Pass" per backend e static site, altrimenti una CI rossa non ferma il deploy.
- Notifiche push su iPhone: su Android funzionano (provato il 2026-12-07), su iOS no. Da capire dove si blocca: stato dell'interruttore nel Profilo, eventuale `Push non consegnata (403)` nel log di Render (`VAPID_SUBJECT` non accettato da Apple), permessi in Impostazioni → Notifiche.
- Nessun monitoraggio degli errori in produzione: un invio fallito del codice di login (`MailService`, non atteso) o il DB irraggiungibile (`PrismaService` ingoia l'errore di `$connect()`) si vedono solo nel log di Render.


## 5. Feedback dei tester e tracciamento delle spese
- Feedback ([doc/feedback](doc/feedback)): aggiungere una spesa non e' abbastanza intuitivo; il pannello saldi vuoto non e' bello da vedere.
- Da valutare: spese personali dentro un gruppo, per sapere quanto e' costato il viaggio a ciascuno (serve il secondo obiettivo del prodotto, vedi CLAUDE.md, "Product purpose").


## 6. App nativa sugli store (obiettivo dal 2026-11-09)
- Capacitor 8 (Play chiede target API 36 dal 31 agosto 2026; il repo e' alla 6.2.x) e un `appId` vero al posto di `io.ionic.starter` in `capacitor.config.ts`; poi le cartelle `android/` / `ios/`.
- Login con Google e Apple nell'app nativa: oggi solo web/PWA. Nella WebView Google rifiuta il login (`disallowed_useragent`) e il JS di Apple non e' pensato per le app: servono plugin nativi open source che restituiscano l'ID token, e i loro client ID (Android/iOS) aggiunti a `GOOGLE_CLIENT_ID` / `APPLE_APP_BUNDLE_IDENTIFIER`. Vedi [doc/Auth.md](doc/Auth.md).
- Tasto indietro con un overlay aperto: nel browser/PWA lo gestisce `services/overlay-back.ts` (2026-12-07); nell'app nativa passa dall'`ionBackButton` di Ionic, che chiude l'overlay da solo. Da provare sul telefono alla prima build nativa: le voci di cronologia aggiunte da `overlay-back.ts` non devono richiedere un tocco in piu' per uscire da una pagina.
- Link d'invito: il link usa `window.location.origin`, che nell'app nativa e' `https://localhost`. Serve l'URL pubblico del sito (es. in `environment`) e il deep link `/join` configurato in Android/iOS.
- Push (vedi [doc/NotifichePush.md](doc/NotifichePush.md)):
  - Android (FCM): `@capacitor/push-notifications` nell'app, `firebase-admin` sul server, `PushDevice` con `platform: 'android'` e un trasporto in piu' in `PushSender`;
  - iOS (APNs diretto, senza Firebase): stesso plugin, `@parse/node-apn` con la chiave `.p8`, un Mac o una CI macOS, e l'ambiente di ogni token (sviluppo/produzione).


## 7. Accesso: miglioramenti
- Passkey (accesso con impronta/FaceID dopo il primo login via codice): plugin `@better-auth/passkey` (MIT), aggiunge una tabella. Su Capacitor serve un plugin nativo open source e la configurazione del dominio (`assetlinks.json` / `apple-app-site-association`). Vedi [doc/Auth.md](doc/Auth.md).
- Login con Apple: per ora non si puo' provare (2026-11-07), quindi resta fuori dal test book. Con "Nascondi la mia email" Apple da' un indirizzo `@privaterelay.appleid.com`, diverso da quello usato col codice, quindi nasce un secondo account invece di collegarsi al primo. Rimedio possibile: collegare Apple dal Profilo, a sessione aperta (`/link-social` con ID token e `allowDifferentEmails`).


## 8. Priorita' bassa
- Notifiche, limiti dell'alpha:
  - nessuna notifica si cancella mai (se ne mostrano le ultime 50): serve una pulizia di quelle vecchie;
  - il numero sulla campanella non si aggiorna da solo mentre l'app resta aperta sulla stessa pagina, se le push sono spente (con le push accese si aggiorna all'arrivo di una push);
  - mancano le notifiche per la rinomina di un gruppo e per un rimborso eliminato;
  - un invio push fallito (rete, servizio giu') non si ritenta: la push e' persa, la campanella resta. Un retry vorrebbe una colonna di tentativi.
- Rate limit in memoria: quello della ricerca utenti (`search-rate-limit.guard.ts`), quello del login (Better Auth) e quelli di tutte le rotte (`splitBack/src/app/rate-limit/`, vedi CLAUDE.md, "API limits") si azzerano a ogni riavvio e valgono per un solo processo. Se l'API gira su piu' istanze, spostarli su storage condiviso.
- Saldi completi di gruppo: il calcolo esiste gia' (`computeGroupDebts` e `simplifyDebts` in `splitFront/src/app/utils/simplify.ts`), ma si vede solo nell'anteprima di Smart split. Il segmento Saldi del gruppo resta me-centrico (`expense-balances`): manca una vista permanente di "chi deve a chi" fra tutti i membri, e va deciso se mostrare i debiti diretti o quelli semplificati.
- Aggiungere valuta.
- Categorizzazione per-utente delle spese condivise: oggi la categoria e' della spesa, quindi su una spesa di gruppo tutti i partecipanti vedono quella scelta da chi l'ha creata. In una V3.x si potrebbe permettere a ogni partecipante di categorizzare la spesa a modo suo per le proprie statistiche (servirebbe una tabella tipo `ExpenseCategoryPerUser`). L'analisi e' stata tolta dal repo, si legge con `git show 9433411^:doc/funzionalita_In_Corso/categorie_spese` (decisione 2).
- Gestione categorie personali: mancano nell'interfaccia rinomina, archiviazione e scelta di icona e colore. Endpoint e colonne esistono gia'.
- Ospiti senza account: potrebbero solo aggiungere le proprie spese a quel gruppo e vederne spese e saldi. Estensione futura, vedi [doc/InvitiGruppo.md](doc/InvitiGruppo.md).
- Paginazione: `GET /api/expense` e `GET /api/group` restituiscono tutto. Attenzione: "Speso questo mese", la pagina Spese e i saldi si calcolano nel frontend su tutte le spese dell'utente, quindi paginare `GET /api/expense` richiede di spostare o rivedere quei calcoli.
- Giorno di inizio del mese: e' salvato solo sul dispositivo (`split.monthStartDay`), quindi non segue l'utente su un altro telefono o PC. Per sincronizzarlo serve una colonna su `User` e `PATCH /api/user/me`.
- Pulizia delle sessioni scadute: Better Auth cancella una riga di `Session` scaduta solo quando quel token viene riusato, quindi su un dispositivo non piu' usato restano per sempre IP e user agent. Serve un job periodico che cancelli le righe con `expiresAt` passato. Dopo, aggiornare la riga "Sessione" del punto 7 in [doc/privacy/informativa-privacy.it.md](doc/privacy/informativa-privacy.it.md) e [doc/privacy/privacy-policy.en.md](doc/privacy/privacy-policy.en.md).
- Avviso nell'app quando cambia l'informativa privacy (da fare prima della prima modifica importante): il punto 11 di [doc/privacy/informativa-privacy.it.md](doc/privacy/informativa-privacy.it.md) e di [doc/privacy/privacy-policy.en.md](doc/privacy/privacy-policy.en.md) promette un avviso nell'app, ma oggi non esiste un meccanismo per mandarlo a tutti gli utenti. Possibile base: un nuovo tipo di notifica (`NotificationService.notify()`, vedi CLAUDE.md, "Notifications"), che pero' oggi nasce sempre dall'azione di un altro utente.


## Debito tecnico
- Vulnerabilita' note rimaste dopo l'aggiornamento del 2026-12-07 (vedi CLAUDE.md, "Dependency upgrades"): 75 segnalazioni, tutte negli strumenti di sviluppo tranne le 4 della CLI di `prisma`. Si chiudono solo con aggiornamenti di major, ognuno da fare a parte: Nx 24, Angular 21 / Ionic 9, Capacitor 9 (anche per gli store, punto 6), Prisma 7. `npm audit` le elenca.
- Prettier 2 → 3: finche' resta alla 2, `@nestjs/schematics` deve stare alla 11.0.x (la 11.1 vuole prettier 3 e fa fallire `npm ci`). Il passaggio cambia la formattazione.
- Override `nx` → `axios` / `follow-redirects` in `package.json`: toglierli quando Nx smette di fissare versioni vulnerabili.
- I vincoli fra progetti Nx non sono applicati: `depConstraints` in `eslint.config.mjs` permette tutto (`'*'` → `['*']`) e nessun progetto ha `tags`, quindi nulla impedisce a `splitFront` di importare `splitBack`.
- `package.json`: `workspaces` elenca `splitBack-e2e`, che non esiste.
- `data-access/` non e' importato da nessuno: i tipi sono duplicati a mano fra frontend e backend.
