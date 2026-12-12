-- =============================================================================
-- «Rifai» su un pezzo solo: la chat la legge solo il suo negozio, e il conto è quello del sito (999zu)
-- =============================================================================
-- Gira contro un database ricostruito dalle migrazioni vere (999zt e 999zu comprese):
--   tests/sql/harness/apply.sh mycity_test
--   tests/sql/harness/run.sh   mycity_test
--
-- 11/12/2026 — Il negozio col sito del pulsante sceglie un pezzo e scrive cosa cambiare; l'AD riscrive
-- il pezzo, fa una domanda sola o dice di no. Qui si prova, coi permessi di chi guarda, che:
--   ① la chat la legge solo il negozio entrato, la sua: il negozio A non legge quella del negozio B;
--     un visitatore senza accesso non legge niente; i ritocchi (coi codici dei lavori) dal browser no;
--   ② dal browser nessuno scrive, cambia o cancella la chat; le funzioni non le chiama il browser;
--     nemmeno il server scrive la chat a mano o cancella un ritocco: passa dalle funzioni;
--   ③ un ritocco è una pressione: scrive UNA richiesta; un secondo ritocco o un sito intero mentre
--     il primo è in corso trovano «in_corso»; senza un sito online il ritocco non parte;
--   ④ l'AD fa una domanda sola: la seconda la funzione la rifiuta; la risposta del negozio non scrive
--     una richiesta nuova (è la stessa pressione);
--   ⑤ la fine senza modifica restituisce la pressione del mese e chiude il ritocco, una volta sola;
--   ⑥ il pezzo «fatto» va online e il sito di prima entra in archivio (non si cancella);
--   ⑦ n8n che non prende il ritocco: la corsa si rimette e non conta, il ritocco si chiude con una frase.
-- Tutto in transazione con ROLLBACK: non lascia dati.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated, service_role;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('5e1e0000-0000-4000-8000-0000000002a1', 'ritocco-a-999zu@test.it', '{"role":"seller"}'),
  ('5e1e0000-0000-4000-8000-0000000002b2', 'ritocco-b-999zu@test.it', '{"role":"seller"}'),
  ('5e1e0000-0000-4000-8000-0000000002c3', 'ritocco-c-999zu@test.it', '{"role":"seller"}');

