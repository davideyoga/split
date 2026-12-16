# Il backend su Render si spegne e non si risveglia

Data: 2026-12-16. Stato: **causa individuata, nessuna correzione ancora applicata** (vedi [Da fare](#da-fare)).

Riguarda il backend in produzione sul piano gratuito di Render (`https://split-eued.onrender.com/api`). Configurazione e motivi della scelta sono in [DECISIONI_HOSTING.md](DECISIONI_HOSTING.md), sezione 2.

## Il problema

Render spegne un servizio gratuito dopo 15 minuti senza traffico in arrivo. Per tenerlo acceso, cron-job.org chiama `GET /api` ogni 10 minuti. Ogni paio di giorni però una chiamata fallisce con `403`, tutte le successive con `503`, e dopo troppi errori cron-job.org disattiva il job. Da lì il backend resta spento finché qualcuno non interviene.

Sono due problemi distinti, e il primo provoca il secondo.

| Ora (UTC, 16 dicembre) | Evento |
|---|---|
| ~06:30 | Ultimo ping riuscito |
| 06:40 | `403`: il ping viene bloccato prima di arrivare al backend |
| ~06:45 | 15 minuti senza traffico: Render spegne il servizio |
| 06:50 | `503`: Render prova a risvegliarlo e rinuncia |
| dopo | Altri `503`, finché il job viene disattivato |

Gli orari con `~` sono ricostruiti dall'intervallo dei ping, gli altri vengono dalle risposte ricevute.

## Le cause

### 403: il controllo anti-bot di Cloudflare

La risposta contiene `Cf-Mitigated: challenge` e la pagina "Just a moment...": è un controllo che solo un browser può superare. Il Cloudflare è quello di Render, davanti a tutti i siti `onrender.com`: non dipende dal nostro codice e non possiamo configurarlo.

Con un ping ogni 10 minuti basta **un solo** blocco per arrivare a 20 minuti senza traffico e far spegnere il servizio.

### 503: il backend ci mette troppo a partire

La risposta contiene `x-render-routing: hibernate-wake-error`: Render ha provato a risvegliare il servizio e ha rinunciato prima che rispondesse.

- **Misurato il 2026-12-16:** con il servizio spento, una richiesta con `curl` ha ricevuto `200` dopo **27,4 secondi**. La successiva dopo 0,1.
- **Ipotesi:** Render rinuncia intorno ai 30 secondi, quindi siamo al limite e a volte lo superiamo. Render non documenta questo valore. [Un altro progetto](https://github.com/droruri/notes-organizer/pull/345) ha lo stesso errore con un avvio di 29 secondi.

L'avvio è lento perché il piano gratuito dà 0,1 CPU, e all'avvio Node deve trovare e caricare **1165 file** separati (quasi tutti da `node_modules`).

## Le soluzioni

### 1. Evitare che si spenga

Si fa tutto dai pannelli dei servizi, senza toccare il codice.

- **Ping ogni 5 minuti invece di 10.** Dopo un blocco l'intervallo arriva a 10 minuti, sotto il limite. Due blocchi di fila arrivano a 15, cioè proprio al limite.
- **Un secondo servizio di ping**, per esempio UptimeRobot (piano gratuito, ogni 5 minuti). Chiama da indirizzi IP diversi, quindi è improbabile che vengano bloccati entrambi insieme.

Valgono le regole già scritte in DECISIONI_HOSTING.md: il ping chiama `GET /api`, che non tocca il DB, e un solo servizio gratuito resta sempre acceso. Più ping non consumano più ore gratuite: si conta il tempo in cui il servizio è acceso, non le richieste.

### 2. Farlo ripartire in tempo

Unire il backend e le sue librerie in **un file solo** durante la build, così Node non deve cercare 1165 file.

Tempo fino a "server in ascolto", misurato sul PC di sviluppo con la CPU limitata al 10%:

| Versione | Avvio |
|---|---|
| Oggi | ~16 s |
| Oggi + cache di compilazione di Node | ~14,5 s |
| **File unico** | **~10,5 s** |
| File unico + cache di compilazione | ~10 s |

Su Render la stima è di circa 18 secondi invece di 27 (stessa proporzione, non verificata). La cache e la minificazione aggiungono poco o niente: non valgono la complicazione.

La prova è stata fatta con `esbuild` a partire da `splitBack/dist/main.js`. Da sapere per rifarla:

- `@prisma/client` e `.prisma/client` restano fuori dal file unico, perché Prisma carica un motore nativo. I `node_modules` servono quindi ancora.
- Vanno esclusi anche i moduli opzionali che Nest e class-transformer cercano e che non sono installati: `@nestjs/microservices`, `@nestjs/websockets`, `class-transformer/storage`.
- Il file unico partiva e rispondeva correttamente su quattro rotte (`/api`, spese senza sessione, login con codice sbagliato, anteprima di un invito). **Prima del deploy va passata l'intera suite e2e.**

### 3. Rete di sicurezza: la pull request #5

La [PR #5](https://github.com/davideyoga/split/pull/5) (aperta, verso `main`) aggiunge una GitHub Action che ogni 30 minuti controlla `GET /api` e, se non risponde, apre l'indirizzo con Chrome e riprova per 150 secondi.

**Può far ripartire il backend, ma da sola non risolve:**

- gira ogni 30 minuti e Render spegne dopo 15, quindi non lo tiene acceso;
- non evita il `403`, e anche i server di GitHub potrebbero riceverlo;
- non riattiva il job di cron-job.org, se si è già disattivato;
- GitHub può ritardare le esecuzioni programmate, soprattutto nei momenti di carico.

La PR parte dall'idea che solo un browser possa risvegliare Render. La prova con `curl` qui sopra la smentisce, anche se è una sola: probabilmente conta insistere, non usare Chrome. Se la si tiene, conviene semplificarla con `curl` e tentativi ripetuti. Così si toglie anche `playwright-core@1`, che installa ogni volta l'ultima versione 1.x senza i 7 giorni di attesa che usiamo per le dipendenze (vedi CLAUDE.md, "Dependency upgrades").

### 4. Se non basta: Render Starter

Costa 7 $ al mese e non si spegne per inattività: niente ping e niente risvegli. Si cambia il tipo di istanza nel pannello, senza toccare il codice.

Anche con le soluzioni 1–3 il piano gratuito resta senza garanzie: Render può riavviare un servizio gratuito in qualsiasi momento.

## Se succede di nuovo

1. Aprire `https://split-eued.onrender.com/api` e ricaricare finché compare `{"message":"Hello API"}`.
2. Riattivare **subito** il job su cron-job.org: senza ping, dopo 15 minuti si spegne di nuovo.

Per capire quale dei due problemi è, guardare gli header della risposta nello storico di cron-job.org:

| Risposta | Header | Significato |
|---|---|---|
| `403` | `Cf-Mitigated: challenge` | Bloccato da Cloudflare: il backend può essere acceso e funzionante |
| `503` | `x-render-routing: hibernate-wake-error` | Il backend era spento e non è ripartito in tempo |

Per misurare un avvio da spento (dopo almeno 15 minuti senza traffico, quindi con i ping fermi):

```
curl -sS -o /dev/null -m 120 -w '%{http_code} in %{time_total}s\n' https://split-eued.onrender.com/api
```

## Da fare

- [ ] Verificare l'ipotesi dei 30 secondi: la durata dei `503` nello storico di cron-job.org dovrebbe essere circa quella.
- [ ] Riattivare il job su cron-job.org e portarlo a 5 minuti.
- [ ] Aggiungere il secondo servizio di ping.
- [ ] Decidere se produrre il backend in un file unico. Se sì: modificare la build di `splitBack`, passare gli e2e e rimisurare l'avvio su Render.
- [ ] Decidere cosa fare della PR #5: semplificarla e unirla, oppure chiuderla.
- [ ] Se il problema si ripresenta dopo queste modifiche, passare a Render Starter.

## Fonti

- [Render Docs: Deploy for Free](https://render.com/docs/free) (spegnimento dopo 15 minuti, 750 ore al mese, riavvii possibili in qualsiasi momento)
- [Render Docs: DDoS Protection](https://render.com/docs/ddos-protection) (Render usa Cloudflare; non parla dei controlli anti-bot)
- [notes-organizer, PR #345](https://github.com/droruri/notes-organizer/pull/345) (stesso errore `hibernate-wake-error`)
- [GitHub Docs: eventi `schedule`](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows) (possibili ritardi)
- [UptimeRobot: chi può usare il piano gratuito](https://help.uptimerobot.com/en/articles/11604710-who-should-use-uptimerobot-s-free-plan) (da ricontrollare prima di attivarlo)
