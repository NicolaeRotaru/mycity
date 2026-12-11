-- =============================================================================
-- Il lucchetto dell'«Approva»: due «Approva» sulla stessa richiesta, insieme, si mettono in fila
-- =============================================================================
--   tests/sql/harness/apply.sh mycity_test && tests/sql/harness/run.sh mycity_test
--
-- La funzione public.applica_richiesta_negozio (migrazione 999zs) prende la richiesta con
-- `SELECT … FOR UPDATE`: un secondo «Approva» sulla stessa richiesta aspetta il primo e poi trova
-- l'esito già scritto (RN_NON_PRESA), invece di approvare una seconda volta e sovrascrivere l'esito.
-- Le altre prove girano in una transazione sola e questo lucchetto in una sessione sola non si
-- vede: qui le sessioni sono DUE, la seconda aperta con dblink.
--
--   ① la prima sessione approva e tiene la transazione aperta (riga bloccata, esito non ancora
--     visibile agli altri);
--   ② la seconda sessione chiede lo stesso «Approva» e si ferma ad aspettare (si guarda in
--     pg_stat_activity che sia davvero in attesa di un lucchetto, senza aspettare a tempo);
--   ③ la prima conferma; la seconda riparte, e deve trovare la richiesta già applicata: RN_NON_PRESA.
--      L'esito resta quello della prima sessione.
-- Senza il `FOR UPDATE` la seconda sessione approva una seconda volta (e riscrive l'esito): rosso.
--
-- ⚠️ Per sua natura questa prova CONFERMA i suoi dati (la seconda sessione non vede una transazione
-- non confermata): li toglie tutti alla fine, anche se un passo è caduto, e toglie anche lo schema
-- di servizio di dblink. Uscita diversa da zero se qualcosa non torna.
-- =============================================================================

\set ON_ERROR_STOP on

-- Se una prova precedente è caduta a metà, si riparte da pulito.
DELETE FROM public.richieste_negozi WHERE seller_id = 'e0a50000-0000-0000-0000-0000000000d1';
DELETE FROM auth.users WHERE id = 'e0a50000-0000-0000-0000-0000000000d1';
SET client_min_messages = error;
DROP SCHEMA IF EXISTS r05_dblink CASCADE;
RESET client_min_messages;

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text);

BEGIN;
SET LOCAL mycity.allow_profile_write = '1';
INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ('e0a50000-0000-0000-0000-0000000000d1', 'forno-lucchetto@test.it', '{"role":"seller"}');
UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', role = 'seller', store_name = 'Forno lucchetto'
 WHERE id = 'e0a50000-0000-0000-0000-0000000000d1';
INSERT INTO public.richieste_negozi (id, seller_id, testo, stato)
VALUES ('e0a50000-0000-0000-0000-0000000000d2', 'e0a50000-0000-0000-0000-0000000000d1', 'Richiesta del lucchetto', 'approvata');
CREATE SCHEMA r05_dblink;
CREATE EXTENSION dblink SCHEMA r05_dblink;
COMMIT;

-- Da qui in poi un passo caduto non ferma lo script: si arriva comunque alla pulizia, e il
-- controllo finale è rosso perché mancano gli esiti.
\set ON_ERROR_STOP off

-- ① la prima sessione approva e tiene aperta la transazione
BEGIN;
SELECT public.applica_richiesta_negozio(
  'e0a50000-0000-0000-0000-0000000000d2', '[]'::jsonb, NULL, '{"sessione":"prima"}'::jsonb) AS prima \gset

-- ② la seconda sessione chiede lo stesso «Approva»
SELECT r05_dblink.dblink_connect(
  'seconda',
  -- Senza `user=`: la libreria entra come l'utente del servizio, che è quello con cui il servizio
  -- si fida di se stesso sulla porta locale (come nel servizio della CI e in un Postgres locale).
  format('dbname=%s host=%s', current_database(),
         split_part(current_setting('unix_socket_directories'), ',', 1))) AS collegata \gset
SELECT r05_dblink.dblink_send_query(
  'seconda',
  $q$SELECT public.applica_richiesta_negozio('e0a50000-0000-0000-0000-0000000000d2', '[]'::jsonb, NULL, '{"sessione":"seconda"}'::jsonb)$q$) AS inviata \gset

-- … e si ferma davvero in attesa di un lucchetto (al massimo 20 secondi; poi l'esito lo dice)
DO $$
DECLARE giri int := 0; ferma boolean := false;
BEGIN
  WHILE giri < 400 AND NOT ferma LOOP
    SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                    WHERE datname = current_database() AND pid <> pg_backend_pid()
                      AND wait_event_type = 'Lock' AND query LIKE '%applica_richiesta_negozio%')
      INTO ferma;
    IF NOT ferma THEN PERFORM pg_sleep(0.05); giri := giri + 1; END IF;
  END LOOP;
  INSERT INTO esiti VALUES ('② la seconda sessione aspetta il lucchetto della prima', ferma,
    CASE WHEN ferma THEN 'in attesa' ELSE 'non è mai entrata in attesa: ha approvato senza aspettare' END);
END $$;

-- ③ la prima conferma; la seconda riparte
COMMIT;

DO $$
DECLARE
  r text; msg text; esito_scritto jsonb;
BEGIN
  BEGIN
    SELECT x INTO r FROM r05_dblink.dblink_get_result('seconda') AS t(x text);
    INSERT INTO esiti VALUES ('③ la seconda sessione NON approva una seconda volta', false, 'ha approvato: ' || coalesce(r, '?'));
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    INSERT INTO esiti VALUES ('③ la seconda sessione NON approva una seconda volta',
      msg LIKE '%RN_NON_PRESA%', coalesce(msg, SQLERRM));
  END;
  SELECT esito INTO esito_scritto FROM public.richieste_negozi WHERE id = 'e0a50000-0000-0000-0000-0000000000d2';
  INSERT INTO esiti VALUES ('④ l''esito resta quello della prima sessione',
    esito_scritto = '{"sessione":"prima"}'::jsonb, coalesce(esito_scritto::text, 'vuoto'));
END $$;

-- La pulizia, sempre
SET client_min_messages = error;
ROLLBACK;
SELECT r05_dblink.dblink_disconnect('seconda') AS chiusa \gset
DELETE FROM public.richieste_negozi WHERE seller_id = 'e0a50000-0000-0000-0000-0000000000d1';
DELETE FROM auth.users WHERE id = 'e0a50000-0000-0000-0000-0000000000d1';
DROP SCHEMA IF EXISTS r05_dblink CASCADE;
RESET client_min_messages;

\set ON_ERROR_STOP on

-- Il giudizio: tutti e tre gli esiti devono esserci ed essere buoni
DO $$
DECLARE
  n int; cattivi text;
BEGIN
  SELECT count(*), string_agg(nome || ' → ' || dettaglio, E'\n  ') FILTER (WHERE NOT ok) INTO n, cattivi FROM esiti;
  IF n <> 3 OR cattivi IS NOT NULL THEN
    RAISE EXCEPTION E'lucchetto dell''Approva: % esiti su 3 attesi.\n  %', n, coalesce(cattivi, 'mancano esiti: un passo è caduto');
  END IF;
  RAISE INFO 'il lucchetto dell''Approva regge: la seconda sessione aspetta e poi trova la richiesta già applicata';
END $$;
