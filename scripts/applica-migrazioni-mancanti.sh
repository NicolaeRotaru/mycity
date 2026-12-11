#!/usr/bin/env bash
# =============================================================================
# Applica al database SOLO le migrazioni che non ci sono ancora, e le registra.
# =============================================================================
# Uso:  SUPABASE_DB_URL=postgres://... bash scripts/applica-migrazioni-mancanti.sh
#
# PERCHE' ESISTE (radiografia del 27/8/2026, difetto 69).
#
# Il passo del rilascio applicava TUTTI i file, ogni volta, con un ciclo:
#
#   for f in $(ls migrations/*.sql | sort -V); do psql -v ON_ERROR_STOP=1 -f "$f"; done
#
# Il commento sopra dichiarava «le migrazioni del progetto sono idempotenti».
# Non e' vero: 001 contiene `CREATE TABLE public.profiles (` e 002
# `CREATE TABLE public.categories (`, senza `IF NOT EXISTS`. Su un database che
# quelle tabelle ce le ha gia' — cioe' la produzione — psql risponde «relation
# already exists» e con ON_ERROR_STOP=1 il passo muore sul PRIMO file.
#
# Secondo difetto, indipendente: quel ciclo non registrava niente in
# `supabase_migrations.schema_migrations`. Il cancello subito dopo
# (`npm run db:check-drift`) legge proprio quella tabella: avrebbe trovato tutte
# le migrazioni «non applicate» e bloccato comunque il rilascio.
#
# Il giorno in cui si configurano i segreti per rendere sicuro il rilascio, i
# rilasci si fermerebbero del tutto — proprio mentre si spegne la strada
# vecchia. Qui si applica e si registra solo cio' che manca, come fa
# tests/sql/harness/apply.sh per il database di prova.
#
# LA PROVA: gira due volte di fila nella CI (job «Controlli database»). La
# seconda deve applicare zero file e uscire verde: l'idempotenza si prova, non
# si dichiara in un commento.
# =============================================================================
set -euo pipefail

DB="${SUPABASE_DB_URL:-}"
if [ -z "$DB" ]; then
  echo "✗ manca SUPABASE_DB_URL" >&2
  exit 1
fi

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
# La cartella si puo' cambiare solo per le prove (CARTELLA_MIGRAZIONI): il rilascio non la imposta.
MIG="${CARTELLA_MIGRAZIONI:-$ROOT/migrations}"

