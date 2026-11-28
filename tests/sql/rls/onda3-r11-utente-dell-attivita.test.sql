-- =============================================================================
-- Onda 3 · R11-006 — L'utente di un'attività iscritta dal sito lo trova il database
-- =============================================================================
-- Gira contro un database ricostruito dalle migrazioni vere:
--   tests/sql/harness/apply.sh mycity_test
--   psql -d mycity_test -f tests/sql/rls/onda3-r11-utente-dell-attivita.test.sql
--
-- La funzione della migrazione onda3_R11_1 sostituisce la lettura a pagine degli utenti di Supabase Auth
-- (al massimo 10.000) in lib/agenzia/nuova-attivita.ts. Casi (dato → atteso):
--   ① l'email finta di un utente → quell'utente (iscrizione rimasta a metà, o titolare non ancora entrato);
--   ② il segno app_metadata.email_di_sistema di un utente con l'email vera → lui (titolare che ha accettato);
--   ③ chi ha il segno viene prima di chi ha solo l'email;
--   ④ un'email vera, anche di un utente che c'è → zero righe: non è una ricerca di persone;
--   ⑤ maiuscole e spazi nell'email chiesta non cambiano la risposta;
--   ⑥ la chiama solo il server: né anon né authenticated, e nemmeno PUBLIC;
--   ⑦ SECURITY DEFINER con search_path fisso.
-- Tutto in transazione, ROLLBACK: non lascia dati.
-- =============================================================================

BEGIN;

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO service_role;

INSERT INTO auth.users (id, email, raw_app_meta_data, created_at) VALUES
  ('00000000-0000-4000-8000-0000000a0001', 'bar-sport-0123456789.preventivo@mycity-system.local', '{}', now() - interval '3 days'),
  ('00000000-0000-4000-8000-0000000a0002', 'titolare@barsport.it', '{"email_di_sistema":"pizzeria-roma-abcdef0123.preventivo@mycity-system.local"}', now() - interval '2 days'),
  ('00000000-0000-4000-8000-0000000a0003', 'pizzeria-roma-abcdef0123.preventivo@mycity-system.local', '{}', now() - interval '5 days'),
  ('00000000-0000-4000-8000-0000000a0004', 'mario.rossi@esempio.it', '{}', now() - interval '1 day');

SET LOCAL ROLE service_role;

INSERT INTO esiti
SELECT '① l''email finta trova il suo utente',
       count(*) = 1 AND bool_and(id = '00000000-0000-4000-8000-0000000a0001' AND segno IS NULL),
       'righe: ' || count(*)
  FROM public.utente_dell_attivita_di_sistema('bar-sport-0123456789.preventivo@mycity-system.local');

INSERT INTO esiti
SELECT '② il segno trova il titolare che ha accettato (email vera)',
       count(*) FILTER (WHERE id = '00000000-0000-4000-8000-0000000a0002' AND segno = 'pizzeria-roma-abcdef0123.preventivo@mycity-system.local') = 1,
       'righe: ' || count(*)
  FROM public.utente_dell_attivita_di_sistema('pizzeria-roma-abcdef0123.preventivo@mycity-system.local');

INSERT INTO esiti
SELECT '③ chi ha il segno viene prima di chi ha solo l''email finta',
       (array_agg(f.id ORDER BY f.n))[1] = '00000000-0000-4000-8000-0000000a0002' AND count(*) = 2,
       'ordine: ' || string_agg(f.id::text, ', ' ORDER BY f.n)
  FROM public.utente_dell_attivita_di_sistema('pizzeria-roma-abcdef0123.preventivo@mycity-system.local')
       WITH ORDINALITY AS f(id, email, banned_until, segno, n);

INSERT INTO esiti
SELECT '④ un''email vera non trova nessuno, anche se l''utente c''è',
       count(*) = 0,
       'righe: ' || count(*)
  FROM public.utente_dell_attivita_di_sistema('mario.rossi@esempio.it');

INSERT INTO esiti
SELECT '⑤ maiuscole e spazi non cambiano la risposta',
       count(*) = 1,
       'righe: ' || count(*)
  FROM public.utente_dell_attivita_di_sistema('  Bar-Sport-0123456789.PREVENTIVO@mycity-system.local ');

RESET ROLE;

INSERT INTO esiti
SELECT '⑥ la chiama solo il server',
       NOT has_function_privilege('anon', p.oid, 'EXECUTE')
       AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
       AND has_function_privilege('service_role', p.oid, 'EXECUTE')
       AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'),
       'anon=' || has_function_privilege('anon', p.oid, 'EXECUTE')
         || ' authenticated=' || has_function_privilege('authenticated', p.oid, 'EXECUTE')
         || ' service_role=' || has_function_privilege('service_role', p.oid, 'EXECUTE')
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname = 'utente_dell_attivita_di_sistema';

INSERT INTO esiti
SELECT '⑦ SECURITY DEFINER con search_path fisso',
       p.prosecdef AND p.proconfig @> ARRAY['search_path=""'],
       'prosecdef=' || p.prosecdef || ' proconfig=' || coalesce(array_to_string(p.proconfig, ';'), '—')
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname = 'utente_dell_attivita_di_sistema';

-- Un anonimo che prova a chiamarla riceve l'errore, non una riga.
DO $$
BEGIN
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM * FROM public.utente_dell_attivita_di_sistema('bar-sport-0123456789.preventivo@mycity-system.local');
    RESET ROLE;
    INSERT INTO esiti VALUES ('⑥ bis un anonimo che la chiama riceve un rifiuto', false, 'ha risposto');
  EXCEPTION WHEN insufficient_privilege THEN
    RESET ROLE;
    INSERT INTO esiti VALUES ('⑥ bis un anonimo che la chiama riceve un rifiuto', true, '42501');
  END;
END $$;

-- =============================================================================
-- Verdetto
-- =============================================================================
DO $$
DECLARE r record; rossi int; attesi int := 8;
BEGIN
  FOR r IN SELECT * FROM esiti ORDER BY nome LOOP
    RAISE INFO '%  %  — %', CASE WHEN r.ok THEN 'ok  ' ELSE 'ROTTO' END, r.nome, r.dettaglio;
  END LOOP;
  SELECT count(*) INTO rossi FROM esiti WHERE ok IS NOT TRUE;
  IF rossi > 0 OR (SELECT count(*) FROM esiti) <> attesi THEN
    RAISE EXCEPTION '% controlli rossi (o mancanti) in questo file', rossi;
  END IF;
END $$;

ROLLBACK;
