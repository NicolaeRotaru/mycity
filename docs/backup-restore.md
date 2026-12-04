# MyCity Piacenza — Backup & Restore Strategy

> Versione 1.0 · da rivedere ogni 3 mesi con restore drill.

---

> ⚠️ **#238 — Questo documento prometteva una rete di sicurezza che potrebbe non
> esistere.** Diceva «ripristino al minuto, perdita massima 5 minuti» su tutti i
> piani; ma sul piano gratuito di Supabase il ripristino al minuto non c'è, e
> ripristinare una copia giornaliera **sovrascrive la produzione**. Nel
> frattempo `scripts/backup-db.sh` — scritto proprio perché «il piano gratuito
> non ha il ripristino al minuto» — non lo eseguiva nessuno.
>
> Due documenti che si contraddicono su come si salvano i dati sono peggio di
> nessun documento: qualcuno userà quello sbagliato come piano, il giorno
> peggiore.
>
> **Da fare (5 minuti, e vale più di tre paragrafi):** aprire Supabase →
> Settings → Billing e Database → Backups, e scrivere qui sotto cosa c'è
> davvero, con la data.
>
> - Piano attivo: _da verificare — serve il pannello Billing, non si vede da qui_
> - Ripristino al minuto (PITR): _da verificare — stesso posto_
> - Copie giornaliere, quante conservate: _da verificare — stesso posto_
> - Data del controllo: _mai fatto_
>
> **Controllato il 22/8/2026, e questo si vede:** il database di produzione
> (progetto «Mycity», regione eu-west-3) gira **PostgreSQL 17**, stato
> `ACTIVE_HEALTHY`. Non e' un dettaglio da nerd: la copia notturna installava
> un client PostgreSQL 16, e un client 16 **si rifiuta** di copiare un server
> 17. La copia notturna stava fallendo. Corretto lo stesso giorno agganciando
> la versione del client a quella del server.
>
> **Quello che è certo, oggi:** la copia notturna di GitHub Actions
> (`.github/workflows/backup-db.yml`) gira ogni notte alle 02:17 UTC, esce
> cifrata (segreto `BACKUP_PASSPHRASE`), comprende gli utenti dal 20 agosto —
> e dal 6 settembre anche il loro collegamento con Google e i secondi fattori —
> e resta 30 giorni fra gli artefatti. È la rete che sappiamo esserci.

## TL;DR

- **Database**: copia notturna cifrata via GitHub Actions (30 giorni) + quello
  che offre il piano Supabase attivo, da verificare (vedi avviso sopra)
- **Elenco delle foto** (`storage.objects` + `storage.buckets`): nella copia
  notturna dal 31/8/2026. Non sono le foto: è la lista di quali file
  esistevano, con che nome e in che secchio — la mappa per sapere cosa manca
- **File delle foto** (secchi pubblici `products` — prodotti e loghi dei
  negozi —, `stories`, `reviews`, più il secchio chiuso `returns` — le foto
  dei resi, che si copia solo con la chiave di servizio): dal 1/11/2026 **nella copia notturna**,
  scaricati dall'API Storage di Supabase da `scripts/copia-foto.mjs` e cifrati
  accanto al database (`mycity-foto_<data>.tar.gpg`, fra gli artefatti come il
  database ma in un caricamento suo, `backup-foto-<corsa>`, 30 giorni). Passano
  i secchi `pubblico: true` di `lib/storage/regole-secchi.ts` e, per nome,
  `returns`: `kyc-docs`, `cod-proof`, `invoices` **mai**. Serve **un** segreto, gratis:
  `SUPABASE_SERVICE_ROLE_KEY`. Finché manca, ogni notte il passo «Copia le foto
  accanto al database» è **rosso** e apre **una volta** la segnalazione «Le
  foto non sono nella copia di sicurezza (il database sì)», senza un commento
  ogni notte. Il database si conserva **prima** delle foto, in un caricamento
  a parte. La prova mensile riapre davvero una foto dal pacco
- **Allarme**: se la copia notturna **o** la prova mensile di ripristino
  falliscono, si apre una segnalazione nel deposito (posta al proprietario).
  Il titolo dice cosa è caduto: il database, oppure solo le foto