# 15/10/2026 (R53) — Il primo contatto col database. Se non va, si dice dove
# guardare: dalla CI il segreto SUPABASE_DB_URL e' rimasto per due mesi sulla
# connessione diretta di Supabase (solo IPv6), che da GitHub Actions non si
# raggiunge — e psql risponde solo «Network is unreachable».
#
# Il consiglio dipende da quello che psql ha detto davvero (collaudo del
# 15/10): mandare al Session pooler chi ha solo sbagliato la password lo fa
# girare a vuoto. L'errore di psql si stampa sempre sopra il consiglio, ma
# SENZA la password (secondo collaudo del 15/10): con una riga scritta male
# psql la ripete, intera o a pezzi — «invalid percent-encoded token:
# "Pa%ZZSegreto9"», «could not translate host name "Segreto9@…"» — e GitHub
# nei log nasconde solo il segreto intero, non i suoi pezzi. Era cosi' anche
# prima; il controllo della deriva la oscurava gia', questo script no.
#
# senza_password: toglie dal testo la password della riga (tutto quello che
# sta fra il primo «:» dopo «://» e l'ultima «@») e ogni suo pezzo di almeno
# quattro caratteri, spezzandola dove la riga si spezza (@ : / ? #), e
# qualunque «://utente:segreto@» rimasto.
senza_password() {
  local testo="$1" resto credenziali segreto decodificato pezzo
  local -a pezzi=() altri=()
  resto="${DB#*://}"
  if [ "$resto" != "$DB" ] && [[ "$resto" == *@* ]]; then
    credenziali="${resto%@*}"
    if [[ "$credenziali" == *:* ]]; then
      segreto="${credenziali#*:}"
      # Anche la forma decodificata (p%40ss → p@ss), se psql la ripetesse cosi'.
      decodificato="$(printf '%b' "${segreto//%/\\x}" 2>/dev/null || true)"
      # `read -a` spezza senza espandere * e ? come nomi di file.
      IFS='@:/?#' read -r -a pezzi <<< "$segreto" || true
      IFS='@:/?#' read -r -a altri <<< "$decodificato" || true
      for pezzo in "$segreto" "$decodificato" ${pezzi[@]+"${pezzi[@]}"} ${altri[@]+"${altri[@]}"}; do
        if [ "${#pezzo}" -ge 4 ]; then
          testo="${testo//"$pezzo"/***}"
        fi
      done
    fi
  fi
  printf '%s' "$testo" | sed -E 's#://[^@[:space:]]*@#://***@#g'
}

if ! ERRORE_COLLEGAMENTO="$(psql "$DB" -q -v ON_ERROR_STOP=1 2>&1 >/dev/null <<'SQL'
CREATE SCHEMA IF NOT EXISTS supabase_migrations;
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (
  version text PRIMARY KEY,
  name    text,
  statements text[]
);
SQL
)"; then
  [ -n "$ERRORE_COLLEGAMENTO" ] && printf '%s\n' "$(senza_password "$ERRORE_COLLEGAMENTO")" >&2
  echo "✗ non riesco a collegarmi al database: nessuna migrazione applicata." >&2
  # Prima la password: se il server l'ha rifiutata, la rete ci e' arrivata —
  # anche sulla connessione diretta, da un computer che l'IPv6 ce l'ha.
  case "$ERRORE_COLLEGAMENTO" in
    *"password authentication failed"*|*"no password supplied"*|*"Tenant or user not found"*)
      echo "  Il database risponde, ma rifiuta utente o password: controlla la password in SUPABASE_DB_URL. Nella riga del pooler l'utente e' postgres.<progetto>, non solo postgres." >&2
      exit 1
      ;;
  esac
  case "$ERRORE_COLLEGAMENTO" in
    *"Network is unreachable"*|*"Cannot assign requested address"*|*"Address family not supported"*)
      RETE_IPV6=1 ;;
    *) RETE_IPV6=0 ;;
  esac
  case "$DB" in
    *@db.*.supabase.co*) RETE_IPV6=1 ;;
  esac
  if [ "$RETE_IPV6" = "1" ]; then
    echo "  Da GitHub Actions SUPABASE_DB_URL deve essere la riga del «Session pooler» (IPv4): Supabase → pannello Connect → riquadro «Session pooler», porta 5432. La connessione diretta db.<progetto>.supabase.co risponde solo in IPv6 e da li' non si raggiunge." >&2
  else
    case "$ERRORE_COLLEGAMENTO" in
      *"could not translate host name"*)
        echo "  Il nome della macchina in SUPABASE_DB_URL non si trova: controlla l'indirizzo." >&2 ;;
      *"invalid percent-encoded token"*|*"invalid URI query parameter"*|*"invalid integer value"*|*"missing \"=\" after"*)
        echo "  La riga in SUPABASE_DB_URL non si legge. Di solito e' la password: se contiene # / ? @ : % vanno scritti codificati (# → %23, / → %2F, ? → %3F, @ → %40, : → %3A, % → %25)." >&2 ;;
      *)
        echo "  Il motivo e' nell'errore di psql qui sopra." >&2 ;;
    esac
  fi
  exit 1
fi

