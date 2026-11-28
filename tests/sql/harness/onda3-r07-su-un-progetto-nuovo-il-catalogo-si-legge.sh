#!/usr/bin/env bash
# =============================================================================
# onda3 R07-012 — Su un progetto Supabase nuovo il sito si legge come su quello vero.
# =============================================================================
# Il difetto: le migrazioni contavano sul permesso di partenza di una volta
# (ALTER DEFAULT PRIVILEGES … GRANT ALL ad anon e authenticated su ogni oggetto
# nuovo di public). Su un progetto nuovo, con le regole di novembre 2026, quel
# permesso non c'e': le migrazioni girano senza errori e poi i visitatori non
# leggono quasi nessuna tabella. L'impalcatura delle prove (00_shim_supabase.sql)
# riproduce la regola vecchia, quindi tests/sql/harness/run.sh non se ne accorge.
#
# Questa prova costruisce il database come un progetto NUOVO: l'impalcatura,
# poi via i permessi di partenza (REVOKE delle stesse righe), poi tutte le
# migrazioni nell'ordine di apply.sh (LC_ALL=C). Accanto costruisce il database
# come e' nato il sito vero (con i permessi di partenza di una volta) e confronta:
# ogni permesso di lettura o scrittura che anon o authenticated hanno su una
# tabella o vista del sito vero lo devono avere anche sul progetto nuovo (uno
# che manca e' una porta murata: la regola RLS c'e', il permesso no), e ogni
# funzione che sul sito vero chiamano per nome la devono poter chiamare anche li'.
# Il visitatore deve leggere i prodotti.
#
# Uso:  bash tests/sql/harness/onda3-r07-su-un-progetto-nuovo-il-catalogo-si-legge.sh [prefisso_db]
# Vuole le variabili standard di Postgres (PGHOST, PGUSER, ...) e un utente che possa creare database.
# Esce 1 se c'e' anche una sola porta murata, 2 se una migrazione non si applica.
# =============================================================================
set -euo pipefail

PREF="${1:-r07_nuovo}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
MIG="$ROOT/migrations"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

costruisci() {
  local db="$1" nuovo="$2"
  psql -q -X -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $db WITH (FORCE);" >/dev/null
  psql -q -X -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $db;" >/dev/null
  psql -q -X -d "$db" -v ON_ERROR_STOP=1 -f "$HERE/00_shim_supabase.sql" >/dev/null 2>&1
  if [ "$nuovo" = 1 ]; then
    # Il progetto nuovo: i permessi di partenza dell'impalcatura non ci sono.
    psql -q -X -d "$db" -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES    FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
SQL
  fi
  local f out
  for f in $(ls "$MIG"/*.sql | LC_ALL=C sort); do
    if ! out="$(psql -q -X -d "$db" -v ON_ERROR_STOP=1 -f "$f" 2>&1)"; then
      echo "✗ $db: $(basename "$f") non si applica"
      echo "$out" | grep -E "ERROR" | head -3 | sed 's/^/    /'
      exit 2
    fi
  done
}

echo "▶ database come il sito vero (permessi di partenza di una volta): ${PREF}_vero"
costruisci "${PREF}_vero" 0
echo "▶ database come un progetto nuovo (senza permessi di partenza): ${PREF}_nuovo"
costruisci "${PREF}_nuovo" 1

# I permessi su tabelle e viste che anon e authenticated hanno: sul progetto nuovo devono essere
# quelli del sito vero. Uno che manca e' una porta murata (la regola RLS c'e', il permesso no).
read -r -d '' PERMESSI <<'SQL' || true
SELECT r.ruolo || ' ' || pr.priv || ' ' || cl.relname
  FROM pg_class cl
  JOIN pg_namespace n ON n.oid = cl.relnamespace AND n.nspname = 'public'
  CROSS JOIN (VALUES ('anon'), ('authenticated')) r(ruolo)
  CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) pr(priv)
 WHERE cl.relkind IN ('r', 'v', 'm', 'p')
   AND has_table_privilege(r.ruolo, cl.oid, pr.priv)
 ORDER BY 1;
SQL

# Le funzioni che sul sito vero anon o authenticated chiamano per nome (non i grilletti).
read -r -d '' FUNZIONI <<'SQL' || true
SELECT r.ruolo || ' ' || p.oid::regprocedure::text
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
  CROSS JOIN (VALUES ('anon'), ('authenticated')) r(ruolo)
 WHERE p.prorettype <> 'trigger'::regtype
   AND p.prokind = 'f'
   AND has_function_privilege(r.ruolo, p.oid, 'EXECUTE')
 ORDER BY 1;
SQL

psql -X -At -d "${PREF}_vero"  -c "$PERMESSI" | sort > "$TMP/t_vero.txt"
psql -X -At -d "${PREF}_nuovo" -c "$PERMESSI" | sort > "$TMP/t_nuovo.txt"
murate="$(comm -23 "$TMP/t_vero.txt" "$TMP/t_nuovo.txt")"
in_piu="$(comm -13 "$TMP/t_vero.txt" "$TMP/t_nuovo.txt")"
psql -X -At -d "${PREF}_vero"  -c "$FUNZIONI" | sort > "$TMP/f_vero.txt"
psql -X -At -d "${PREF}_nuovo" -c "$FUNZIONI" | sort > "$TMP/f_nuovo.txt"
funzioni_chiuse="$(comm -23 "$TMP/f_vero.txt" "$TMP/f_nuovo.txt")"

prodotti="$(psql -X -At -d "${PREF}_nuovo" -c "SELECT has_table_privilege('anon', 'public.products', 'SELECT')")"

psql -q -X -d postgres -c "DROP DATABASE IF EXISTS ${PREF}_vero WITH (FORCE);" >/dev/null
psql -q -X -d postgres -c "DROP DATABASE IF EXISTS ${PREF}_nuovo WITH (FORCE);" >/dev/null

rosso=0
echo "▶ il visitatore legge i prodotti: $prodotti"
[ "$prodotti" = "t" ] || rosso=1
if [ -n "$murate" ]; then
  rosso=1
  echo "✗ permessi che il sito vero ha e un progetto nuovo no: $(echo "$murate" | wc -l)"
  echo "$murate" | sed 's/^/    /'
fi
if [ -n "$funzioni_chiuse" ]; then
  rosso=1
  echo "✗ funzioni che sul sito vero si chiamano e su un progetto nuovo no: $(echo "$funzioni_chiuse" | wc -l)"
  echo "$funzioni_chiuse" | sed 's/^/    /'
fi
if [ -n "$in_piu" ]; then
  # Non e' un rosso: un permesso in piu' sul progetto nuovo vuol dire che il sito vero ne ha uno in
  # meno, tolto a mano (es. SELECT su profiles ad anon, R18-024). Si scrive perche' si veda.
  echo "· permessi che un progetto nuovo ha e il sito vero no: $(echo "$in_piu" | wc -l)"
  echo "$in_piu" | sed 's/^/    /'
fi
if [ "$rosso" -ne 0 ]; then
  exit 1
fi
echo "✓ su un progetto nuovo il sito si legge e si chiama come su quello vero"