- **Codice**: GitHub origin/main + tutti i branch
- **Env vars**: Vercel → progetto → Settings → Environment Variables (NON in repo)
- **Restore drill**: ogni 3 mesi, documenta tempi

---

## 1. Cosa è critico

| Asset | Frequenza backup | RPO | RTO |
|---|---|---|---|
| Postgres DB | notturna (GitHub Actions, cifrata) | 24 h | 30 min |
| Elenco delle foto (`storage.objects`) | notturna, dentro la stessa copia | 24 h | 30 min |
| File delle foto (le immagini vere) | notturna, pacco cifrato nello stesso artefatto (dal 1/11/2026, serve `SUPABASE_SERVICE_ROLE_KEY`) — §3 | 24 h | da misurare alla prima prova mensile |
| Codice | ogni push | 0 | 5 min (re-deploy) |
| Env vars | manuale on change | – | 1h (re-input) |
| DNS Netsons | static | – | 1h (re-config) |
| Stripe data | gestito da Stripe | 0 | 0 |

---

## 2. Backup automatici Supabase

### Free tier
- Daily backup retained 7 giorni
- **Nessun ripristino al minuto (PITR).** Qui c'era scritto «PITR a granularità
  ~5 min», che contraddiceva l'avviso in cima a questo stesso file. Due righe
  che si escludono a vicenda, nello stesso documento, sul punto che conta di
  più: qualcuno avrebbe usato quella sbagliata come piano, il giorno peggiore.
  Tolta il 22/8/2026.
- Restore: SOLO sull'istanza stessa (sovrascrive prod)

### Pro tier ($25/mese) — raccomandato dal primo €1k MRR
- Daily backup retained 14 giorni
- PITR retained 7 giorni
- Restore su nuovo project (clean recovery)
- Branching (database branches per dev)

### Quando passare a Pro
- Quando vai live con utenti reali
- Quando DB supera 500MB
- Quando vuoi ambiente staging

---

## 3. Backup manuali (sicurezza extra)

### Dump SQL settimanale

```bash
# Su tua macchina locale, ogni lunedì
pg_dump "$SUPABASE_DB_URL" \
  --schema=public \
  --no-owner \
  --no-acl \
  --data-only \
  > backups/mycity-$(date +%Y%m%d).sql

# Carica su Google Drive / Dropbox encrypted
gpg --encrypt --recipient your-email@ex.com backups/mycity-$(date +%Y%m%d).sql
```

Dove trovi `SUPABASE_DB_URL`:
- Supabase Dashboard → Settings → Database → Connection string (Direct)

### Storage backup

> ⚠️ **22/8/2026 — QUESTA PAGINA DICEVA UNA COSA CHE NON È VERA.**
>
> Qui c'era scritto «Supabase Storage è già backuppato (S3 replication 11 9s)»,
> e nella tabella §1 le immagini avevano RPO 0 e RTO 0 — cioè: perdita zero,
> ripristino immediato. Non esisteva nessuna copia delle foto: né uno script,
> né un passo del lavoro notturno, né un secchio nostro. La replica di cui
> parlava la riga è la durabilità interna del fornitore, che protegge da un
> disco rotto — non da una cancellazione, non da una chiave compromessa, non
> dalla chiusura del progetto.
>
> È il tipo di riga più pericoloso che ci sia in un documento di ripristino:
> chi lo legge in emergenza smette di cercare la copia, perché il documento
> gli dice che c'è.

**1/11/2026 — dove siamo adesso:**