# =============================================================================
# CONTROLLO PREVENTIVO: il database che ha una storia PRIMA del registro
# =============================================================================
# COSA E' SUCCESSO DAVVERO (misurato il 7/9/2026 sulla produzione, in sola
# lettura, e poi riprodotto in locale su una copia fedele).
#
# La produzione ha 90 righe in `supabase_migrations.schema_migrations`, tutte
# con `version` a timestamp (20260529013234) e `name` descrittivo
# (payout_reversal_and_disputes). I file in `migrations/` si chiamano invece
# `001_create_tables.sql`, cioe' version `001` e name `create_tables`. La regola
# di salto qui sotto e' `version = '001' OR name = 'create_tables'`: in
# produzione nessuna delle due combacia, quindi la 001 risulta DA APPLICARE.
#
# Ma `001_create_tables.sql` contiene `CREATE TABLE public.profiles (` senza
# IF NOT EXISTS, e in produzione `public.profiles` esiste (9 righe). Con
# ON_ERROR_STOP=1 e `set -e`, questo script muore sul PRIMO file:
#
#   ▶ applico 001_create_tables.sql
#   psql: ERROR:  relation "profiles" already exists
#   (uscita 3, zero migrazioni applicate)
#
# Cioe': la riparazione che la scheda del difetto bloccante prescrive
# («lanciare una volta questo script contro produzione, e' idempotente»)
# NON funziona sulla produzione. E' idempotente sul database di PROVA, che
# `tests/sql/harness/apply.sh` costruisce applicando i file in ordine e
# registrandoli tutti: li' ogni file e' registrato col suo numero, quindi viene
# saltato. La produzione quella storia non ce l'ha: e' nata prima del registro.
#
# Misurato anche quanto sarebbe costato tirare dritto: riapplicando i 149 file
# a un database che li ha gia' tutti, 13 si rompono (001, 002, 020, 024, 036,
# 056, 059, 060, 085, 097, 104, 114, 115). «Riapplica tutto» non e' mai
# un'operazione sicura su questo repo.
#
# COSA FA QUESTO CONTROLLO. Riconosce il database nato prima del registro — il
# registro non e' vuoto, ma non conosce la PRIMA migrazione della cartella — e
# si FERMA prima di toccare qualsiasi cosa, spiegando cosa fare. Un rifiuto
# pulito al posto di un'esplosione a meta' strada.
#
# Non si ferma: su un database nuovo (registro vuoto -> si applica tutto da
# capo) e su un database la cui storia e' tracciata dall'inizio (registro che
# conosce la prima migrazione -> il salto per nome/numero funziona).
PRIMA_MIGRAZIONE="$(basename "$(ls "$MIG"/*.sql | LC_ALL=C sort | head -1)")"
PRIMA_VERSIONE="${PRIMA_MIGRAZIONE%%_*}"
PRIMA_NOME="${PRIMA_MIGRAZIONE#*_}"; PRIMA_NOME="${PRIMA_NOME%.sql}"

righe_registro="$(psql "$DB" -X -A -t -v ON_ERROR_STOP=1 \
  -c "SELECT count(*) FROM supabase_migrations.schema_migrations")"
conosce_la_prima="$(psql "$DB" -X -A -t -v ON_ERROR_STOP=1 \
  -c "SELECT 1 FROM supabase_migrations.schema_migrations
       WHERE version = '$PRIMA_VERSIONE' OR name = '$PRIMA_NOME' LIMIT 1")"

if [ "$righe_registro" -gt 0 ] && [ -z "$conosce_la_prima" ]; then
  cat >&2 <<FINE
✗ MI FERMO: questo database ha una storia precedente al registro delle migrazioni.

  Il registro ha $righe_registro migrazioni, ma non conosce la prima della
  cartella ($PRIMA_MIGRAZIONE). Se andassi avanti proverei ad applicarla,
  e fallirei subito: contiene CREATE senza IF NOT EXISTS su tabelle che questo
  database ha gia'.

  Cosa fare, una volta sola, prima di rilanciarmi:
  registrare come applicate le migrazioni che il database ha gia' (il
  «baseline»), senza rieseguirle. La procedura misurata e la lista esatta
  stanno in  docs/migrazioni-baseline-produzione.md

  Nessuna migrazione e' stata applicata. Il database non e' stato toccato.
FINE
  exit 2
fi

# =============================================================================
# PRIMA SI CONTA, POI SI TOCCA
# =============================================================================
# Il primo giro guarda soltanto: quali file il registro non conosce. Il secondo
# applica. In mezzo c'e' il tetto qui sotto, che decide prima di qualsiasi
# scrittura.
# R01-022 (12/11/2026) — L'AVVISO USCIVA DA UNA PORTA CHE NESSUNO LEGGEVA.
#
# Gli avvisi sulle migrazioni andavano solo sullo standard error, e il rilascio
# (deploy-dopo-ci.yml) tiene e riassume solo lo standard output: nel riepilogo
# del rilascio non comparivano mai. Adesso escono da tutte e due le porte, e su
# quella d'uscita con la forma «::warning::», che GitHub mostra in cima al lavoro.
avviso_migrazione() {
  echo "  $1" >&2
  echo "::warning::$1"
}

saltate=0
DA_APPLICARE=()
# R01-024 (12/11/2026) — UN NOME UGUALE NON VUOL DIRE «GIA' APPLICATA».
#
# Il registro si interroga per numero OPPURE per nome, perche' i due elenchi storici non sono
# allineati al 100% (migrazioni rinumerate). Ma una migrazione NUOVA con lo stesso nome di una
# vecchia (per esempio 250_minori.sql dopo 127_minori.sql) trovava la riga della vecchia e si
# saltava per sempre, con tutti i controlli verdi. Adesso il nome conta solo se il numero di
# quella riga NON e' il numero di un altro file della cartella: cioe' solo per una rinumerazione
# vera, mai per un omonimo.
PREFISSI_DEL_DEPOSITO="$(for g in "$MIG"/*.sql; do b="$(basename "$g")"; printf "'%s'," "${b%%_*}"; done)"
PREFISSI_DEL_DEPOSITO="${PREFISSI_DEL_DEPOSITO%,}"
# 5/11/2026 — Lo stesso ordine della ricostruzione della CI e del generatore dei tipi: byte per
# byte (LC_ALL=C), cosi' 108_ viene prima di 108b_ (sort -V faceva il contrario).
for f in $(ls "$MIG"/*.sql | LC_ALL=C sort); do
  name="$(basename "$f")"
  versione="${name%%_*}"
  descrizione="${name#*_}"; descrizione="${descrizione%.sql}"

  gia="$(psql "$DB" -X -A -t -v ON_ERROR_STOP=1 \
    -c "SELECT 1 FROM supabase_migrations.schema_migrations
         WHERE version = '$versione'
            OR (name = '$descrizione' AND version NOT IN ($PREFISSI_DEL_DEPOSITO)) LIMIT 1")"
  if [ -n "$gia" ]; then
    saltate=$((saltate + 1))
    continue
  fi
  DA_APPLICARE+=("$f")
done

# =============================================================================
# IL TETTO DEL RILASCIO AUTOMATICO (15/10/2026)
# =============================================================================
# COSA SAREBBE SUCCESSO. Il 15/10 la produzione era indietro di 48 migrazioni (vedi
# docs/migrazioni-baseline-produzione.md). Il rilascio dopo la CI
# (.github/workflows/deploy-dopo-ci.yml) lancia questo script prima di
# pubblicare. Il giorno in cui si mettono su GitHub i segreti di Vercel e la
# riga giusta del database, la prima unione su main — anche «un cambio
# innocuo» per provare il rilascio — le avrebbe applicate tutte e 48 da sola,
# senza nessuno davanti.
#
# Fra quelle c'e' la 161, che chiude ai clienti la lettura dei negozi dalla
# tabella `profiles`. Il codice pubblicato oggi legge il negozio proprio da li'
# (lib/queries/catalogo.ts, la scheda prodotto): applicata prima che sia online
# il codice che legge la vista `seller_public_profiles`, ogni scheda prodotto
# direbbe «Prodotto non disponibile» a chiunque compri. E il riallineamento
# grande va fatto a bassa attivita', nello stesso giro, con la firma di Nicola:
# lo dice la procedura.
#
# COSA FA. Con MASSIMO_MIGRAZIONI impostato (lo imposta il rilascio
# automatico), se ne mancano di piu' si ferma PRIMA di applicare qualsiasi cosa,
# con uscita 4 e l'elenco. Un rilascio normale porta le sue migrazioni — finora
# mai piu' di 15 in una volta sola — quindi il tetto non lo tocca. Senza la
# variabile (la CI che ricostruisce da zero, o chi lancia a mano la procedura)
# non cambia niente.
MASSIMO="${MASSIMO_MIGRAZIONI:-}"
if [ -n "$MASSIMO" ]; then
  case "$MASSIMO" in
    *[!0-9]*)
      echo "✗ MASSIMO_MIGRAZIONI deve essere un numero intero, non «$MASSIMO». Non ho applicato niente." >&2
      exit 1
      ;;
  esac
  if [ "${#DA_APPLICARE[@]}" -gt "$MASSIMO" ]; then
    cat >&2 <<FINE
✗ MI FERMO: al database mancano ${#DA_APPLICARE[@]} migrazioni, e da qui ne applico al massimo $MASSIMO.

  Un rilascio normale porta poche migrazioni. Cosi' tante vogliono dire che il
  database e' rimasto indietro: e' il riallineamento descritto in
  docs/migrazioni-baseline-produzione.md, che si fa a mano, una volta, a bassa
  attivita' e con la firma di Nicola. Alcune di queste migrazioni chiudono
  porte che il codice gia' online potrebbe ancora usare: la procedura dice in
  che ordine farlo.

  Nessuna migrazione e' stata applicata. Il database non e' stato toccato.
  Quelle che mancano:
FINE
    for f in "${DA_APPLICARE[@]}"; do echo "    - $(basename "$f")" >&2; done
    exit 4
  fi
fi

# =============================================================================
# R13-004 (11/12/2026) — UN LANCIO ALLA VOLTA, E LA REGISTRAZIONE COL SUO FILE
# =============================================================================
# COSA SUCCEDEVA. Il file si applicava e si registrava DOPO, nello stesso psql.
# Per i file con un COMMIT loro (102 su 302 l'11/12/2026) quel COMMIT chiudeva
# la transazione, e la registrazione girava dopo, da sola: se cadeva (il registro
# che rifiuta la riga, la rete del pooler che si chiude proprio li') la
# migrazione restava fatta ma non segnata, e il rilascio dopo si fermava su
# «already exists». E senza un lucchetto due lanci insieme (il rilascio e un
# lancio a mano) passavano tutti e due il controllo qui sopra e applicavano due
# volte la stessa migrazione; ON CONFLICT DO NOTHING nascondeva il doppione.
#
# COSA FA ADESSO, file per file, in UNA sessione psql:
#  1. prende un lucchetto di SESSIONE (pg_advisory_lock, non quello di
#     transazione, che il primo COMMIT del file scioglierebbe) e lo tiene finche'
#     psql esce, cioe' a file applicato e registrato;
#  2. col lucchetto in mano richiede al registro: se un altro lancio l'ha appena
#     applicata, la salta e lo dice, invece di riapplicarla;
#  3. applica e registra in uno di tre modi, secondo come il file tiene le sue
#     transazioni (lo legge TRANSAZIONI_DEL_FILE, qui sotto):
#     - «nessuno» (nessun COMMIT suo): file e registrazione nella stessa
#       transazione, come prima. Se si rompe: niente oggetti e niente riga.
#     - «solo_notify» (un solo COMMIT, e dopo solo NOTIFY o commenti): la
#       registrazione va PRIMA del file, dentro la transazione che il COMMIT del
#       file conferma. Si confermano insieme, o non si conferma niente.
#     - «altro» (tutto il resto: lavoro dopo il COMMIT, piu' COMMIT, END,
#       ROLLBACK, COMMIT WORK, CONCURRENTLY, VACUUM, comandi di psql, SET
#       TRANSACTION o BEGIN con le sue opzioni, che vogliono stare in testa alla
#       transazione, un form feed, un tab verticale o un \r da solo, che per
#       PostgreSQL sono spazi e possono nascondere un COMMIT, o un file
#       che non si legge con certezza): la registrazione resta DOPO il file, e
#       quindi entra solo se il file arriva in fondo. Prima di toccare il file la
#       si prova e la si annulla: se il registro la rifiuta, il file non parte.
#       Resta solo la rete che cade fra la fine del file e la registrazione: li'
#       il file e' fatto e non segnato, e il giro dopo si ferma rosso, mai verde
#       su una migrazione a meta' (un file che conferma da solo i suoi pezzi non
#       si puo' rendere tutto-o-niente da fuori).
#  Nel testo del file non si aggiunge niente. Nel dubbio la lettura sceglie
#  «altro»: un falso allarme porta solo alla strada «applica, poi registra», che
#  non lascia mai una migrazione registrata a meta'.
#
# Il lucchetto lo tiene il database: vale fra tutti i lanci sullo stesso
# database, da qualunque strada arrivino. Col Transaction pooler (porta 6543) un
# lucchetto di sessione non regge: questo script si usa col Session pooler.
#
# TRANSAZIONI_DEL_FILE legge il file come lo legge PostgreSQL: salta i commenti
# (-- e /* */), le stringhe ('...', E'...', "...") e i corpi $$...$$ o
# $tag$...$tag$, e guarda la prima parola di ogni istruzione, maiuscola o
# minuscola che sia. Un «COMMIT;» dentro il corpo di una procedura non e' un
# COMMIT del file. Stampa la classe e, per «altro», la riga che l'ha decisa.
IFS= read -r -d '' TRANSAZIONI_DEL_FILE <<'AWK' || true
function chiudi(   s, parole, w, tipo) {
  s = toupper(stmt); gsub(/[ \t]+/, " ", s); sub(/^ /, "", s); sub(/ $/, "", s)
  if (s != "") {
    split(s, parole, " "); w = parole[1]
    tipo = "lavoro"
    if (s == "COMMIT" || s == "COMMIT WORK" || s == "COMMIT TRANSACTION") tipo = "commit"
    else if (w == "COMMIT" || w == "END" || w == "ROLLBACK" || w == "ABORT" || w == "PREPARE" || w == "SAVEPOINT" || w == "RELEASE") tipo = "fine"
    else if (w == "NOTIFY") tipo = "notify"
    else if (w == "VACUUM" || w == "CALL" || s ~ /(^| )CONCURRENTLY( |$)/ || s ~ /^(CREATE|DROP|ALTER) (DATABASE|TABLESPACE|SYSTEM)( |$)/) tipo = "fine"
    # In testa alla transazione: dopo la registrazione darebbero «must be called before any query».
    else if (s ~ /^(SET|RESET)( LOCAL| SESSION)? (TRANSACTION|SESSION CHARACTERISTICS)/ || ((w == "BEGIN" || w == "START") && s != "BEGIN" && s != "BEGIN WORK" && s != "BEGIN TRANSACTION" && s != "START TRANSACTION")) tipo = "fine"
    n++; tipi[n] = tipo; righe[n] = riga1
  }
  stmt = ""; riga1 = ""
}
{
  linea = $0; sub(/\r$/, "", linea)
  if (linea ~ /[\f\v\r]/) strani = 1
  lung = length(linea); i = 1
  while (i <= lung) {
    c = substr(linea, i, 1)
    if (dq != "") {
      if (c == "$" && substr(linea, i, length(dq)) == dq) {
        i += length(dq); dq = ""
        if (toupper(corpo) ~ /(^|[^A-Z0-9_])(COMMIT|ROLLBACK)([^A-Z0-9_]|$)/) corpo_tx = 1
        corpo = ""; continue
      }
      corpo = corpo c; i++; continue
    }
    if (bc > 0) {
      if (substr(linea, i, 2) == "*/") { bc--; i += 2; continue }
      if (substr(linea, i, 2) == "/*") { bc++; i += 2; continue }
      i++; continue
    }
    if (sq) {
      if (sq == 2 && c == "\\") { i += 2; continue }
      if (c == "'") sq = 0
      i++; continue
    }
    if (di) { if (c == "\"") di = 0; i++; continue }
    if (substr(linea, i, 2) == "--") break
    if (substr(linea, i, 2) == "/*") { bc = 1; i += 2; continue }
    if (c == "\\") { meta = 1; if (motivo_meta == "") motivo_meta = linea; break }
    prima = (i > 1) ? substr(linea, i - 1, 1) : " "
    if (stmt ~ /^[ \t]*$/ && c !~ /[ \t;]/) riga1 = linea
    if (c == "'") {
      sq = 1
      if (prima ~ /[Ee]/ && (i < 3 || substr(linea, i - 2, 1) !~ /[A-Za-z0-9_$]/)) sq = 2
      stmt = stmt " S "; i++; continue
    }
    if (c == "\"") { di = 1; stmt = stmt " I "; i++; continue }
    if (c == "$" && prima !~ /[A-Za-z0-9_$]/) {
      resto = substr(linea, i)
      if (match(resto, /^\$[A-Za-z_][A-Za-z_0-9]*\$/) || match(resto, /^\$\$/)) {
        dq = substr(resto, 1, RLENGTH); i += RLENGTH; stmt = stmt " C "; continue
      }
    }
    if (c == ";") { chiudi(); i++; continue }
    stmt = stmt c; i++
  }
  stmt = stmt " "
  if (dq != "") corpo = corpo "\n"
}
END {
  if (stmt !~ /^[ \t]*$/) chiudi()
  ncommit = 0; primo = 0; dopo = ""; motivo = ""
  for (k = 1; k <= n; k++) {
    if (tipi[k] == "commit") { ncommit++; if (!primo) primo = k }
    else if (tipi[k] == "fine" && motivo == "") motivo = righe[k]
  }
  if (primo) for (k = primo + 1; k <= n; k++) if (tipi[k] != "notify") { dopo = righe[k]; break }
  if (dq != "" || sq || di || bc > 0) { classe = "altro"; motivo = "virgolette, commento o corpo $$ non chiuso" }
  else if (strani) { classe = "altro"; motivo = "un form feed, un tab verticale o un \\r da solo, che per PostgreSQL sono spazi" }
  else if (meta) { classe = "altro"; motivo = motivo_meta }
  else if (motivo != "") classe = "altro"
  else if (ncommit == 0) classe = "nessuno"
  else if (dopo != "") { classe = "altro"; motivo = dopo }
  else if (corpo_tx) { classe = "altro"; motivo = "un COMMIT o un ROLLBACK dentro un corpo $$" }
  else classe = "solo_notify"
  sub(/^[ \t]+/, "", motivo)
  printf "%s\t%s\n", classe, motivo
}
AWK

