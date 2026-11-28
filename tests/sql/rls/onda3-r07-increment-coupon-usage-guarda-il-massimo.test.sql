-- =============================================================================
-- onda3 R07-011 — increment_coupon_usage non alza il contatore oltre il massimo
-- =============================================================================
-- Gira contro un database ricostruito dalle migrazioni vere:
--   tests/sql/harness/apply.sh mycity_test
--   psql -d mycity_test -f tests/sql/rls/onda3-r07-increment-coupon-usage-guarda-il-massimo.test.sql
--
-- La funzione faceva uses_count + 1 a prescindere. Ora sale come claim_coupon:
-- solo per un codice attivo e sotto il massimo; oltre, non fa niente (e non
-- va a sbattere sul paletto dei codici). Tutto in transazione, ROLLBACK.
-- =============================================================================

BEGIN;

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;

INSERT INTO public.coupons (code, type, value, max_uses, uses_count, active) VALUES
  ('R07INC1', 'PERCENT', 10, 1, 0, true),
  ('R07INCSPENTO', 'PERCENT', 10, NULL, 0, false),
  ('R07INCLIBERO', 'PERCENT', 10, NULL, 4, true);

CREATE FUNCTION pg_temp.chiama(codice text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.increment_coupon_usage(codice);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN SQLERRM;
END $$;

-- Ogni chiamata in un'istruzione sua: il conteggio si legge dopo, non nella stessa fotografia.
CREATE TEMP TABLE chiamate (passo int, codice text, errore text) ON COMMIT DROP;
INSERT INTO chiamate SELECT 1, 'R07INC1', pg_temp.chiama('r07inc1');
CREATE TEMP TABLE dopo_uno ON COMMIT DROP AS SELECT uses_count FROM public.coupons WHERE code = 'R07INC1';
INSERT INTO chiamate SELECT 2, 'R07INC1', pg_temp.chiama('R07INC1');
INSERT INTO chiamate SELECT 3, 'R07INCSPENTO', pg_temp.chiama('R07INCSPENTO');
INSERT INTO chiamate SELECT 4, 'R07INCLIBERO', pg_temp.chiama('R07INCLIBERO');

INSERT INTO esiti SELECT 'sotto il massimo sale di uno',
  (SELECT uses_count FROM dopo_uno) = 1 AND (SELECT errore IS NULL FROM chiamate WHERE passo = 1),
  format('usi: %s', (SELECT uses_count FROM dopo_uno));
INSERT INTO esiti SELECT 'al massimo non sale più',
  (SELECT uses_count FROM public.coupons WHERE code = 'R07INC1') = 1,
  format('usi: %s', (SELECT uses_count FROM public.coupons WHERE code = 'R07INC1'));
INSERT INTO esiti SELECT 'al massimo non dà errore: non fa niente, come claim_coupon',
  (SELECT errore IS NULL FROM chiamate WHERE passo = 2), (SELECT coalesce(errore, '') FROM chiamate WHERE passo = 2);
INSERT INTO esiti SELECT 'un codice spento non sale',
  (SELECT uses_count FROM public.coupons WHERE code = 'R07INCSPENTO') = 0,
  format('usi: %s', (SELECT uses_count FROM public.coupons WHERE code = 'R07INCSPENTO'));
INSERT INTO esiti SELECT 'un codice senza limite sale',
  (SELECT uses_count FROM public.coupons WHERE code = 'R07INCLIBERO') = 5,
  format('usi: %s', (SELECT uses_count FROM public.coupons WHERE code = 'R07INCLIBERO'));

INSERT INTO esiti SELECT 'la chiama solo il server',
  NOT has_function_privilege('authenticated', 'public.increment_coupon_usage(text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.increment_coupon_usage(text)', 'EXECUTE'),
  'eseguibile da anon o authenticated';

-- ── Verdetto ──────────────────────────────────────────────────────────────
SELECT nome, CASE WHEN ok THEN 'ok' ELSE 'ROTTO' END AS esito, dettaglio
  FROM esiti ORDER BY nome;

DO $$
DECLARE rossi int; elenco text;
BEGIN
  SELECT count(*), coalesce(string_agg(format('%s → %s', e.nome, e.dettaglio), E'\n  '), '')
    INTO rossi, elenco
  FROM esiti e WHERE e.ok IS NOT TRUE;

  IF rossi > 0 THEN
    RAISE EXCEPTION E'% controllo/i rosso/i su increment_coupon_usage:\n  %', rossi, elenco;
  END IF;
  RAISE NOTICE 'increment_coupon_usage guarda il massimo: % controlli verdi', (SELECT count(*) FROM esiti);
END $$;

ROLLBACK;