| Cosa | Copiata? | Dove |
|---|---|---|
| L'**elenco** dei file (nome, secchio, data, proprietario) | ✅ sì, ogni notte | `mycity-elenco-foto_<data>.dump.gpg`, cifrato, insieme al database |
| I **file** dei secchi pubblici (`products`, `stories`, `reviews`) e delle foto dei resi (`returns`, secchio chiuso) | ✅ sì, ogni notte — **appena c'è il segreto `SUPABASE_SERVICE_ROLE_KEY`** | `mycity-foto_<data>.tar.gpg`, cifrato, fra gli artefatti (`backup-foto-<corsa>`, 30 giorni) |
| I file di `kyc-docs` (documenti d'identità) | ❌ mai, per scelta di privacy | — |
| I file di `invoices` e `cod-proof` | ❌ no, finché non si decide (GDPR) | — |
| Copia delle foto **fuori da GitHub** (rclone, secchio a pagamento) | ❌ spenta | serve un secchio di destinazione e le sue chiavi (sotto) |

#### I file: come funziona la copia di stanotte (1/11/2026)

- Il passo **«Copia le foto accanto al database»** del lavoro notturno lancia
  `bash scripts/copia-foto.sh copia`. Lo script `scripts/copia-foto.mjs`
  chiede l'elenco di ogni secchio **a pagine da mille**, entra nelle cartelle,
  scarica ogni file con la chiave di servizio (ogni richiesta scade dopo 60
  secondi, il passo dopo 15 minuti; salta i segnaposto `.emptyFolderPlaceholder`
  e conta a parte i file cancellati fra l'elenco e il download) e lo mette in una cartella
  temporanea; poi tutto si impacchetta e si **cifra** con la stessa
  `BACKUP_PASSPHRASE` del database. La cartella in chiaro si cancella sempre,
  e il passo che conserva prende solo i file `.gpg`.
- **Fallisce a voce alta**: un elenco o un download che non riesce (dopo tre
  tentativi), un file da zero byte, una copia senza nemmeno un file, o la
  chiave che manca → passo rosso, nessun pacco a metà, **allarme**. La copia
  del database di quella notte si conserva lo stesso.
- **Tetto**: oltre 3000 MB (variabile `FOTO_TETTO_MB`; un valore che non è un
  numero è un errore, non un tetto spento) si ferma e lo dice,
  invece di riempire il disco della macchina di turno. La misura vera la dà la
  prima notte, nel riepilogo del lavoro.
- **L'indirizzo** del progetto si ricava dalla riga del Session pooler
  (`postgres.<progetto>`); se serve, si forza con la variabile `SUPABASE_URL`.
- **La prova mensile** fa la stessa copia e poi `copia-foto.sh riapri`: decifra
  il pacco e **estrae davvero una foto**; vuota o assente → rosso e allarme.
- Prove: `tests/unit/le-foto-sono-nella-copia-di-sicurezza.test.ts` (fornitore
  finto con l'elenco a pagine, `kyc-docs` rifiutato, download rotto, chiave
  sbagliata, script veri con gpg vero) e
  `tests/unit/la-prova-di-ripristino-fallita-suona-l-allarme.test.ts`.
- **Non provato da qui:** la forma delle risposte dell'API Storage vera (scritta
  dalla documentazione di Supabase, mai chiamata con la chiave di produzione) e
  quanto pesano davvero le foto.
- **Limite noto:** l'elenco `storage.objects` nella copia comprende ancora le
  righe di `kyc-docs` (solo nomi di file, cifrati, nessun contenuto): pg_dump
  non sa escludere righe, e toglierle vuol dire cambiare il formato di quel file.

#### L'elenco: cosa copre e cosa no

La copia notturna salta apposta lo schema `storage` (dentro ci sono funzioni e
trigger del fornitore che un ripristino non saprebbe ricreare), e così si
perdeva **anche la lista**. Da oggi `scripts/backup-db.sh` fa un terzo dump
delle sole tabelle `storage.buckets` e `storage.objects`.

Non sono le foto. È la mappa: dopo un incidente dice **quali file esistevano,
con che nome, in che secchio e da quando** — cioè permette di sapere cosa si è
perso, di rimettere i file al posto giusto se li si recupera altrove, e di dire
a ogni negoziante esattamente quali immagini deve rifare. Senza, si ripartiva
da un catalogo che punta a nomi che nessuno conosce più.

Il file si chiama `mycity-elenco-foto_<data>.dump[.gpg]` e **non** comincia con
`mycity_` di proposito: la prova mensile di ripristino sceglie la copia da
riaprire per nome (`scripts/copie-di-backup.mjs`), e un terzo file con quel
prefisso le avrebbe rubato il posto.

Se un giorno l'elenco non si copiasse (permessi, schema spostato dal
fornitore), **la copia del database non si perde lo stesso**: viene scritta e
cifrata comunque, e il lavoro notturno diventa rosso alla fine con
`esito-elenco-foto: fallito`.

