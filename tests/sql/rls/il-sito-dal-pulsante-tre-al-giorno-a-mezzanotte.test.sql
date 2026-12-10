-- =============================================================================
-- Il sito dal pulsante: i 3 al giorno del negozio si contano nel giorno di Piacenza (999zt)
-- =============================================================================
-- Sesto collaudo (A-m4), dalla prova del collaudatore 5-A (a4-tre-al-giorno-a-mezzanotte.sql).
-- Nicola, 10/12 alle 13:14: un negozio preme al massimo 3 volte al giorno, restituite comprese.
-- Tre pressioni fra le 00:10 e le 00:50 di Piacenza del 15 dicembre (23:10-23:50 UTC del 14),
-- tutte restituite, poi una alle 10:00 di Piacenza del 15: è la 4ª dello stesso giorno e va
-- rifiutata. Contando il giorno in UTC le prime tre cadrebbero il 14 e la 4ª passerebbe.
-- Tutto in transazione con ROLLBACK: non lascia dati.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL mycity.allow_profile_write = '1';
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('a4a40000-0000-4000-8000-000000000001','a4@test.it','{"role":"seller"}');
DO $$
DECLARE
  s constant uuid := 'a4a40000-0000-4000-8000-000000000001';
  l uuid; v text;
BEGIN
  FOREACH v IN ARRAY ARRAY['2026-12-14 23:10:00+00', '2026-12-14 23:30:00+00', '2026-12-14 23:50:00+00'] LOOP
    l := gen_random_uuid();
    IF public.sito_dal_pulsante_prendi(s, false, l, 'Quattro', 'business', v::timestamptz)->>'esito' <> 'presa' THEN RAISE EXCEPTION 'ROTTO: pressione % non presa', v; END IF;
    PERFORM public.sito_dal_pulsante_senza_sito(l, 'prova');
  END LOOP;
  v := public.sito_dal_pulsante_prendi(s, false, gen_random_uuid(), 'Quattro', 'business', timestamptz '2026-12-15 09:00:00+00')->>'esito';
  IF v <> 'tetto_negozio_giorno' THEN
    RAISE EXCEPTION 'ROTTO: la 4ª pressione del 15 dicembre di Piacenza passa (%): il giorno del negozio non è quello di Piacenza', v;
  END IF;
  RAISE INFO 'ok    la 4ª pressione dello stesso giorno di Piacenza è rifiutata anche a cavallo della mezzanotte UTC';
END $$;
ROLLBACK;
