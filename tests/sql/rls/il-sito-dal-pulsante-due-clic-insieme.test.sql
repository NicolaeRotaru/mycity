-- =============================================================================
-- Il sito dal pulsante: due clic insieme fanno una corsa sola, e l'ultimo posto del giorno è uno (999zt)
-- =============================================================================
-- Gira contro un database ricostruito dalle migrazioni vere:
--   tests/sql/harness/apply.sh mycity_test
--   tests/sql/harness/run.sh   mycity_test
--
-- Due casi, ognuno con due sessioni vere (connessioni dblink allo stesso database):
--   A. lo stesso negozio preme due volte nello stesso istante (doppio clic, due schede aperte):
--      la seconda sessione aspetta la prima, poi trova «in_corso». Una richiesta sola nel registro.
--   B. due negozi diversi premono insieme quando nel giorno resta UN posto (9 siti già partiti):
--      ne passa uno, l'altro trova il tetto del giorno. Senza il lucchetto unico della 999zt i due
--      negozi non si vedono (ognuno blocca solo la sua riga): passano tutti e due e la prova è ROSSA.
--   C. la stessa corsa finisce senza sito due volte nello stesso istante (la pagina e il lavoro a
--      orario insieme): la seconda chiusura aspetta la prima e risponde falso. La pressione torna
--      una volta sola (regola del 10/12 alle 11:57: conta solo il sito che arriva).
--
-- Per vedersi a vicenda i dati di partenza devono essere SCRITTI DAVVERO (commit): la prova li
-- cancella da sé alla fine, anche se qualcosa va storto, e anche all'inizio (un giro interrotto).
-- Sono negozi di prova: la cancellazione dell'account porta via le loro righe (ON DELETE CASCADE).
-- Se dblink non c'è, la prova lo dice e non gira (come la N-004). In CI no (sesto collaudo, A-m9):
-- lì una prova saltata usciva verde in silenzio, e nessuno si accorgeva che i due clic non erano
-- più provati. Con la variabile CI accesa (GitHub la mette sempre) la prova saltata è ROSSA.
-- =============================================================================

-- La variabile CI del sistema arriva qui da psql (che la legge dalla shell), vuota se non c'è.
\set ci `printf '%s' "$CI"`
SELECT set_config('mycity.prova_in_ci', :'ci', false) \gset prova_

BEGIN;

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'dblink') THEN
    CREATE EXTENSION IF NOT EXISTS dblink;
  END IF;
END $$;

DO $prova$
DECLARE
  stesso   constant uuid := '5e1e0001-0000-4000-8000-00000000000a';
  primo    constant uuid := '5e1e0001-0000-4000-8000-00000000000b';
  secondo  constant uuid := '5e1e0001-0000-4000-8000-00000000000c';
  riempi   constant uuid := '5e1e0001-0000-4000-8000-00000000000d';
  dove     text;
  conn     text;
  esito_a  text;
  esito_b  text;
  aspetta  integer;
  n        integer;
  pulizia  constant text := $q$
    SET mycity.allow_profile_write = '1';
    SET mycity.allow_order_write = '1';
    DELETE FROM auth.users WHERE id::text LIKE '5e1e0001-%';
  $q$;
  chiedi   constant text := $q$SELECT public.chiedi_sito_dal_pulsante(%L, false, gen_random_uuid(), 'Negozio due clic', 'business')->>'esito'$q$;
  in_ci    constant boolean := coalesce(current_setting('mycity.prova_in_ci', true), '') NOT IN ('', 'false', '0');