#### La copia fuori da GitHub (rclone): pronta, ancora spenta

La copia di stanotte vive fra gli artefatti di GitHub, 30 giorni. Una seconda
copia **fuori** da GitHub, con lo storico dei file cancellati, è il pezzo con
rclone qui sotto. Il pezzo che le copia è già scritto in fondo a `scripts/backup-db.sh` e si
accende da solo: non serve modificare nessun file, servono **due variabili
d'ambiente e `rclone` installato**. Quello che manca non è codice — è un
secchio di destinazione fuori dal fornitore e le sue chiavi, che costano
qualche euro al mese: **la decide Nicola.**

| Variabile | Cos'è | Esempio |
|---|---|---|
| `STORAGE_SYNC_SOURCE` | il remote rclone del fornitore (finisce con `:`) | `supabase:` |
| `STORAGE_SYNC_DEST` | il remote rclone di destinazione | `b2:mycity-foto` |
| `STORAGE_SYNC_BUCKETS` | quali secchi copiare (facoltativa) | `products stories reviews returns` |
| `STORAGE_SYNC_STORICO` | dove finiscono i file spariti dall'origine (facoltativa) | `b2:mycity-foto-storico` |

> ⚠️ **I secchi da creare sono due, non uno.** Le foto vive vanno nella
> destinazione; quelle sparite dall'origine non vengono cancellate, vengono
> spostate in un **secondo** secchio — di regola la destinazione con `-storico`
> in fondo. Va creato prima, e la chiave deve poterci scrivere. La copia
> notturna prova a crearlo da sé e, se non ci riesce, lo scrive a chiare
> lettere nel registro della notte. **Non è mai stato provato con chiavi
> vere:** la prima notte che si accende, quella riga si guarda.

> ⚠️ **Se la destinazione è un remote cifrato (`crypt`) o un alias, lo storico
> si imposta a mano.** Un remote `crypt` o `alias` (come `cifrata:copie`) scrive
> dentro il secchio di un altro remote: lo script non vede quel secchio, quindi
> non può costruire da solo un secchio «-storico» accanto, e non propone nessun
> valore predefinito. Il predefinito cadrebbe nello stesso secchio della copia,
> sotto la cifratura. Per questo la notte resta **rossa** finché non si imposta
> `STORAGE_SYNC_STORICO` a mano, con un secchio diverso da quello della copia, per
> esempio: `STORAGE_SYNC_STORICO=b2:mycity-foto-storico/copie` (oppure un altro
> remote `crypt` che punta a un secchio diverso). Il secchio va creato prima e la
> chiave deve poterci scrivere. Lo stesso vale per un remote usato alla radice
> (`cifrata:`, senza cartella).

Ogni notte il lavoro scrive una riga che dice come è andata, e non ne esiste
una quarta:

- `esito-foto: non-configurato` → mancano le variabili. **Nessun file è stato
  copiato**, e il lavoro lo dice invece di tacere. Il resto della copia
  (database, utenti, elenco) è comunque riuscito.
- `esito-foto: copiate e riaperte (...)` → i secchi sono stati sincronizzati
  davvero **e almeno una foto è stata riletta dalla copia**.
- `esito-foto: fallita ...` → ci ha provato e non ce l'ha fatta (o manca
  `rclone`): **il lavoro diventa rosso**, così si scopre in un giorno
  qualunque invece che la mattina dell'incidente.

#### 8/9/2026 — «copiate» non voleva dire «si riaprono»

Fino a oggi bastava che `rclone sync` uscisse con zero. Non è la stessa cosa, e
la differenza si scopre il giorno peggiore:

- la chiave del secchio di destinazione può avere il permesso di **scrivere** e
  non quello di **leggere**. Su Backblaze B2 e su S3 è una casella spuntata a
  parte, ed è l'errore più facile da fare perché sembra più prudente. Ogni notte
  la copia riesce, ogni notte esce verde, e il giorno del ripristino non si
  riapre niente: mesi di copie inutili;