applicate=0
# Gli errori di psql passano da qui, e poi sullo standard error come prima: serve a riconoscere il
# lancio che trova la migrazione appena registrata da un altro (punto 2 qui sopra).
ERRORI_PSQL="$(mktemp)"
trap 'rm -f "$ERRORI_PSQL"' EXIT

for f in ${DA_APPLICARE[@]+"${DA_APPLICARE[@]}"}; do
  name="$(basename "$f")"
  versione="${name%%_*}"
  descrizione="${name#*_}"; descrizione="${descrizione%.sql}"

  # Si richiede al registro anche qui, file per file come prima: se un file
  # appena applicato avesse registrato anche questo (stesso nome, numero
  # diverso), lo si salta invece di riapplicarlo.
  gia="$(psql "$DB" -X -A -t -v ON_ERROR_STOP=1 \
    -c "SELECT 1 FROM supabase_migrations.schema_migrations
         WHERE version = '$versione'
            OR (name = '$descrizione' AND version NOT IN ($PREFISSI_DEL_DEPOSITO)) LIMIT 1")"
  if [ -n "$gia" ]; then
    saltate=$((saltate + 1))
    continue
  fi

  echo "▶ applico $name"
  # QUANTO VALE DAVVERO "UNA TRANSAZIONE SOLA" (misurato il 6/9/2026).
  #
  # Se il file apre una sua transazione con BEGIN e la chiude con COMMIT, quel
  # COMMIT chiude anche quella dello script: quello che segue si conferma per
  # conto suo. In quasi tutti questi file dopo il COMMIT resta solo NOTIFY, e li'
  # il danno e' nullo; ma la 115 e la 117 (contate il 12/11/2026, R01-023) dopo
  # il COMMIT aprono un altro BEGIN e fanno lavoro vero: se quel pezzo si rompe,
  # la prima meta' resta applicata e la migrazione non si registra. Per questo ci
  # sono due avvisi: uno leggero per «solo_notify», uno forte per «altro» (vedi
  # R13-004 qui sopra). Applicazione e registrazione stanno nello stesso psql
  # (R02-004): prima erano due connessioni, e un intoppo fra le due lasciava la
  # migrazione applicata ma non registrata.
  #
  # 13/11/2026 (R16-003) — L'IMPRONTA DEL FILE ENTRA NEL REGISTRO. Nella colonna
  # `statements` si scrive l'md5 del file, come commento SQL «-- md5:<impronta>»
  # (se uno strumento rieseguisse le istruzioni registrate, un commento non fa
  # niente). Il controllo della deriva (scripts/check-migration-drift.mjs) la
  # confronta con il file di oggi: una migrazione cambiata dopo essere stata
  # applicata non passa piu' verde.
  classe=""; motivo=""
  IFS=$'\t' read -r classe motivo <<< "$(awk "$TRANSAZIONI_DEL_FILE" "$f")" || true
  case "$classe" in
    nessuno|solo_notify) ;;
    *) classe="altro"; motivo="${motivo:-non riesco a leggere con certezza le sue transazioni}" ;;
  esac
  if [ "$classe" = "solo_notify" ]; then
    avviso_migrazione "⚠ $name contiene un COMMIT suo: dopo resta solo NOTIFY, quindi una rottura a meta' non lascia lavoro a meta'. La registrazione entra con quel COMMIT."
  elif [ "$classe" = "altro" ]; then
    avviso_migrazione "⚠⚠ $name tiene da solo le sue transazioni («$(printf '%s' "$motivo" | head -c 60)»): se si rompe dopo un suo COMMIT, la prima parte resta applicata e la migrazione non si registra (si registra solo se il file arriva in fondo). Controlla lo schema a mano se questo passo fallisce."
  fi
  impronta="$( (md5sum "$f" 2>/dev/null || md5 -r "$f") | cut -d' ' -f1)"
  # Senza ON CONFLICT DO NOTHING: col lucchetto e il ricontrollo una riga gia' presente qui vuol
  # dire qualcosa di storto, e deve fermare il passo invece di sparire.
  registra="INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
        VALUES ('$versione', '$descrizione', ARRAY['-- md5:$impronta'])"
  azioni=(
    -c "DO \$\$ BEGIN PERFORM pg_advisory_lock(hashtext('applica-migrazioni-mancanti')); END \$\$"
    -c "DO \$\$ BEGIN
          IF EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations
                      WHERE version = '$versione'
                         OR (name = '$descrizione' AND version NOT IN ($PREFISSI_DEL_DEPOSITO))) THEN
            RAISE EXCEPTION 'MIGRAZIONE_GIA_REGISTRATA_DA_UN_ALTRO_LANCIO';
          END IF;
        END \$\$"
  )
  case "$classe" in
    nessuno)     azioni+=(-c "BEGIN" -f "$f" -c "$registra; COMMIT") ;;
    solo_notify) azioni+=(-c "BEGIN" -c "$registra" -f "$f") ;;
    *)           azioni+=(-c "BEGIN; $registra; ROLLBACK" -c "BEGIN" -f "$f" -c "$registra; COMMIT") ;;
  esac
  esito=0
  psql "$DB" -X -q -v ON_ERROR_STOP=1 "${azioni[@]}" 2> "$ERRORI_PSQL" || esito=$?
  if [ "$esito" -ne 0 ] && grep -q 'MIGRAZIONE_GIA_REGISTRATA_DA_UN_ALTRO_LANCIO' "$ERRORI_PSQL"; then
    echo "  ↷ $name l'ha appena applicata e registrata un altro lancio, mentre aspettavo il mio turno: la salto."
    saltate=$((saltate + 1))
    continue
  fi
  cat "$ERRORI_PSQL" >&2
  [ "$esito" -eq 0 ] || exit "$esito"
  applicate=$((applicate + 1))
done

echo "▶ applicate $applicate · gia' presenti $saltate"