BEGIN
  IF to_regprocedure('public.dblink_connect(text,text)') IS NULL THEN
    IF in_ci THEN
      RAISE EXCEPTION 'ROTTA  due clic insieme: in CI la prova non si salta, e in questo Postgres l''estensione dblink non c''è';
    END IF;
    RAISE INFO 'SALTATA  due clic insieme: l''estensione dblink non c''è in questo Postgres';
    RETURN;
  END IF;

  dove := nullif(split_part(current_setting('unix_socket_directories'), ',', 1), '');
  conn := format('dbname=%s user=%s port=%s host=%s', quote_literal(current_database()), quote_literal(current_user),
                 current_setting('port'), quote_literal(coalesce(dove, 'localhost')));
  BEGIN
    PERFORM public.dblink_connect('zt_a', conn);
    PERFORM public.dblink_connect('zt_b', conn);
  EXCEPTION WHEN OTHERS THEN
    IF in_ci THEN
      RAISE EXCEPTION 'ROTTA  due clic insieme: in CI la prova non si salta, e la seconda connessione al database non si apre (%)', SQLERRM;
    END IF;
    RAISE INFO 'SALTATA  due clic insieme: la seconda connessione al database non si apre (%)', SQLERRM;
    RETURN;
  END;

  BEGIN
    PERFORM public.dblink_exec('zt_a', pulizia);
    PERFORM public.dblink_exec('zt_a', format($q$
      INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
        (%1$L, 'stesso-999zt@test.it',  '{"role":"seller"}'::jsonb),
        (%2$L, 'primo-999zt@test.it',   '{"role":"seller"}'::jsonb),
        (%3$L, 'secondo-999zt@test.it', '{"role":"seller"}'::jsonb),
        (%4$L, 'riempi-999zt@test.it',  '{"role":"seller"}'::jsonb);
    $q$, stesso, primo, secondo, riempi));

    -- A. Lo stesso negozio, due clic.
    PERFORM public.dblink_exec('zt_a', 'BEGIN');
    SELECT r INTO esito_a FROM public.dblink('zt_a', format(chiedi, stesso)) AS t(r text);
    PERFORM public.dblink_send_query('zt_b', format(chiedi, stesso));
    PERFORM pg_sleep(0.5);
    aspetta := public.dblink_is_busy('zt_b');
    PERFORM public.dblink_exec('zt_a', 'COMMIT');
    SELECT r INTO esito_b FROM public.dblink_get_result('zt_b') AS t(r text);
    PERFORM * FROM public.dblink_get_result('zt_b') AS t(r text);
    SELECT c INTO n FROM public.dblink('zt_a', format(
      'SELECT count(*)::int FROM public.richieste_sito_dal_pulsante WHERE seller_id = %L', stesso)) AS t(c int);
    INSERT INTO esiti VALUES
      ('A. il secondo clic aspetta che il primo finisca', aspetta = 1, format('in attesa dopo mezzo secondo: %s', aspetta = 1)),
      ('A. il primo clic prende la corsa', esito_a = 'presa', esito_a),
      ('A. il secondo clic trova la corsa del primo', esito_b = 'in_corso', coalesce(esito_b, '(nessuna risposta)')),
      ('A. nel registro c è una richiesta sola', n = 1, n || ' richieste');

    -- B. Due negozi, l'ultimo posto del giorno. Il negozio «stesso» ha già la sua: ne servono altre 8.
    PERFORM public.dblink_exec('zt_a', format($q$
      INSERT INTO public.richieste_sito_dal_pulsante (seller_id, lavoro, abbonato)
      SELECT %L, gen_random_uuid(), false FROM generate_series(1, 8);
    $q$, riempi));
    SELECT c INTO n FROM public.dblink('zt_a',
      $q$SELECT count(*)::int FROM public.richieste_sito_dal_pulsante WHERE stato = 'partita' AND giorno = (now() AT TIME ZONE 'Europe/Rome')::date$q$) AS t(c int);
    INSERT INTO esiti VALUES ('B. nel giorno resta un posto (9 siti partiti su 10)', n = 9, n || ' partiti oggi');

    PERFORM public.dblink_exec('zt_a', 'BEGIN');
    SELECT r INTO esito_a FROM public.dblink('zt_a', format(chiedi, primo)) AS t(r text);
    PERFORM public.dblink_send_query('zt_b', format(chiedi, secondo));
    PERFORM pg_sleep(0.5);
    aspetta := public.dblink_is_busy('zt_b');
    PERFORM public.dblink_exec('zt_a', 'COMMIT');
    SELECT r INTO esito_b FROM public.dblink_get_result('zt_b') AS t(r text);
    PERFORM * FROM public.dblink_get_result('zt_b') AS t(r text);
    SELECT c INTO n FROM public.dblink('zt_a',
      $q$SELECT count(*)::int FROM public.richieste_sito_dal_pulsante WHERE stato = 'partita' AND giorno = (now() AT TIME ZONE 'Europe/Rome')::date$q$) AS t(c int);
    INSERT INTO esiti VALUES
      ('B. il secondo negozio aspetta il primo anche se le righe sono diverse', aspetta = 1, format('in attesa dopo mezzo secondo: %s', aspetta = 1)),
      ('B. il primo negozio prende l ultimo posto', esito_a = 'presa', esito_a),
      ('B. il secondo negozio trova il tetto del giorno', esito_b = 'tetto_giorno', coalesce(esito_b, '(nessuna risposta)')),
      ('B. nel giorno i siti partiti sono 10, non 11', n = 10, n || ' partiti oggi');
    -- C. La corsa del negozio «stesso» (presa in A) finisce senza sito, chiusa da due sessioni insieme.
    PERFORM public.dblink_exec('zt_a', 'BEGIN');
    SELECT r INTO esito_a FROM public.dblink('zt_a', format(
      $q$SELECT public.sito_dal_pulsante_senza_sito((SELECT lavoro_sito FROM public.siti_dal_pulsante WHERE seller_id = %L), 'Il sito nuovo non è arrivato.')::text$q$,
      stesso)) AS t(r text);
    PERFORM public.dblink_send_query('zt_b', format(
      $q$SELECT public.sito_dal_pulsante_senza_sito((SELECT lavoro_sito FROM public.siti_dal_pulsante WHERE seller_id = %L), 'di nuovo')::text$q$,
      stesso));
    PERFORM pg_sleep(0.5);
    aspetta := public.dblink_is_busy('zt_b');
    PERFORM public.dblink_exec('zt_a', 'COMMIT');
    SELECT r INTO esito_b FROM public.dblink_get_result('zt_b') AS t(r text);
    PERFORM * FROM public.dblink_get_result('zt_b') AS t(r text);
    SELECT c INTO n FROM public.dblink('zt_a', format(
      $q$SELECT count(*)::int FROM public.richieste_sito_dal_pulsante WHERE seller_id = %L AND stato = 'restituita'$q$, stesso)) AS t(c int);
    INSERT INTO esiti VALUES
      ('C. la seconda chiusura aspetta la prima', aspetta = 1, format('in attesa dopo mezzo secondo: %s', aspetta = 1)),
      ('C. la prima chiusura restituisce', esito_a = 'true', esito_a),
      ('C. la seconda chiusura trova la corsa già chiusa', esito_b = 'false', coalesce(esito_b, '(nessuna risposta)')),
      ('C. la pressione torna una volta sola', n = 1, n || ' restituite');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO esiti VALUES ('le due sessioni arrivano in fondo', false, SQLERRM);
  END;

  -- Sempre: via i dati scritti davvero, e via le connessioni.
  BEGIN
    PERFORM public.dblink_exec('zt_a', 'ROLLBACK');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  BEGIN
    PERFORM public.dblink_exec('zt_a', pulizia);
    SELECT c INTO n FROM public.dblink('zt_a',
      $q$SELECT (SELECT count(*) FROM public.richieste_sito_dal_pulsante WHERE seller_id::text LIKE '5e1e0001-%')::int
              + (SELECT count(*) FROM public.siti_dal_pulsante WHERE seller_id::text LIKE '5e1e0001-%')::int$q$) AS t(c int);
    INSERT INTO esiti VALUES ('i dati di prova non restano nel database', n = 0, n || ' righe rimaste');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO esiti VALUES ('i dati di prova non restano nel database', false, SQLERRM);
  END;
  PERFORM public.dblink_disconnect(c) FROM unnest(public.dblink_get_connections()) AS c WHERE c LIKE 'zt_%';
END $prova$;

DO $$
DECLARE r record; rossi int;
BEGIN
  FOR r IN SELECT * FROM esiti ORDER BY nome LOOP
    RAISE INFO '%  %  — %', CASE WHEN r.ok THEN 'ok  ' ELSE 'ROTTO' END, r.nome, r.dettaglio;
  END LOOP;
  SELECT count(*) INTO rossi FROM esiti WHERE ok IS NOT TRUE;
  IF rossi > 0 THEN
    RAISE EXCEPTION '% controlli rossi in questo file', rossi;
  END IF;
END $$;

ROLLBACK;