- una destinazione che resta vuota (origine sbagliata, secchio rinominato,
  permesso di lettura tolto all'origine) fa uscire `sync` con zero lo stesso;
- un trasferimento troncato lascia file da zero byte, che si elencano benissimo
  e non contengono niente.

Da oggi, prima di dirsi riuscita, la copia va a **riprendere una foto dal
secchio di destinazione e la legge davvero**. Se non ci riesce — o se in tutta
la copia non c'è nemmeno un file — la notte diventa rossa.

Un secchio vuoto non è sempre legittimo (R15-004, quello che fa oggi
`scripts/backup-db.sh`):

- **vuoto da sempre** va bene: `reviews` può non avere ancora nessuna foto;
- **vuoto nella copia mentre il database ne elenca ancora file** è rosso, ogni
  notte: l'origine non li restituisce;
- **aveva file e adesso è vuoto anche nel database** è rosso se è `products` o
  `stories`, che l'app non svuota mai (cancellazione a mano, uno script
  sbagliato, una chiave rubata). Se è `reviews`, che l'app svuota da sola quando
  si cancella un account, la notte è verde con un avviso;
- se il database non risponde decide la memoria fra le notti: un secchio che ha
  avuto file resta rosso.

La memoria è un file per secchio, `<destinazione>/_memoria-copia/<secchio>.aveva-file`.
Se lo svuotamento di `products` o `stories` è voluto, quel file si toglie a mano
e dalla notte dopo il secchio vuoto torna verde. Che siano vuoti tutti, invece,
resta sempre rosso. Queste regole le tiene ferme `tests/unit/riparazione-r15-backup-secchio-vuoto.test.ts`.

Lo tiene fermo `tests/unit/la-copia-delle-foto-si-riapre-davvero.test.ts`, che
fa girare notti vere con una chiave di sola scrittura, con un file da zero byte
e con una copia vuota, e pretende il rosso su tutte e tre.

Il comportamento è tenuto fermo da
`tests/unit/la-copia-notturna-non-finge-di-aver-salvato-le-foto.test.ts`, che
avvia lo script vero: con le chiavi (finte) deve provare a copiare, senza deve
dire «non configurato» e non dichiararsi riuscito.

**Cosa NON viene copiato anche quando è acceso:** `kyc-docs` (documenti
d'identità), `invoices` (fatture) e `cod-proof` (prove di pagamento in
contanti). Sono dati personali: portarli su un fornitore terzo è una decisione
con dentro il GDPR, e va presa prima — poi si aggiungono a
`STORAGE_SYNC_BUCKETS`.

#### Per accenderla (quando c'è la destinazione)

```bash
# 1. crea i DUE secchi presso il fornitore scelto (destinazione e storico) e le chiavi
# 2. configura i due remote rclone (una volta, sulla macchina che fa la copia)
rclone config   # un remote per Supabase (S3-compatibile) e uno per la destinazione

# 3. passa le due variabili al lavoro notturno; da lì in poi parte da sola
STORAGE_SYNC_SOURCE="supabase:" STORAGE_SYNC_DEST="b2:mycity-foto" \
  bash scripts/backup-db.sh
```

#### Su GitHub Actions: cosa serve davvero (aggiornato 8/9/2026)

**Qui c'era scritto una cosa che avrebbe fatto perdere un pomeriggio, o
peggio.** Diceva: «le due variabili vanno aggiunte al passo che esegue il
backup, e `rclone` installato nel lavoro». Cioè: dopo aver comprato il secchio
e messo le chiavi, bisognava ancora modificare il file del lavoro a mano —
e nessuno lo avrebbe fatto, perché il lavoro sarebbe stato **verde lo stesso**.
Il rischio non era «manca una copia» (lo sai), era «credi di averla» (non lo
sai).

Dall'8/9/2026 il filo c'è: `.github/workflows/backup-db.yml` passa le variabili
allo script e installa `rclone` da solo. **Non si tocca più nessun file.**
Bastano tre cose in *Settings → Secrets and variables → Actions*:

