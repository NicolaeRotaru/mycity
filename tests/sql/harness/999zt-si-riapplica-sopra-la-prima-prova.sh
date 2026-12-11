#!/usr/bin/env bash
# =============================================================================
# 10/12/2026 — La 999zt si riapplica sopra la sua prima versione di prova.
# =============================================================================
# Uso:  tests/sql/harness/999zt-si-riapplica-sopra-la-prima-prova.sh [nome_database]
#
# Sesto collaudo (A-m2). La 999zt dice «si può rieseguire», ma sopra la sua prima versione di
# prova (commit b364567 del branch) cadeva: la tabella `siti_dal_pulsante` c'era già senza la
# colonna `nome_richiesto`, il CREATE TABLE IF NOT EXISTS non la aggiungeva e il vincolo su quella
# colonna rispondeva «column "nome_richiesto" does not exist». Un database di prova (o un ramo di
# Supabase) che aveva preso la prima versione restava a metà.
# COSA PROVA:
#   ① costruisce il database dalle migrazioni e lo riporta alla forma della prima versione: niente
#      `nome_richiesto`, il registro senza «restituita», i due indici di allora, un sito online dentro;
#   ② la 999zt di adesso si applica sopra, due volte;
#   ③ la colonna c'è, il sito di prima è ancora lì, il pulsante prende una corsa.
# =============================================================================
set -uo pipefail

DB="${1:-mycity_prova_999zt}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
LA999ZT="$ROOT/migrations/999zt_il_sito_dal_pulsante_del_negozio.sql"

pulisci() { psql -q -d postgres -c "DROP DATABASE IF EXISTS $DB WITH (FORCE);" >/dev/null 2>&1; }
muori()   { echo "✗ $1"; pulisci; exit 1; }
sql()     { psql -q -X -t -A -d "$DB" -v ON_ERROR_STOP=1 -c "$1" 2>&1; }

[ -f "$LA999ZT" ] || muori "non trovo $LA999ZT"
bash "$HERE/apply.sh" "$DB" >/dev/null || muori "le migrazioni non si applicano"

NEGOZIO='99999999-0000-4000-8000-0000000099a1'
sql "INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('$NEGOZIO', 'prima-prova@test.it', '{\"role\":\"seller\"}');" >/dev/null || muori "negozio non creato"

# ① La forma della prima versione (b364567).
sql "ALTER TABLE public.siti_dal_pulsante DROP CONSTRAINT IF EXISTS siti_dal_pulsante_nome_richiesto_giusto;
     ALTER TABLE public.siti_dal_pulsante DROP COLUMN nome_richiesto;
     ALTER TABLE public.richieste_sito_dal_pulsante DROP CONSTRAINT richieste_sito_dal_pulsante_stato_ammesso;
     ALTER TABLE public.richieste_sito_dal_pulsante ADD CONSTRAINT richieste_sito_dal_pulsante_stato_ammesso CHECK (stato IN ('partita', 'non_partita'));
     DROP INDEX public.richieste_sito_dal_pulsante_del_giorno;
     DROP INDEX public.richieste_sito_dal_pulsante_del_negozio;
     CREATE INDEX richieste_sito_dal_pulsante_per_giorno ON public.richieste_sito_dal_pulsante (giorno) WHERE stato = 'partita';
     CREATE INDEX richieste_sito_dal_pulsante_per_negozio ON public.richieste_sito_dal_pulsante (seller_id, giorno) WHERE stato = 'partita';
     INSERT INTO public.siti_dal_pulsante (seller_id, nome_attivita, fascia, sito, sito_stato, sito_il)
       VALUES ('$NEGOZIO', 'Forno di prima', 'business', '{\"pagine\":[]}', 'pronto', now());" >/dev/null || muori "la forma della prima versione non si ricostruisce"
[ "$(sql "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'siti_dal_pulsante' AND column_name = 'nome_richiesto';")" = "0" ] \
  || muori "controprova: la colonna doveva mancare, come nella prima versione"
echo "✓ ① il database ha la forma della prima versione di prova, con un sito online dentro"

# ② La 999zt di adesso sopra, due volte.
out="$(psql -q -X -d "$DB" -v ON_ERROR_STOP=1 -f "$LA999ZT" 2>&1)" || muori "la 999zt non si applica sopra la prima versione: $(echo "$out" | grep ERROR | head -1)"
out="$(psql -q -X -d "$DB" -v ON_ERROR_STOP=1 -f "$LA999ZT" 2>&1)" || muori "la 999zt non si può rieseguire: $(echo "$out" | grep ERROR | head -1)"
echo "✓ ② la 999zt di adesso si applica sopra, due volte"

# ③ La colonna c'è, il sito di prima resta, il pulsante prende una corsa.
[ "$(sql "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'siti_dal_pulsante' AND column_name = 'nome_richiesto';")" = "1" ] \
  || muori "la colonna nome_richiesto non c'è"
[ "$(sql "SELECT nome_attivita || '/' || sito_stato FROM public.siti_dal_pulsante WHERE seller_id = '$NEGOZIO';")" = "Forno di prima/pronto" ] \
  || muori "il sito di prima non è più lì"
[ "$(sql "SELECT public.sito_dal_pulsante_prendi('$NEGOZIO', false, gen_random_uuid(), 'Forno di prima', 'business', now())->>'esito';")" = "presa" ] \
  || muori "dopo la 999zt il pulsante non prende una corsa"
[ "$(sql "SELECT nome_richiesto FROM public.siti_dal_pulsante WHERE seller_id = '$NEGOZIO';")" = "Forno di prima" ] \
  || muori "la corsa nuova non scrive il nome richiesto"
echo "✓ ③ la colonna c'è, il sito di prima è ancora online, il pulsante prende una corsa"

pulisci
echo "✓ la 999zt si riapplica sopra la sua prima versione di prova"
