#!/usr/bin/env bash
# =============================================================================
# 10/12/2026 — In CI la prova dei due clic insieme non si salta in silenzio.
# =============================================================================
# Uso:  tests/sql/harness/la-prova-dei-due-clic-non-si-salta-in-ci.sh [nome_database]
#
# Sesto collaudo (A-m9). tests/sql/rls/il-sito-dal-pulsante-due-clic-insieme.test.sql usa dblink
# per aprire due sessioni vere. Se dblink non c'era scriveva «SALTATA» e usciva con 0: in CI il
# passo restava verde e nessuno vedeva che i due clic non erano più provati.
# COSA PROVA, su una copia del file con dblink che «non c'è» (il nome dell'estensione cambiato):
#   ① con CI=true il file esce con un errore e lo dice («ROTTA»);
#   ② senza CI (sul computer di chi sviluppa) dice «SALTATA» ed esce con 0, come prima.
# Non servono le migrazioni: il file si ferma prima di toccare le tabelle.
# =============================================================================
set -uo pipefail

DB="${1:-postgres}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
FILE="$ROOT/tests/sql/rls/il-sito-dal-pulsante-due-clic-insieme.test.sql"
COPIA="$(mktemp --suffix=.sql)"
trap 'rm -f "$COPIA"' EXIT

muori() { echo "✗ $1"; exit 1; }
[ -f "$FILE" ] || muori "non trovo $FILE"

sed -e "s/name = 'dblink'/name = 'dblink_che_non_c_e'/" \
    -e "s/to_regprocedure('public.dblink_connect(text,text)')/to_regprocedure('public.dblink_che_non_c_e(text,text)')/" \
    "$FILE" > "$COPIA"
# Controprova: se il file cambia e la sostituzione non trova più niente, la prova non proverebbe nulla.
[ "$(grep -c "dblink_che_non_c_e" "$COPIA")" = "2" ] || muori "controprova: la copia non simula più dblink assente (il file è cambiato?)"

# ① In CI: rosso, e il motivo si legge.
if out="$(CI=true psql -q -X -d "$DB" -v ON_ERROR_STOP=1 -f "$COPIA" 2>&1)"; then
  muori "con CI=true e dblink assente il file esce verde: $(echo "$out" | grep -E 'SALTATA|ROTTA' | head -1)"
fi
echo "$out" | grep -q "ROTTA  due clic insieme" || muori "con CI=true il file è rosso per un altro motivo: $(echo "$out" | grep ERROR | head -1)"
echo "✓ ① in CI, con dblink assente, la prova dei due clic è rossa e dice perché"

# ② Fuori dalla CI: saltata, verde, lo dice.
out="$(env -u CI psql -q -X -d "$DB" -v ON_ERROR_STOP=1 -f "$COPIA" 2>&1)" || muori "senza CI il file esce rosso: $(echo "$out" | grep ERROR | head -1)"
echo "$out" | grep -q "SALTATA  due clic insieme" || muori "senza CI il file non dice che la prova è saltata"
echo "✓ ② fuori dalla CI la prova saltata lo dice ed esce con 0"