| Dove | Nome | Cos'è | Esempio |
|---|---|---|---|
| Variables | `STORAGE_SYNC_SOURCE` | il remote rclone del fornitore | `supabase:` |
| Variables | `STORAGE_SYNC_DEST` | il remote di destinazione | `b2:mycity-foto` |
| Secrets | `RCLONE_CONFIG_BASE64` | il file `rclone.conf` con le chiavi, in base64 | `base64 -w0 ~/.config/rclone/rclone.conf` |

Facoltative, sempre fra le *Variables*: `STORAGE_SYNC_BUCKETS` e
`STORAGE_SYNC_STORICO`.

> ⚠️ **O tutte e tre, o nessuna.** Mezza configurazione è la trappola: sembra
> accesa e non copia niente. Il lavoro se ne accorge e **diventa rosso**
> dicendo quale manca, invece di restare verde in silenzio.

Finché non c'è niente, il lavoro resta verde, scrive `esito-foto:
non-configurato`, mette un avviso in cima alla pagina dell'esecuzione e una
riga nel riepilogo: **lo stato di una rete di sicurezza deve stare dove si
guarda, non in fondo a un registro delle 02:17.**

Anche la prova mensile di ripristino riceve le stesse variabili: quando la
copia delle foto è accesa, il primo del mese si prova anche quella.

---

## 4. Restore drill (ogni 3 mesi)

### Procedure

1. **Crea nuovo project Supabase test** (free tier)
   - Nome: `mycity-restore-test-YYYYMMDD`
   - Region: stessa di prod (EU)

2. **Restore da backup**
   - Vai sul project produzione → Database → Backups
   - Seleziona backup di ieri
   - Click "Restore to new project" → seleziona quello creato
   - Aspetta 5-30 min (dipende dalla size)

3. **Verifica integrità**

   ```sql
   -- Count critical tables
   SELECT 'profiles' as t, count(*) FROM public.profiles
   UNION ALL SELECT 'orders', count(*) FROM public.orders
   UNION ALL SELECT 'products', count(*) FROM public.products
   UNION ALL SELECT 'order_items', count(*) FROM public.order_items;

   -- Verify RLS abilitato
   SELECT tablename, rowsecurity FROM pg_tables
   WHERE schemaname = 'public' AND rowsecurity = false;
   -- Atteso: 0 rows (tutte hanno RLS)

   -- Verify triggers presenti
   SELECT trigger_name, event_object_table FROM information_schema.triggers
   WHERE trigger_schema = 'public';
   ```

   L'elenco delle foto sta in un file a parte
   (`mycity-elenco-foto_<data>.dump[.gpg]`): riaprilo nello stesso database di
   prova e controlla che ci sia, altrimenti in emergenza non sapresti nemmeno
   quali immagini mancano.

   ```bash
   psql -d prova -c "CREATE SCHEMA IF NOT EXISTS storage;"
   pg_restore --no-owner --no-acl --dbname=prova mycity-elenco-foto_<data>.dump
   psql -d prova -c "SELECT bucket_id, count(*) FROM storage.objects GROUP BY 1;"
   ```

   Gli utenti stanno in un terzo file (`mycity_<data>_utenti.dump[.gpg]`) e
   vanno rimessi nello stesso database di prova: senza, ordini e negozi tornano
   senza nessuno a cui appartengano. Dentro ci sono tre tabelle: le persone, il
   loro collegamento con Google e i secondi fattori.

   ```bash
   psql -d prova -c "CREATE SCHEMA IF NOT EXISTS auth;"
   pg_restore --no-owner --no-acl --dbname=prova mycity_<data>_utenti.dump
   psql -d prova -c "SELECT count(*) FROM auth.users;"
   psql -d prova -c "SELECT provider, count(*) FROM auth.identities GROUP BY 1;"
   psql -d prova -c "SELECT count(*) FROM auth.mfa_factors;"
   ```

   Se chi entra con Google c'è fra gli utenti ma non fra le identità, il
   ripristino non è finito: quelle persone non rientrerebbero come prima. Chi
   aveva acceso la doppia verifica va controllato allo stesso modo — se i
   fattori sono zero e prima non lo erano, si ritroverebbe senza protezione
   senza che nessuno glielo dica.

4. **Smoke test app**
   - Cambia env `NEXT_PUBLIC_SUPABASE_URL` localmente al project test
   - `npm run dev`
   - Test: signup, login, search, add to cart, checkout (test mode)

5. **Misura tempi**

   | Step | Tempo |
   |---|---|
   | Crea project | 2 min |
   | Restore | ___ min |
   | Verifica integrità | 5 min |
   | Smoke test | 10 min |
   | **Totale** | ___ min |

6. **Distruggi project test**
   - Supabase → Settings → Delete project
   - **Documenta tempo totale in questo file** (sezione storico)

---

## 5. Recovery di emergenza (DR plan)

### Scenario: DB produzione corrotto / cancellato per errore

**Step-by-step (tempo target: 30 min)**:

1. **STOP scritture**: metti app in modalità manutenzione
   - Vercel → progetto → Settings → Environment Variables → `MAINTENANCE_MODE=true`
     (TODO implementare se manca)

2. **Trigger restore PITR**:
   - Supabase → Database → Backups → "Restore to point in time"
   - Seleziona timestamp pre-incidente
   - Conferma — questo **sovrascrive** il DB attuale

3. **Verifica restore completato**:
   - Aspetta notifica email Supabase
   - Esegui count query (vedi sezione 4)

4. **Riprendi traffico**:
   - Vercel → variabili d'ambiente → `MAINTENANCE_MODE=false`
   - Verifica app risponde correttamente

5. **Post-mortem**:
   - Scrivi cosa è successo, perché, come prevenire
   - Aggiungi safeguard (es. RLS più restrittiva, conferma DELETE in admin)

### Scenario: Repo GitHub corrotto / account compromesso

1. Tutti i branch locali sui tuoi PC sono backup
2. Push su nuovo repo GitHub (tu o team)
3. Vercel ripubblica dopo aver aggiornato il git URL
4. Rotate tutte le secret (variabili d'ambiente su Vercel)

### Scenario: Vercel down (raro ma possibile)

1. Setup mirror su Vercel (1h prep)
2. DNS Netsons → sposta il CNAME su un altro fornitore gia' pronto
3. TTL Netsons di solito 1h → totale downtime ~2h

---

## 6. Disaster Recovery Test Log

| Data | Tipo test | Tempo restore | Successo | Note |
|---|---|---|---|---|
| TBD | First drill | __ | __ | Da eseguire questa settimana |

---

## 7. Rotation secrets

### Quando ruotare

- Ogni 6 mesi (preventivo)
- Subito se sospetto leak
- Subito se employee/collaboratore lascia con accesso

### Cosa ruotare

| Secret | Dove | Procedura rotation |
|---|---|---|
| Supabase service role | Vercel env | Supabase Dashboard → Settings → API → Reset |
| Stripe secret | Vercel env | Stripe Dashboard → Developers → API keys → Roll |
| Stripe webhook secret | Vercel env | Stripe Dashboard → Webhooks → reveal/rotate |
| Resend API key | Vercel env | Resend dashboard → API Keys → revoke + new |
| Anthropic API key | Vercel env | console.anthropic.com → Settings → Keys |
| CRON_SECRET | Vercel env + cron-job.org | Generate random 32 char + update both |
| Cloudflare Turnstile | Vercel env | Turnstile dashboard → Sites → rotate |

---

## 8. Checklist trimestrale

- [ ] Restore drill eseguito (vedi sezione 4)
- [ ] Tempi documentati nel log (sezione 6)
- [ ] Secret più vecchi di 6 mesi ruotati (sezione 7)
- [ ] Dump SQL manuale fatto e archiviato cloud-encrypted
- [ ] Restore tempi target < 30 min confermato
- [ ] Riga `esito-foto:` dell'ultima copia notturna letta (§3): se dice ancora
      `non-configurato`, le immagini non hanno nessuna copia

---

*Documento da aggiornare ad ogni cambio architettura o nuovo vendor critico.*