-- Un sito online per un negozio: la corsa della 999zt, chiusa col sito.
CREATE OR REPLACE FUNCTION pg_temp.con_sito(chi uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.sito_dal_pulsante_prendi(chi, false, gen_random_uuid(), 'Negozio 999zu', 'business', now() - interval '1 hour');
  UPDATE public.siti_dal_pulsante
     SET sito = jsonb_build_object('origine', 'ad', 'versione', 1), sito_il = now(), sito_stato = 'pronto'
   WHERE seller_id = chi AND sito_stato = 'in_corso';
END $$;

CREATE OR REPLACE FUNCTION pg_temp.ritocca(chi uuid, lavoro uuid) RETURNS text LANGUAGE sql AS $$
  SELECT public.chiedi_ritocco_sito_dal_pulsante(chi, false, lavoro, 'Negozio 999zu', 'business', 'offerta', 'Cosa vuoi cambiare?', 'Manca il pane di segale')->>'esito';
$$;

CREATE OR REPLACE FUNCTION pg_temp.come(chi uuid, ruolo text, comando text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int; v text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', chi, 'role', ruolo)::text, true);
  EXECUTE format('SET LOCAL ROLE %I', ruolo);
  BEGIN
    IF comando ILIKE 'select%' THEN
      EXECUTE comando INTO v;
    ELSE
      EXECUTE comando;
      GET DIAGNOSTICS n = ROW_COUNT;
      v := 'scritto ' || n;
    END IF;
    RESET ROLE;
    RETURN coalesce(v, 'niente');
  EXCEPTION WHEN insufficient_privilege THEN
    RESET ROLE;
    RETURN 'negato';
  END;
END $$;

DO $$
DECLARE
  a constant uuid := '5e1e0000-0000-4000-8000-0000000002a1';
  b constant uuid := '5e1e0000-0000-4000-8000-0000000002b2';
  c constant uuid := '5e1e0000-0000-4000-8000-0000000002c3';
  lavoro_a constant uuid := '5e1e0000-0000-4000-8000-00000000a001';
  lavoro_b constant uuid := '5e1e0000-0000-4000-8000-00000000b001';
  lavoro_b2 constant uuid := '5e1e0000-0000-4000-8000-00000000b002';
  risposta_a constant uuid := '5e1e0000-0000-4000-8000-00000000a002';
  v text;
  n int;
  rit_a bigint;
BEGIN
  PERFORM pg_temp.con_sito(a);
  PERFORM pg_temp.con_sito(b);

  -- ③ un ritocco è una pressione, una corsa alla volta, solo su un sito online
  SELECT count(*) INTO n FROM public.richieste_sito_dal_pulsante WHERE seller_id = a;
  v := pg_temp.ritocca(a, lavoro_a);
  INSERT INTO esiti VALUES ('③ il ritocco su un sito online parte', v = 'presa', v);
  INSERT INTO esiti VALUES ('③ il ritocco scrive una richiesta sola (è una pressione)',
    (SELECT count(*) FROM public.richieste_sito_dal_pulsante WHERE seller_id = a) = n + 1,
    (SELECT count(*) FROM public.richieste_sito_dal_pulsante WHERE seller_id = a)::text);
  v := pg_temp.ritocca(a, gen_random_uuid());
  INSERT INTO esiti VALUES ('③ un secondo ritocco mentre il primo è in corso trova «in_corso»', v = 'in_corso', v);
  v := public.chiedi_sito_dal_pulsante(a, false, gen_random_uuid(), 'Negozio 999zu', 'business')->>'esito';
  INSERT INTO esiti VALUES ('③ un sito intero mentre il ritocco è in corso trova «in_corso»', v = 'in_corso', v);
  v := pg_temp.ritocca(c, gen_random_uuid());
  INSERT INTO esiti VALUES ('③ senza un sito online il ritocco non parte', v = 'senza_sito', v);
  PERFORM pg_temp.ritocca(b, lavoro_b);
  SELECT id INTO rit_a FROM public.ritocchi_sito_dal_pulsante WHERE lavoro = lavoro_a;

  -- ① chi legge la chat
  v := pg_temp.come(a, 'authenticated', 'SELECT count(*)::text FROM public.messaggi_ritocco_sito');
  INSERT INTO esiti VALUES ('① il negozio A legge la sua chat (la domanda della pagina e il suo messaggio)', v = '2', v);
  v := pg_temp.come(a, 'authenticated', format('SELECT count(*)::text FROM public.messaggi_ritocco_sito WHERE seller_id = %L', b));
  INSERT INTO esiti VALUES ('① il negozio A non legge la chat del negozio B', v = '0', v);
  v := pg_temp.come(b, 'authenticated', format('SELECT count(*)::text FROM public.messaggi_ritocco_sito WHERE seller_id = %L', a));
  INSERT INTO esiti VALUES ('① il negozio B non legge la chat del negozio A', v = '0', v);
  v := pg_temp.come(c, 'authenticated', 'SELECT count(*)::text FROM public.messaggi_ritocco_sito');
  INSERT INTO esiti VALUES ('① un negozio senza ritocchi non legge niente', v = '0', v);
  v := pg_temp.come('00000000-0000-0000-0000-000000000000', 'anon', 'SELECT count(*)::text FROM public.messaggi_ritocco_sito');
  INSERT INTO esiti VALUES ('① un visitatore senza accesso non legge la chat', v = 'negato', v);
  v := pg_temp.come(a, 'authenticated', 'SELECT count(*)::text FROM public.ritocchi_sito_dal_pulsante');
  INSERT INTO esiti VALUES ('① dal browser i ritocchi (coi codici dei lavori) non si leggono', v = 'negato', v);
  v := pg_temp.come('00000000-0000-0000-0000-000000000000', 'anon', 'SELECT count(*)::text FROM public.ritocchi_sito_dal_pulsante');
  INSERT INTO esiti VALUES ('① un visitatore non legge i ritocchi', v = 'negato', v);

  -- ② chi scrive
  v := pg_temp.come(a, 'authenticated', format($q$INSERT INTO public.messaggi_ritocco_sito (ritocco_id, seller_id, chi, testo) VALUES (%s, %L, 'ad', 'finto')$q$, rit_a, a));
  INSERT INTO esiti VALUES ('② il negozio non scrive direttamente nella chat', v = 'negato', v);
  v := pg_temp.come(a, 'authenticated', $q$UPDATE public.messaggi_ritocco_sito SET testo = 'cambiato'$q$);
  INSERT INTO esiti VALUES ('② il negozio non cambia la chat', v = 'negato', v);
  v := pg_temp.come(a, 'authenticated', 'DELETE FROM public.messaggi_ritocco_sito');
  INSERT INTO esiti VALUES ('② il negozio non cancella la chat', v = 'negato', v);
  v := pg_temp.come('00000000-0000-0000-0000-000000000000', 'anon', $q$UPDATE public.messaggi_ritocco_sito SET testo = 'x'$q$);
  INSERT INTO esiti VALUES ('② un visitatore non scrive la chat', v = 'negato', v);
  v := pg_temp.come(a, 'authenticated', format($q$SELECT public.chiedi_ritocco_sito_dal_pulsante(%L, true, gen_random_uuid(), 'x', 'premium', 'offerta', 'd', 'm')::text$q$, a));
  INSERT INTO esiti VALUES ('② il browser non chiama la funzione che prende il ritocco', v = 'negato', v);
  v := pg_temp.come(a, 'authenticated', format($q$SELECT public.ritocco_sito_risposta(%L, gen_random_uuid(), 'm')::text$q$, a));
  INSERT INTO esiti VALUES ('② il browser non chiama la funzione della risposta', v = 'negato', v);
  v := pg_temp.come(a, 'service_role', format($q$SELECT public.ritocco_sito_scrivi(%s, %L, 'ad', 'x')::text$q$, rit_a, a));
  INSERT INTO esiti VALUES ('② nemmeno il server chiama la funzione interna che scrive un messaggio', v = 'negato', v);
  v := pg_temp.come(a, 'service_role', format($q$INSERT INTO public.messaggi_ritocco_sito (ritocco_id, seller_id, chi, testo) VALUES (%s, %L, 'ad', 'finto')$q$, rit_a, a));
  INSERT INTO esiti VALUES ('② il server non scrive la chat a mano', v = 'negato', v);
  v := pg_temp.come(a, 'service_role', 'DELETE FROM public.ritocchi_sito_dal_pulsante');
  INSERT INTO esiti VALUES ('② il server non cancella un ritocco', v = 'negato', v);
  v := pg_temp.come(a, 'service_role', 'SELECT count(*)::text FROM public.messaggi_ritocco_sito');
  INSERT INTO esiti VALUES ('② il server legge la chat (la manda all AD)', v = '4', v);

  -- ④ una domanda sola; la risposta non è una pressione nuova
  v := public.ritocco_sito_domanda(lavoro_a, 'Quale pane manca?')::text;
  INSERT INTO esiti VALUES ('④ la prima domanda dell AD entra', v = 'true', v);
  SELECT count(*) INTO n FROM public.richieste_sito_dal_pulsante WHERE seller_id = a;
  v := public.ritocco_sito_risposta(a, risposta_a, 'Il pane di segale')->>'esito';
  INSERT INTO esiti VALUES ('④ la risposta del negozio riprende il ritocco', v = 'ripresa', v);
  INSERT INTO esiti VALUES ('④ la risposta non scrive una richiesta nuova',
    (SELECT count(*) FROM public.richieste_sito_dal_pulsante WHERE seller_id = a) = n,
    (SELECT count(*) FROM public.richieste_sito_dal_pulsante WHERE seller_id = a)::text);
  v := public.ritocco_sito_domanda(risposta_a, 'E poi?')::text;
  INSERT INTO esiti VALUES ('④ la seconda domanda dell AD è rifiutata', v = 'false', v);
  v := (SELECT domande::text FROM public.ritocchi_sito_dal_pulsante WHERE lavoro = lavoro_a);
  INSERT INTO esiti VALUES ('④ il ritocco tiene una domanda sola', v = '1', v);
  v := public.ritocco_sito_risposta(b, gen_random_uuid(), 'non mi hanno chiesto niente')->>'esito';
  INSERT INTO esiti VALUES ('④ senza una domanda la risposta non entra', v = 'nessuna_domanda', v);

  -- ⑥ «fatto»: il pezzo va online, il sito di prima in archivio. La risposta vecchia (il primo codice) non entra.
  v := public.ritocco_sito_fatto(lavoro_a, lavoro_a, '{"origine":"ad","versione":"vecchia"}'::jsonb, 'Ho aggiunto il pane.')::text;
  INSERT INTO esiti VALUES ('⑥ la risposta col codice di prima della domanda non entra', v = 'false', v);
  SELECT count(*) INTO n FROM public.siti_dal_pulsante_archivio WHERE seller_id = a;
  v := public.ritocco_sito_fatto(lavoro_a, risposta_a, '{"origine":"ad","versione":2}'::jsonb, 'Ho aggiunto il pane di segale.')::text;
  INSERT INTO esiti VALUES ('⑥ il pezzo fatto va online', v = 'true' AND (SELECT sito->>'versione' FROM public.siti_dal_pulsante WHERE seller_id = a) = '2', v);
  INSERT INTO esiti VALUES ('⑥ il sito di prima entra in archivio',
    (SELECT count(*) FROM public.siti_dal_pulsante_archivio WHERE seller_id = a) = n + 1,
    (SELECT count(*) FROM public.siti_dal_pulsante_archivio WHERE seller_id = a)::text);
  v := (SELECT stato FROM public.richieste_sito_dal_pulsante WHERE lavoro = lavoro_a);
  INSERT INTO esiti VALUES ('⑥ il ritocco fatto conta (la richiesta resta partita)', v = 'partita', v);

  -- ⑤ fine senza modifica: la pressione torna, una volta sola
  v := public.ritocco_sito_senza_modifica(lavoro_b, 'Il pezzo del sito non è cambiato.', 'Qui posso solo cambiare «Cosa offriamo» del tuo sito.')::text;
  INSERT INTO esiti VALUES ('⑤ la fine senza modifica chiude la corsa', v = 'true', v);
  v := (SELECT stato FROM public.richieste_sito_dal_pulsante WHERE lavoro = lavoro_b);
  INSERT INTO esiti VALUES ('⑤ la pressione torna al negozio (restituita)', v = 'restituita', v);
  v := (SELECT stato FROM public.ritocchi_sito_dal_pulsante WHERE lavoro = lavoro_b);
  INSERT INTO esiti VALUES ('⑤ il ritocco si chiude', v = 'chiuso', v);
  SELECT count(*) INTO n FROM public.messaggi_ritocco_sito WHERE seller_id = b;
  v := public.ritocco_sito_senza_modifica(lavoro_b, 'di nuovo', 'di nuovo')::text;
  INSERT INTO esiti VALUES ('⑤ chiudere due volte non restituisce due volte', v = 'false', v);
  INSERT INTO esiti VALUES ('⑤ chiudere due volte non scrive due volte nella chat',
    (SELECT count(*) FROM public.messaggi_ritocco_sito WHERE seller_id = b) = n,
    (SELECT count(*) FROM public.messaggi_ritocco_sito WHERE seller_id = b)::text);
  v := (SELECT sito->>'versione' FROM public.siti_dal_pulsante WHERE seller_id = b);
  INSERT INTO esiti VALUES ('⑤ il sito di prima resta online', v = '1', v);

  -- ⑦ (collaudo dell'11/12, D2) n8n non prende il ritocco: la corsa si rimette, non conta, il ritocco si chiude con la frase
  v := pg_temp.ritocca(b, lavoro_b2);
  INSERT INTO esiti VALUES ('⑦ un nuovo ritocco del negozio B parte', v = 'presa', v);
  SELECT count(*) INTO n FROM public.messaggi_ritocco_sito WHERE seller_id = b;
  v := public.ritocco_sito_non_partito(lavoro_b2, 'Il sito non è partito.', 'La richiesta non è partita, non conta: riprova tra poco.')::text;
  INSERT INTO esiti VALUES ('⑦ il ritocco non partito si rimette', v = 'true', v);
  v := (SELECT stato FROM public.richieste_sito_dal_pulsante WHERE lavoro = lavoro_b2);
  INSERT INTO esiti VALUES ('⑦ la richiesta non conta (non_partita)', v = 'non_partita', v);
  v := (SELECT stato FROM public.ritocchi_sito_dal_pulsante WHERE lavoro = lavoro_b2);
  INSERT INTO esiti VALUES ('⑦ il ritocco non partito si chiude', v = 'chiuso', v);
  v := public.ritocco_sito_non_partito(lavoro_b2, 'di nuovo', 'di nuovo')::text;
  INSERT INTO esiti VALUES ('⑦ rimettere due volte non fa niente la seconda', v = 'false', v);
  INSERT INTO esiti VALUES ('⑦ la frase dell AD entra nella chat una volta sola',
    (SELECT count(*) FROM public.messaggi_ritocco_sito WHERE seller_id = b) = n + 1,
    (SELECT count(*) FROM public.messaggi_ritocco_sito WHERE seller_id = b)::text);
  v := pg_temp.come(b, 'authenticated', format($q$SELECT public.ritocco_sito_non_partito(%L, 'x', 'y')::text$q$, lavoro_b2));
  INSERT INTO esiti VALUES ('⑦ il browser non chiama la funzione che rimette il ritocco', v = 'negato', v);
END $$;

DO $$
DECLARE r record; rossi int;
BEGIN
  FOR r IN SELECT * FROM esiti ORDER BY nome LOOP
    RAISE INFO '%  %  — %', CASE WHEN r.ok THEN 'ok  ' ELSE 'ROTTO' END, r.nome, r.dettaglio;
  END LOOP;
  SELECT count(*) INTO rossi FROM esiti WHERE ok IS NOT TRUE;
  IF rossi > 0 THEN
    RAISE EXCEPTION '% controlli su % sono rossi', rossi, (SELECT count(*) FROM esiti);
  END IF;
  RAISE INFO 'tutti verdi: % controlli', (SELECT count(*) FROM esiti);
END $$;

ROLLBACK;
