-- =============================================================================
-- Il sito dal pulsante tiene il conto, non perde il sito di prima e resta del suo negozio (999zt)
-- =============================================================================
-- Gira contro un database ricostruito dalle migrazioni vere (999zt compresa):
--   tests/sql/harness/apply.sh mycity_test
--   tests/sql/harness/run.sh   mycity_test
--
-- Nicola, 9/12/2026 verso le 23:15: un negozio genera il sito al massimo 10 volte al mese con la
-- versione gratis; in tutto il pulsante fa partire al massimo 10 siti al giorno; mese e giorno si
-- contano a Piacenza. Il 10/12/2026 Nicola ha tolto il tetto del mese all'abbonamento («tieni 10
-- modifiche al mese gratis e nell'abbonamento invece sono illimitate»; prima erano 20). Qui si
-- prova, sul database vero, che:
--   ① l'11ª richiesta del mese di un negozio gratis è rifiutata (e la 9ª e la 10ª passano); la
--     funzione dei tetti dice 10, 10 e 3 per il gratis e nessun tetto del mese per l'abbonato;
--   ② l'abbonato passa la 30ª, la 31ª e oltre nel mese (anche con più di 100 richieste nel mese),
--     ma la 4ª del giorno è rifiutata col tetto del negozio: i 3 al giorno valgono anche per lui;
--   ③ l'11ª richiesta del giorno, sommando tutti i negozi, è rifiutata; il giorno dopo si riparte;
--   ④ il mese è quello di Piacenza: le 00:30 del 1° dicembre (23:30 UTC del 30) contano in dicembre;
--     e con l'ora legale le 00:30 del 1° aprile 2027 (22:30 UTC del 31 marzo) contano in aprile;
--   ⑤ il secondo clic trova la corsa del primo e non scrive una seconda richiesta;
--   ⑥ una corsa che n8n non prende torna «da_collegare» col motivo e il conto non scende;
--   ⑦ il sito online resta mentre l'AD scrive e quando sbaglia; sostituito, va in archivio;
--     se il negozio ha cambiato nome, il sito di prima tiene il suo (e il suo indirizzo) finché il
--     nuovo non è pronto, e in archivio entra col nome con cui era online;
--   ⑧ dal browser nessuno legge né scrive (la pagina passa dal server: collaudo del 10/12); le funzioni
--     interne non le chiama nessuno da fuori; il server non cancella niente;
--   ⑨ regola del 10/12 alle 11:57 (Nicola): una pressione conta solo se il sito arriva. Una corsa
--     finita senza sito restituisce la pressione del mese e tiene il posto del giorno; chiudere due
--     volte restituisce una volta sola; una chiusura senza sito per un'altra strada è rifiutata;
--   ⑩ (Nicola, 10/12 alle 13:14) un negozio preme al massimo 3 volte al giorno, contando le
--     restituite: la 4ª è rifiutata col suo tetto, un altro negozio passa; una pressione rimessa
--     subito (non_partita) non conta nei 3 (deciso da Nicola il 10/12/2026 alle 22:10) e libera il
--     posto del giorno di tutti; le sequenze delle due tabelle nuove non le usa nessuno da fuori.
-- Le date fisse (novembre 2026) passano dalla funzione interna `sito_dal_pulsante_prendi`, che
-- prende l'ora come argomento: così la prova regge in qualunque giorno del mese giri la CI.
-- Due clic DAVVERO insieme, da due sessioni, li prova il file «…-due-clic-insieme».
-- Tutto in transazione con ROLLBACK: non lascia dati.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated, service_role;

INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT v.id::uuid, v.email, '{"role":"seller"}'::jsonb
  FROM (VALUES
    ('5e1e0000-0000-4000-8000-00000000000a', 'gratis-999zt@test.it'),
    ('5e1e0000-0000-4000-8000-00000000000b', 'abbonato-999zt@test.it'),
    ('5e1e0000-0000-4000-8000-00000000000d', 'piacenza-999zt@test.it'),
    ('5e1e0000-0000-4000-8000-00000000000e', 'clic-999zt@test.it'),
    ('5e1e0000-0000-4000-8000-00000000000f', 'altro-999zt@test.it'),
    ('5e1e0000-0000-4000-8000-000000000011', 'estate-999zt@test.it'),
    ('5e1e0000-0000-4000-8000-000000000012', 'restituita-999zt@test.it'),
    ('5e1e0000-0000-4000-8000-000000000013', 'tre-volte-999zt@test.it'),
    ('5e1e0000-0000-4000-8000-000000000014', 'un-altro-999zt@test.it'),
    ('5e1e0000-0000-4000-8000-000000000015', 'rimesso-999zt@test.it')
  ) AS v(id, email)
UNION ALL
SELECT format('5e1e0000-0000-4000-8000-0000000000%s', lpad(to_hex(n), 2, '0'))::uuid, format('giorno-%s-999zt@test.it', n), '{"role":"seller"}'::jsonb
  FROM generate_series(193, 203) AS n;  -- 0xc1 … 0xcb: undici negozi per il tetto del giorno

-- Una richiesta a un'ora di Piacenza data: l'esito («presa», «in_corso», «tetto_mese», «tetto_giorno»).
CREATE OR REPLACE FUNCTION pg_temp.prendi(chi uuid, abbonato boolean, quando timestamptz) RETURNS text LANGUAGE sql AS $$
  SELECT public.sito_dal_pulsante_prendi(chi, abbonato, gen_random_uuid(), 'Negozio 999zt',
           CASE WHEN abbonato THEN 'premium' ELSE 'business' END, quando)->>'esito';
$$;
-- L'AD finisce col sito: la corsa si chiude, conta (regola del 10/12: conta solo un sito arrivato),
-- e il negozio può premere di nuovo.
CREATE OR REPLACE FUNCTION pg_temp.chiudi(chi uuid) RETURNS void LANGUAGE sql AS $$
  UPDATE public.siti_dal_pulsante SET sito = jsonb_build_object('prova', gen_random_uuid()), sito_il = now(), sito_stato = 'pronto'
   WHERE seller_id = chi AND sito_stato = 'in_corso';
$$;
-- L'AD finisce senza sito: la corsa si chiude con la funzione del server, che restituisce la pressione.
CREATE OR REPLACE FUNCTION pg_temp.senza_sito(chi uuid) RETURNS boolean LANGUAGE sql AS $$
  SELECT public.sito_dal_pulsante_senza_sito(
    (SELECT lavoro_sito FROM public.siti_dal_pulsante WHERE seller_id = chi AND sito_stato = 'in_corso'), 'Il sito nuovo non è arrivato.');
$$;
-- Un giorno di novembre 2026 alle 10 di Piacenza.
CREATE OR REPLACE FUNCTION pg_temp.novembre(g int) RETURNS timestamptz LANGUAGE sql AS $$
  SELECT (make_timestamp(2026, 11, g, 10, 0, 0) AT TIME ZONE 'Europe/Rome');
$$;
CREATE OR REPLACE FUNCTION pg_temp.negozio_del_giorno(n int) RETURNS uuid LANGUAGE sql AS $$
  SELECT format('5e1e0000-0000-4000-8000-0000000000%s', lpad(to_hex(192 + n), 2, '0'))::uuid;
$$;

-- ① ② ③ ④ — i tetti -------------------------------------------------------------------------------
DO $$
DECLARE
  a constant uuid := '5e1e0000-0000-4000-8000-00000000000a';
  b constant uuid := '5e1e0000-0000-4000-8000-00000000000b';
  d constant uuid := '5e1e0000-0000-4000-8000-00000000000d';
  v text;
  passate int;
  r jsonb;
BEGIN
  -- I tetti, dalla funzione sola (Nicola, 10/12/2026: 10 gratis, nessun tetto del mese per l'abbonato).
  SELECT format('%s %s %s', coalesce(mese::text, 'nessuno'), giorno, negozio_giorno) INTO v FROM public.sito_dal_pulsante_tetti(false);
  INSERT INTO esiti VALUES ('① i tetti della versione gratis: 10 al mese, 10 al giorno in tutto, 3 al giorno per negozio', v = '10 10 3', v);
  SELECT format('%s %s %s', coalesce(mese::text, 'nessuno'), giorno, negozio_giorno) INTO v FROM public.sito_dal_pulsante_tetti(true);
  INSERT INTO esiti VALUES ('① i tetti dell abbonamento: nessuno al mese, 10 al giorno in tutto, 3 al giorno per negozio', v = 'nessuno 10 3', v);

  -- ① Gratis: dieci richieste in dieci giorni di novembre, poi l'undicesima. Al confine: la 9ª, la 10ª, l'11ª.
  passate := 0;
  FOR g IN 2..11 LOOP
    v := pg_temp.prendi(a, false, pg_temp.novembre(g));
    IF v = 'presa' THEN passate := passate + 1; END IF;
    IF g = 10 THEN
      INSERT INTO esiti VALUES ('① gratis: la 9ª richiesta del mese passa', v = 'presa', v);
    ELSIF g = 11 THEN
      INSERT INTO esiti VALUES ('① gratis: la 10ª richiesta del mese passa', v = 'presa', v);
    END IF;
    PERFORM pg_temp.chiudi(a);
  END LOOP;
  INSERT INTO esiti VALUES ('① gratis: le prime 10 richieste del mese passano', passate = 10, passate || ' su 10');
  v := pg_temp.prendi(a, false, pg_temp.novembre(12));
  INSERT INTO esiti VALUES ('① gratis: l 11ª richiesta del mese è rifiutata col tetto del mese', v = 'tetto_mese', v);
  v := pg_temp.prendi(a, false, (make_timestamp(2026, 12, 1, 10, 0, 0) AT TIME ZONE 'Europe/Rome'));
  INSERT INTO esiti VALUES ('① gratis: il mese dopo si riparte', v = 'presa', v);
  PERFORM pg_temp.chiudi(a);

  -- ② Abbonato: nessun tetto del mese (Nicola, 10/12/2026). Trenta richieste, due al giorno dal 2 al 16
  -- novembre (sotto i 3 al giorno del negozio); poi il 17 la 31ª, la 32ª e la 33ª, e la 34ª è la 4ª del giorno.
  passate := 0;
  FOR k IN 1..30 LOOP
    v := pg_temp.prendi(b, true, pg_temp.novembre(2 + (k - 1) / 2) + ((k - 1) % 2) * interval '1 hour');
    IF v = 'presa' THEN passate := passate + 1; END IF;
    IF k = 11 THEN
      INSERT INTO esiti VALUES ('② abbonato: l 11ª richiesta del mese passa (il tetto gratis non vale per lui)', v = 'presa', v);
    ELSIF k = 21 THEN
      INSERT INTO esiti VALUES ('② abbonato: la 21ª richiesta del mese passa (il vecchio tetto di 20 non c è più)', v = 'presa', v);
    END IF;
    PERFORM pg_temp.chiudi(b);
  END LOOP;
  INSERT INTO esiti VALUES ('② abbonato: le prime 30 richieste del mese passano', passate = 30, passate || ' su 30');
  FOR k IN 31..33 LOOP
    v := pg_temp.prendi(b, true, pg_temp.novembre(17) + (k - 31) * interval '1 hour');
    INSERT INTO esiti VALUES (format('② abbonato: la %sª richiesta del mese passa', k), v = 'presa', v);
    PERFORM pg_temp.chiudi(b);
  END LOOP;
  v := pg_temp.prendi(b, true, pg_temp.novembre(17) + interval '3 hours');
  INSERT INTO esiti VALUES ('② abbonato: la 34ª del mese, 4ª del giorno, è rifiutata col tetto del negozio', v = 'tetto_negozio_giorno', v);
  r := public.sito_dal_pulsante_conto_al(b, true, pg_temp.novembre(17));
  INSERT INTO esiti VALUES ('② abbonato: il conto dice 33 nel mese e nessun tetto del mese (null)', (r->>'usati')::int = 33 AND r->'tetto' = 'null'::jsonb, r::text);
  -- Decimo collaudo (A D3): anche la presa di un abbonato risponde «nessun tetto del mese» (null), non 0. La pagina legge
  -- questo numero subito dopo la pressione: con 0 il riquadro direbbe all'abbonato che i siti del mese sono finiti.
  r := public.sito_dal_pulsante_prendi(b, true, gen_random_uuid(), 'Negozio 999zt', 'premium', pg_temp.novembre(18));
  INSERT INTO esiti VALUES ('② abbonato: la presa risponde nessun tetto del mese (null)', r->>'esito' = 'presa' AND r->'tetto' = 'null'::jsonb, r::text);
  PERFORM pg_temp.chiudi(b);

  -- ② Abbonato oltre 100 nel mese: 120 richieste partite il 5 ottobre 2026 (scritte qui, nella transazione
  -- della prova), poi tre pressioni il 20 ottobre passano e la quarta no. Date passate: nessun giorno di CI ci cade.
  INSERT INTO public.richieste_sito_dal_pulsante (seller_id, lavoro, abbonato, chiesta_il)
  SELECT b, gen_random_uuid(), true, (make_timestamp(2026, 10, 5, 9, 0, 0) AT TIME ZONE 'Europe/Rome') + n * interval '1 minute'
    FROM generate_series(1, 120) AS n;
  FOR k IN 121..123 LOOP
    v := pg_temp.prendi(b, true, (make_timestamp(2026, 10, 20, 10, 0, 0) AT TIME ZONE 'Europe/Rome') + (k - 121) * interval '1 hour');
    INSERT INTO esiti VALUES (format('② abbonato: la %sª richiesta del mese passa', k), v = 'presa', v);
    PERFORM pg_temp.chiudi(b);
  END LOOP;
  v := pg_temp.prendi(b, true, (make_timestamp(2026, 10, 20, 13, 0, 0) AT TIME ZONE 'Europe/Rome'));
  INSERT INTO esiti VALUES ('② abbonato: la 124ª del mese, 4ª del giorno, è rifiutata col tetto del negozio', v = 'tetto_negozio_giorno', v);
  -- Controprova: la stessa storia per un negozio gratis si fermerebbe al mese.
  v := public.sito_dal_pulsante_prendi(b, false, gen_random_uuid(), 'Negozio 999zt', 'business', (make_timestamp(2026, 10, 21, 10, 0, 0) AT TIME ZONE 'Europe/Rome'))->>'esito';
  INSERT INTO esiti VALUES ('② controprova: con 123 nel mese, da gratis la richiesta è rifiutata col tetto del mese', v = 'tetto_mese', v);

  -- ③ Il giorno, sommando tutti i negozi: dieci negozi diversi il 25 novembre, poi un undicesimo.
  passate := 0;
  FOR n IN 1..10 LOOP
    IF pg_temp.prendi(pg_temp.negozio_del_giorno(n), false, pg_temp.novembre(25)) = 'presa' THEN passate := passate + 1; END IF;
  END LOOP;
  INSERT INTO esiti VALUES ('③ le prime 10 richieste del giorno, di 10 negozi, passano', passate = 10, passate || ' su 10');
  v := pg_temp.prendi(pg_temp.negozio_del_giorno(11), false, pg_temp.novembre(25));
  INSERT INTO esiti VALUES ('③ l 11ª richiesta del giorno è rifiutata col tetto del giorno, anche da un negozio nuovo', v = 'tetto_giorno', v);
  v := pg_temp.prendi(pg_temp.negozio_del_giorno(11), false, pg_temp.novembre(26));
  INSERT INTO esiti VALUES ('③ il giorno dopo si riparte', v = 'presa', v);

  -- ④ Il mese di Piacenza: dieci richieste a novembre, poi due ore vicine alla mezzanotte del 30.
  FOR g IN 2..11 LOOP
    PERFORM pg_temp.prendi(d, false, pg_temp.novembre(g));
    PERFORM pg_temp.chiudi(d);
  END LOOP;
  v := pg_temp.prendi(d, false, timestamptz '2026-11-30 22:30:00+00');
  INSERT INTO esiti VALUES ('④ le 23:30 del 30 novembre a Piacenza sono ancora novembre: tetto del mese', v = 'tetto_mese', v);
  v := pg_temp.prendi(d, false, timestamptz '2026-11-30 23:30:00+00');
  INSERT INTO esiti VALUES ('④ le 00:30 del 1° dicembre a Piacenza (23:30 UTC del 30) sono già dicembre: passa', v = 'presa', v);
  SELECT giorno::text INTO v FROM public.richieste_sito_dal_pulsante WHERE seller_id = d ORDER BY chiesta_il DESC LIMIT 1;
  INSERT INTO esiti VALUES ('④ il registro scrive il giorno di Piacenza', v = '2026-12-01', v);
END $$;

-- ④ con l'ora legale (collaudo del 10/12, M5): Piacenza è a UTC+2 dal 28 marzo 2027.
DO $$
DECLARE
  s constant uuid := '5e1e0000-0000-4000-8000-000000000011';
  v text;
  g int;
BEGIN
  FOR g IN 1..10 LOOP
    PERFORM pg_temp.prendi(s, false, (make_timestamp(2027, 3, g, 10, 0, 0) AT TIME ZONE 'Europe/Rome'));
    PERFORM pg_temp.chiudi(s);
  END LOOP;
  v := pg_temp.prendi(s, false, timestamptz '2027-03-31 21:30:00+00');
  INSERT INTO esiti VALUES ('④ estate: le 23:30 del 31 marzo 2027 a Piacenza sono ancora marzo: tetto del mese', v = 'tetto_mese', v);
  v := pg_temp.prendi(s, false, timestamptz '2027-03-31 22:30:00+00');
  INSERT INTO esiti VALUES ('④ estate: le 00:30 del 1° aprile a Piacenza (22:30 UTC del 31 marzo) sono già aprile: passa', v = 'presa', v);
  SELECT giorno::text INTO v FROM public.richieste_sito_dal_pulsante WHERE seller_id = s ORDER BY chiesta_il DESC LIMIT 1;
  INSERT INTO esiti VALUES ('④ estate: il registro scrive il 1° aprile', v = '2027-04-01', v);
END $$;

-- ⑤ ⑥ ⑦ — due clic, n8n giù, il sito di prima ------------------------------------------------------
DO $$
DECLARE
  e constant uuid := '5e1e0000-0000-4000-8000-00000000000e';
  l1 constant uuid := 'e1e00000-0000-4000-8000-000000000001';
  l2 constant uuid := 'e1e00000-0000-4000-8000-000000000002';
  l3 constant uuid := 'e1e00000-0000-4000-8000-000000000003';
  l4 constant uuid := 'e1e00000-0000-4000-8000-000000000004';
  l5 constant uuid := 'e1e00000-0000-4000-8000-000000000005';
  r jsonb;
  riga record;
  v text;
  n int;
  primo constant jsonb := '{"origine":"ad","fascia":"business","sottotitolo":"Il primo","pagine":[{"titolo":"Home","percorso":"/","sezioni":[]}]}';
  secondo constant jsonb := '{"origine":"ad","fascia":"business","sottotitolo":"Il secondo","pagine":[{"titolo":"Home","percorso":"/","sezioni":[]}]}';
BEGIN
  -- ⑤ Il primo clic prende la corsa, il secondo la trova.
  r := public.chiedi_sito_dal_pulsante(e, false, l1, 'Bar Clic', 'business');
  INSERT INTO esiti VALUES ('⑤ il primo clic prende la corsa', r->>'esito' = 'presa' AND (r->>'usati')::int = 1 AND (r->>'tetto')::int = 10, r::text);
  r := public.chiedi_sito_dal_pulsante(e, false, l2, 'Bar Clic', 'business');
  INSERT INTO esiti VALUES ('⑤ il secondo clic trova la corsa del primo', r->>'esito' = 'in_corso', r->>'esito');
  SELECT count(*) INTO n FROM public.richieste_sito_dal_pulsante WHERE seller_id = e;
  INSERT INTO esiti VALUES ('⑤ due clic scrivono una richiesta sola', n = 1, n || ' richieste');
  SELECT lavoro_sito::text INTO v FROM public.siti_dal_pulsante WHERE seller_id = e;
  INSERT INTO esiti VALUES ('⑤ la corsa è quella del primo clic', v = l1::text, v);

  -- ⑥ n8n non prende il lavoro.
  INSERT INTO esiti VALUES ('⑥ un codice che non è in corso non tocca niente',
    public.sito_dal_pulsante_non_partito(l2, 'n8n non risponde') = false, 'risposta: falso');
  INSERT INTO esiti VALUES ('⑥ la corsa che n8n non prende si rimette',
    public.sito_dal_pulsante_non_partito(l1, 'l''AD non è partito: n8n non risponde') = true, 'risposta: vero');
  SELECT * INTO riga FROM public.siti_dal_pulsante WHERE seller_id = e;
  INSERT INTO esiti VALUES ('⑥ la riga torna «da_collegare» col motivo, senza codice e senza nome in attesa',
    riga.sito_stato = 'da_collegare' AND riga.sito_errore LIKE '%n8n non risponde%' AND riga.lavoro_sito IS NULL AND riga.nome_richiesto IS NULL,
    format('%s · %s · %s', riga.sito_stato, riga.sito_errore, coalesce(riga.lavoro_sito::text, 'nessun codice')));
  r := public.conto_sito_dal_pulsante(e, false);
  INSERT INTO esiti VALUES ('⑥ il conto del mese torna a zero', (r->>'usati')::int = 0, r::text);
  SELECT count(*) INTO n FROM public.richieste_sito_dal_pulsante WHERE seller_id = e AND stato = 'non_partita' AND lavoro = l1;
  INSERT INTO esiti VALUES ('⑥ la richiesta non partita resta scritta, non si cancella', n = 1, n || ' righe non partite');

  -- ⑦ Il sito di prima.
  r := public.chiedi_sito_dal_pulsante(e, false, l3, 'Bar Clic', 'business');
  UPDATE public.siti_dal_pulsante SET sito = primo, sito_stato = 'pronto', sito_il = now() - interval '1 day'
   WHERE lavoro_sito = l3 AND sito_stato = 'in_corso';
  SELECT count(*) INTO n FROM public.siti_dal_pulsante_archivio WHERE seller_id = e;
  INSERT INTO esiti VALUES ('⑦ il primo sito va online senza archiviare niente', n = 0, n || ' in archivio');

  r := public.chiedi_sito_dal_pulsante(e, false, l4, 'Bar Clic', 'business');
  SELECT * INTO riga FROM public.siti_dal_pulsante WHERE seller_id = e;
  INSERT INTO esiti VALUES ('⑦ mentre l AD scrive il nuovo, il sito di prima resta online',
    r->>'esito' = 'presa' AND riga.sito_stato = 'in_corso' AND riga.sito->>'sottotitolo' = 'Il primo',
    format('%s · %s', riga.sito_stato, riga.sito->>'sottotitolo'));
  PERFORM public.sito_dal_pulsante_senza_sito(l4, 'la bozza del sito dell’AD ha un prezzo');
  SELECT * INTO riga FROM public.siti_dal_pulsante WHERE seller_id = e;
  INSERT INTO esiti VALUES ('⑦ se il nuovo va storto, il sito di prima resta online',
    riga.sito_stato = 'errore' AND riga.sito->>'sottotitolo' = 'Il primo', format('%s · %s', riga.sito_stato, riga.sito->>'sottotitolo'));

  -- Il negozio ha cambiato nome: il nome nuovo aspetta, il sito di prima tiene il suo indirizzo.
  r := public.chiedi_sito_dal_pulsante(e, false, l5, 'Bar Clic Nuovo', 'business');
  SELECT * INTO riga FROM public.siti_dal_pulsante WHERE seller_id = e;
  INSERT INTO esiti VALUES ('⑦ col nome cambiato, mentre l AD scrive il sito di prima tiene il suo nome',
    r->>'esito' = 'presa' AND riga.nome_attivita = 'Bar Clic' AND riga.nome_richiesto = 'Bar Clic Nuovo',
    format('online: %s · in attesa: %s', riga.nome_attivita, riga.nome_richiesto));
  -- Il nuovo è pronto: il server porta online sito e nome insieme (lib/agenzia/sito-dal-pulsante.ts).
  UPDATE public.siti_dal_pulsante SET sito = secondo, nome_attivita = nome_richiesto, nome_richiesto = NULL, sito_stato = 'pronto', sito_il = now()
   WHERE lavoro_sito = l5 AND sito_stato = 'in_corso';
  SELECT count(*) INTO n FROM public.siti_dal_pulsante_archivio WHERE seller_id = e AND sito->>'sottotitolo' = 'Il primo' AND online_dal < now();
  INSERT INTO esiti VALUES ('⑦ quando il nuovo è pronto, quello di prima va in archivio col giorno in cui era andato online', n = 1, n || ' in archivio');
  SELECT nome_attivita INTO v FROM public.siti_dal_pulsante_archivio WHERE seller_id = e AND sito->>'sottotitolo' = 'Il primo';
  INSERT INTO esiti VALUES ('⑦ in archivio entra col nome con cui era online', v = 'Bar Clic', v);
  SELECT sito->>'sottotitolo' || ' · ' || nome_attivita INTO v FROM public.siti_dal_pulsante WHERE seller_id = e;
  INSERT INTO esiti VALUES ('⑦ online c è il nuovo, col nome nuovo', v = 'Il secondo · Bar Clic Nuovo', v);

  UPDATE public.siti_dal_pulsante SET sito = NULL, sito_stato = 'errore', sito_errore = 'spento a mano' WHERE seller_id = e;
  SELECT count(*) INTO n FROM public.siti_dal_pulsante_archivio WHERE seller_id = e;
  INSERT INTO esiti VALUES ('⑦ anche un sito spento a mano finisce in archivio: non si perde niente', n = 2, n || ' in archivio');

  r := public.conto_sito_dal_pulsante(e, false);
  INSERT INTO esiti VALUES ('⑦ contano solo le corse col sito: quella andata storta è tornata al negozio', (r->>'usati')::int = 2, r::text);
END $$;

-- ⑧ — chi legge e chi scrive -------------------------------------------------------------------------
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

CREATE OR REPLACE FUNCTION pg_temp.rifiutato(comando text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE comando;
    RETURN 'passato';
  EXCEPTION WHEN check_violation OR invalid_parameter_value THEN
    RETURN 'rifiutato';
  END;
END $$;

DO $$
DECLARE
  e constant uuid := '5e1e0000-0000-4000-8000-00000000000e';
  f constant uuid := '5e1e0000-0000-4000-8000-00000000000f';
  v text;
BEGIN
  PERFORM pg_temp.prendi(f, false, pg_temp.novembre(3));

  -- Collaudo del 10/12: la riga porta il codice del lavoro, il motivo e le note dell'AD. Dal browser niente.
  v := pg_temp.come(e, 'authenticated', 'SELECT count(*)::text FROM public.siti_dal_pulsante');
  INSERT INTO esiti VALUES ('⑧ il negozio non legge la tabella dal browser', v = 'negato', v);
  v := pg_temp.come(f, 'authenticated', format('SELECT lavoro_sito::text FROM public.siti_dal_pulsante WHERE seller_id = %L', f));
  INSERT INTO esiti VALUES ('⑧ nemmeno la sua riga: il codice del lavoro non esce verso il browser', v = 'negato', v);
  v := pg_temp.come(f, 'authenticated', format('SELECT sito_errore FROM public.siti_dal_pulsante WHERE seller_id = %L', e));
  INSERT INTO esiti VALUES ('⑧ un altro negozio non legge la riga del primo', v = 'negato', v);
  v := pg_temp.come('00000000-0000-0000-0000-000000000000', 'anon', 'SELECT count(*)::text FROM public.siti_dal_pulsante');
  INSERT INTO esiti VALUES ('⑧ un visitatore senza accesso non legge niente', v = 'negato', v);

  v := pg_temp.come(e, 'authenticated', format($q$UPDATE public.siti_dal_pulsante SET sito_stato = 'pronto' WHERE seller_id = %L$q$, e));
  INSERT INTO esiti VALUES ('⑧ il negozio non cambia la sua riga dal browser', v = 'negato', v);
  v := pg_temp.come(e, 'authenticated', format($q$INSERT INTO public.siti_dal_pulsante (seller_id, nome_attivita, fascia) VALUES (%L, 'x', 'premium')$q$, e));
  INSERT INTO esiti VALUES ('⑧ il negozio non crea righe dal browser', v = 'negato', v);
  v := pg_temp.come(e, 'authenticated', format('DELETE FROM public.siti_dal_pulsante WHERE seller_id = %L', e));
  INSERT INTO esiti VALUES ('⑧ il negozio non cancella la sua riga', v = 'negato', v);
  v := pg_temp.come(e, 'authenticated', 'SELECT count(*)::text FROM public.richieste_sito_dal_pulsante');
  INSERT INTO esiti VALUES ('⑧ il negozio non legge il registro', v = 'negato', v);
  v := pg_temp.come(e, 'authenticated', 'SELECT count(*)::text FROM public.siti_dal_pulsante_archivio');
  INSERT INTO esiti VALUES ('⑧ il negozio non legge l archivio', v = 'negato', v);

  v := pg_temp.come(e, 'authenticated', format($q$SELECT public.chiedi_sito_dal_pulsante(%L, true, gen_random_uuid(), 'x', 'premium')::text$q$, e));
  INSERT INTO esiti VALUES ('⑧ il negozio non chiama la richiesta da sé (si direbbe abbonato)', v = 'negato', v);
  v := pg_temp.come(e, 'authenticated', format('SELECT public.conto_sito_dal_pulsante(%L, false)::text', e));
  INSERT INTO esiti VALUES ('⑧ il negozio non chiama il conto da sé', v = 'negato', v);
  v := pg_temp.come(e, 'authenticated', $q$SELECT public.sito_dal_pulsante_non_partito(gen_random_uuid(), 'x')::text$q$);
  INSERT INTO esiti VALUES ('⑧ il negozio non rimette una corsa da sé', v = 'negato', v);
  v := pg_temp.come(e, 'anon', format($q$SELECT public.chiedi_sito_dal_pulsante(%L, false, gen_random_uuid(), 'x', 'business')::text$q$, e));
  INSERT INTO esiti VALUES ('⑧ un visitatore non chiama la richiesta', v = 'negato', v);
  -- Collaudo del 10/12 (M9, M10): la funzione con l'ora scelta e la rimessa, da fuori, non le chiama nessuno.
  v := pg_temp.come(e, 'authenticated', format($q$SELECT public.sito_dal_pulsante_prendi(%L, false, gen_random_uuid(), 'x', 'business', now() - interval '40 days')::text$q$, e));
  INSERT INTO esiti VALUES ('⑧ il negozio non chiama la funzione con l ora scelta da lui', v = 'negato', v);
  v := pg_temp.come(e, 'anon', format($q$SELECT public.sito_dal_pulsante_prendi(%L, false, gen_random_uuid(), 'x', 'business', now() - interval '40 days')::text$q$, e));
  INSERT INTO esiti VALUES ('⑧ un visitatore non chiama la funzione con l ora scelta da lui', v = 'negato', v);
  v := pg_temp.come(e, 'anon', $q$SELECT public.sito_dal_pulsante_non_partito(gen_random_uuid(), 'x')::text$q$);
  INSERT INTO esiti VALUES ('⑧ un visitatore non rimette una corsa', v = 'negato', v);
  v := pg_temp.come(e, 'anon', format('SELECT public.conto_sito_dal_pulsante(%L, false)::text', e));
  INSERT INTO esiti VALUES ('⑧ un visitatore non chiama il conto', v = 'negato', v);
  v := pg_temp.come(e, 'authenticated', $q$SELECT public.sito_dal_pulsante_senza_sito(gen_random_uuid(), 'x')::text$q$);
  INSERT INTO esiti VALUES ('⑧ il negozio non si restituisce una pressione da sé', v = 'negato', v);
  v := pg_temp.come(e, 'anon', $q$SELECT public.sito_dal_pulsante_senza_sito(gen_random_uuid(), 'x')::text$q$);
  INSERT INTO esiti VALUES ('⑧ un visitatore non restituisce pressioni', v = 'negato', v);
  v := pg_temp.come(e, 'service_role', $q$SELECT public.sito_dal_pulsante_senza_sito(gen_random_uuid(), 'x')::text$q$);
  INSERT INTO esiti VALUES ('⑧ il server chiude una corsa senza sito (un codice che non c è: falso)', v = 'false', v);

  v := pg_temp.come(f, 'service_role', format($q$SELECT (public.chiedi_sito_dal_pulsante(%L, false, gen_random_uuid(), 'Bar Clic', 'business')->>'esito')$q$, f));
  INSERT INTO esiti VALUES ('⑧ il server chiama la richiesta', v IN ('presa', 'in_corso'), v);
  v := pg_temp.come(e, 'service_role', format($q$SELECT (public.sito_dal_pulsante_prendi(%L, false, gen_random_uuid(), 'x', 'business', now() - interval '40 days')->>'esito')$q$, e));
  INSERT INTO esiti VALUES ('⑧ nemmeno il server chiama la funzione con l ora scelta da lui', v = 'negato', v);
  v := pg_temp.come(e, 'service_role', format($q$UPDATE public.siti_dal_pulsante SET sito_errore = 'dal server' WHERE seller_id = %L$q$, e));
  INSERT INTO esiti VALUES ('⑧ il server chiude le corse (aggiorna la riga)', v = 'scritto 1', v);
  v := pg_temp.come(e, 'service_role', format('DELETE FROM public.siti_dal_pulsante WHERE seller_id = %L', e));
  INSERT INTO esiti VALUES ('⑧ il server non cancella la riga di un negozio', v = 'negato', v);
  v := pg_temp.come(e, 'service_role', format($q$INSERT INTO public.siti_dal_pulsante (seller_id, nome_attivita, fascia) VALUES (%L, 'x', 'business')$q$, gen_random_uuid()));
  INSERT INTO esiti VALUES ('⑧ il server non crea righe saltando il conto', v = 'negato', v);
  v := pg_temp.come(e, 'service_role', 'DELETE FROM public.siti_dal_pulsante_archivio');
  INSERT INTO esiti VALUES ('⑧ il server non cancella l archivio', v = 'negato', v);
  v := pg_temp.come(e, 'service_role', 'TRUNCATE public.siti_dal_pulsante_archivio');
  INSERT INTO esiti VALUES ('⑧ il server non svuota l archivio', v = 'negato', v);
  v := pg_temp.come(e, 'service_role', $q$UPDATE public.siti_dal_pulsante_archivio SET sito = '{}'$q$);
  INSERT INTO esiti VALUES ('⑧ il server non riscrive l archivio', v = 'negato', v);
  v := pg_temp.come(e, 'service_role', $q$UPDATE public.richieste_sito_dal_pulsante SET stato = 'non_partita'$q$);
  INSERT INTO esiti VALUES ('⑧ il server non toglie richieste dal conto a mano', v = 'negato', v);
  v := pg_temp.come(e, 'service_role', 'DELETE FROM public.richieste_sito_dal_pulsante');
  INSERT INTO esiti VALUES ('⑧ il server non cancella il registro', v = 'negato', v);

  -- Le forme sbagliate.
  v := pg_temp.rifiutato(format($q$UPDATE public.siti_dal_pulsante SET sito_stato = 'in_corso', lavoro_sito = NULL WHERE seller_id = %L$q$, f));
  INSERT INTO esiti VALUES ('«in corso» senza il codice del lavoro è rifiutato', v = 'rifiutato', v);
  v := pg_temp.rifiutato(format($q$UPDATE public.siti_dal_pulsante SET sito_stato = 'pronto', sito = NULL WHERE seller_id = %L$q$, f));
  INSERT INTO esiti VALUES ('«pronto» senza il sito è rifiutato', v = 'rifiutato', v);
  v := pg_temp.rifiutato(format($q$UPDATE public.siti_dal_pulsante SET fascia = 'base' WHERE seller_id = %L$q$, f));
  INSERT INTO esiti VALUES ('la fascia Base qui non esiste', v = 'rifiutato', v);
  v := pg_temp.rifiutato(format($q$SELECT public.chiedi_sito_dal_pulsante(%L, false, gen_random_uuid(), 'x', 'premium')$q$, f));
  INSERT INTO esiti VALUES ('un negozio gratis non chiede il sito del Premium', v = 'rifiutato', v);
END $$;

-- ⑨ — conta solo il sito che arriva (Nicola, 10/12 alle 11:57) ---------------------------------------
DO $$
DECLARE
  g constant uuid := '5e1e0000-0000-4000-8000-000000000012';
  quando constant timestamptz := pg_temp.novembre(28);  -- un giorno senza altre richieste nelle prove qui sopra
  l uuid;
  r jsonb;
  riga record;
  v text;
  n int;
  passate int;
BEGIN
  -- Una corsa finita senza sito: la pressione del mese torna, il posto del giorno resta usato.
  r := public.sito_dal_pulsante_prendi(g, false, gen_random_uuid(), 'Negozio restituito', 'business', quando);
  SELECT lavoro_sito INTO l FROM public.siti_dal_pulsante WHERE seller_id = g;
  r := public.sito_dal_pulsante_conto_al(g, false, quando);
  INSERT INTO esiti VALUES ('⑨ premuto: conta nel mese e nel giorno', (r->>'usati')::int = 1 AND (r->>'oggi')::int = 1, r::text);
  INSERT INTO esiti VALUES ('⑨ la corsa finita senza sito si chiude', public.sito_dal_pulsante_senza_sito(l, 'Il sito nuovo non è arrivato.') = true, 'risposta: vero');
  r := public.sito_dal_pulsante_conto_al(g, false, quando);
  INSERT INTO esiti VALUES ('⑨ la pressione del mese torna al negozio', (r->>'usati')::int = 0, r::text);
  INSERT INTO esiti VALUES ('⑨ il posto del giorno resta usato (protegge l AD)', (r->>'oggi')::int = 1, r::text);
  SELECT * INTO riga FROM public.siti_dal_pulsante WHERE seller_id = g;
  INSERT INTO esiti VALUES ('⑨ la riga va in errore col motivo e tiene il codice del lavoro',
    riga.sito_stato = 'errore' AND riga.sito_errore = 'Il sito nuovo non è arrivato.' AND riga.lavoro_sito = l AND riga.nome_richiesto IS NULL,
    format('%s · %s · %s', riga.sito_stato, riga.sito_errore, riga.lavoro_sito));
  SELECT stato INTO v FROM public.richieste_sito_dal_pulsante WHERE lavoro = l;
  INSERT INTO esiti VALUES ('⑨ la richiesta resta scritta come restituita, non si cancella', v = 'restituita', v);

  -- Chiudere due volte restituisce una volta sola.
  INSERT INTO esiti VALUES ('⑨ la seconda chiusura risponde falso', public.sito_dal_pulsante_senza_sito(l, 'di nuovo') = false, 'risposta: falso');
  r := public.sito_dal_pulsante_conto_al(g, false, quando);
  SELECT count(*) INTO n FROM public.richieste_sito_dal_pulsante WHERE seller_id = g;
  INSERT INTO esiti VALUES ('⑨ la seconda chiusura non restituisce niente in più',
    (r->>'usati')::int = 0 AND (r->>'oggi')::int = 1 AND n = 1, format('%s · %s richieste', r::text, n));
  SELECT sito_errore INTO v FROM public.siti_dal_pulsante WHERE seller_id = g;
  INSERT INTO esiti VALUES ('⑨ la seconda chiusura non riscrive il motivo', v = 'Il sito nuovo non è arrivato.', v);

  -- Dieci corse senza sito nello stesso mese: tutte restituite, l undicesima passa.
  passate := 0;
  FOR d IN 6..15 LOOP
    IF pg_temp.prendi(g, false, pg_temp.novembre(d)) = 'presa' THEN passate := passate + 1; END IF;
    PERFORM pg_temp.senza_sito(g);
  END LOOP;
  v := pg_temp.prendi(g, false, pg_temp.novembre(16));
  INSERT INTO esiti VALUES ('⑨ dieci corse senza sito non consumano il mese: l undicesima passa', passate = 10 AND v = 'presa', format('%s su 10, poi %s', passate, v));

  -- Il posto del giorno resta usato: dieci negozi il 27 novembre, tutti senza sito; l undicesimo trova il tetto.
  -- (Le loro corse del 25 e del 26, in ③, sono ancora in corso: prima arrivano col sito.)
  FOR k IN 1..11 LOOP
    PERFORM pg_temp.chiudi(pg_temp.negozio_del_giorno(k));
  END LOOP;
  passate := 0;
  FOR k IN 1..10 LOOP
    IF pg_temp.prendi(pg_temp.negozio_del_giorno(k), false, pg_temp.novembre(27)) = 'presa' THEN passate := passate + 1; END IF;
    PERFORM pg_temp.senza_sito(pg_temp.negozio_del_giorno(k));
  END LOOP;
  v := pg_temp.prendi(pg_temp.negozio_del_giorno(11), false, pg_temp.novembre(27));
  INSERT INTO esiti VALUES ('⑨ dieci corse senza sito tengono i dieci posti del giorno: l undicesima trova il tetto',
    passate = 10 AND v = 'tetto_giorno', format('%s su 10, poi %s', passate, v));

  -- La guardia: una corsa chiusa senza sito per un altra strada, con la richiesta ancora contata, è rifiutata.
  PERFORM pg_temp.chiudi(g);
  PERFORM pg_temp.prendi(g, false, pg_temp.novembre(17));
  v := pg_temp.rifiutato(format($q$UPDATE public.siti_dal_pulsante SET sito_stato = 'errore', sito_errore = 'a mano' WHERE seller_id = %L$q$, g));
  INSERT INTO esiti VALUES ('⑨ chiudere in errore saltando la restituzione è rifiutato', v = 'rifiutato', v);
  v := pg_temp.rifiutato(format($q$UPDATE public.siti_dal_pulsante SET sito_stato = 'da_collegare', lavoro_sito = NULL WHERE seller_id = %L$q$, g));
  INSERT INTO esiti VALUES ('⑨ rimettere «da collegare» saltando la funzione è rifiutato', v = 'rifiutato', v);
  SELECT sito_stato INTO v FROM public.siti_dal_pulsante WHERE seller_id = g;
  INSERT INTO esiti VALUES ('⑨ dopo i rifiuti la corsa è ancora in corso', v = 'in_corso', v);
END $$;

-- ⑩ — 3 al giorno per negozio (Nicola, 10/12 alle 13:14) ------------------------------------------------
DO $$
DECLARE
  h constant uuid := '5e1e0000-0000-4000-8000-000000000013';
  i constant uuid := '5e1e0000-0000-4000-8000-000000000014';
  j constant uuid := '5e1e0000-0000-4000-8000-000000000015';
  quando constant timestamptz := pg_temp.novembre(29);  -- un giorno senza altre richieste nelle prove qui sopra
  r jsonb;
  l uuid;
  v text;
  passate int;
  prima int;
BEGIN
  -- Tre pressioni restituite, poi la quarta.
  passate := 0;
  FOR k IN 1..3 LOOP
    IF pg_temp.prendi(h, false, quando) = 'presa' THEN passate := passate + 1; END IF;
    PERFORM pg_temp.senza_sito(h);
  END LOOP;
  v := pg_temp.prendi(h, false, quando);
  INSERT INTO esiti VALUES ('⑩ tre pressioni restituite, poi la 4ª dello stesso giorno è rifiutata col tetto del negozio',
    passate = 3 AND v = 'tetto_negozio_giorno', format('%s su 3, poi %s', passate, v));
  r := public.sito_dal_pulsante_conto_al(h, false, quando);
  INSERT INTO esiti VALUES ('⑩ il conto dice 3 su 3 per il negozio, e il mese resta pieno di posto',
    (r->>'oggi_negozio')::int = 3 AND (r->>'tetto_negozio_giorno')::int = 3 AND (r->>'usati')::int = 0, r::text);
  SELECT count(*)::text INTO v FROM public.richieste_sito_dal_pulsante WHERE seller_id = h;
  INSERT INTO esiti VALUES ('⑩ la 4ª pressione non scrive nessuna richiesta', v = '3', v || ' richieste');
  v := pg_temp.prendi(i, false, quando);
  INSERT INTO esiti VALUES ('⑩ lo stesso giorno un altro negozio passa', v = 'presa', v);
  v := pg_temp.prendi(h, false, pg_temp.novembre(30));
  INSERT INTO esiti VALUES ('⑩ il giorno dopo il negozio riparte', v = 'presa', v);

  -- Una pressione rimessa subito (n8n di sicuro non l ha avuta): non conta nei 3 e libera il posto di tutti.
  -- Lo ha deciso Nicola il 10/12/2026 alle 22:10: le pressioni che non partono perché n8n è spento non contano.
  prima := (public.sito_dal_pulsante_conto_al(j, false, quando)->>'oggi')::int;
  PERFORM pg_temp.prendi(j, false, quando);
  SELECT lavoro_sito INTO l FROM public.siti_dal_pulsante WHERE seller_id = j;
  r := public.sito_dal_pulsante_conto_al(j, false, quando);
  INSERT INTO esiti VALUES ('⑩ premuto: il giorno di tutti sale di uno', (r->>'oggi')::int = prima + 1 AND (r->>'oggi_negozio')::int = 1, r::text);
  PERFORM public.sito_dal_pulsante_non_partito(l, 'n8n non risponde');
  r := public.sito_dal_pulsante_conto_al(j, false, quando);
  INSERT INTO esiti VALUES ('⑩ rimessa subito: il posto del giorno di tutti torna libero', (r->>'oggi')::int = prima, r::text);
  INSERT INTO esiti VALUES ('⑩ rimessa subito: non conta nei 3 del negozio', (r->>'oggi_negozio')::int = 0, r::text);
  passate := 0;
  FOR k IN 1..3 LOOP
    IF pg_temp.prendi(j, false, quando) = 'presa' THEN passate := passate + 1; END IF;
    PERFORM pg_temp.senza_sito(j);
  END LOOP;
  INSERT INTO esiti VALUES ('⑩ dopo una rimessa il negozio ha ancora le sue 3 pressioni', passate = 3, passate || ' su 3');

  -- La risposta della presa porta le pressioni del negozio di oggi, già contata quella appena presa.
  PERFORM pg_temp.senza_sito(i);
  r := public.sito_dal_pulsante_prendi(i, false, gen_random_uuid(), 'Un altro', 'business', pg_temp.novembre(24));
  INSERT INTO esiti VALUES ('⑩ la presa dice al server le pressioni del negozio di oggi, compresa questa',
    r->>'esito' = 'presa' AND (r->>'oggi_negozio')::int = 1 AND (r->>'tetto_negozio_giorno')::int = 3, r::text);

  -- I due tetti pieni insieme: a chi ha già provato 3 volte si dice la cosa sua, agli altri quella del giorno.
  PERFORM pg_temp.senza_sito(h);  -- la corsa del 30 qui sopra è ancora in corso
  FOR k IN 1..3 LOOP
    PERFORM pg_temp.prendi(h, false, pg_temp.novembre(23));
    PERFORM pg_temp.senza_sito(h);
  END LOOP;
  FOR k IN 1..7 LOOP
    PERFORM pg_temp.prendi(pg_temp.negozio_del_giorno(k), false, pg_temp.novembre(23));
    PERFORM pg_temp.senza_sito(pg_temp.negozio_del_giorno(k));
  END LOOP;
  r := public.sito_dal_pulsante_conto_al(h, false, pg_temp.novembre(23));
  v := pg_temp.prendi(h, false, pg_temp.novembre(23));
  INSERT INTO esiti VALUES ('⑩ giorno di tutti pieno e 3 del negozio pieni: il negozio legge il suo tetto',
    v = 'tetto_negozio_giorno' AND (r->>'oggi')::int = 10, format('%s (giorno %s su 10)', v, r->>'oggi'));
  v := pg_temp.prendi(pg_temp.negozio_del_giorno(8), false, pg_temp.novembre(23));
  INSERT INTO esiti VALUES ('⑩ lo stesso giorno, un negozio con meno di 3 pressioni legge il tetto del giorno', v = 'tetto_giorno', v);

  -- Le sequenze delle due tabelle nuove.
  INSERT INTO esiti VALUES ('⑩ il negozio non usa la sequenza del registro',
    NOT has_sequence_privilege('authenticated', 'public.richieste_sito_dal_pulsante_id_seq', 'USAGE, SELECT, UPDATE'), 'authenticated');
  INSERT INTO esiti VALUES ('⑩ un visitatore non usa la sequenza del registro',
    NOT has_sequence_privilege('anon', 'public.richieste_sito_dal_pulsante_id_seq', 'USAGE, SELECT, UPDATE'), 'anon');
  INSERT INTO esiti VALUES ('⑩ nessuno da fuori usa la sequenza dell archivio',
    NOT has_sequence_privilege('authenticated', 'public.siti_dal_pulsante_archivio_id_seq', 'USAGE, SELECT, UPDATE')
    AND NOT has_sequence_privilege('anon', 'public.siti_dal_pulsante_archivio_id_seq', 'USAGE, SELECT, UPDATE'), 'anon e authenticated');
END $$;

-- ⑪ Sesto collaudo (A-m5): una funzione che gira coi permessi del proprietario e senza search_path
-- fissato legge le tabelle che un estraneo mette prima nel percorso. Il controllo è sul catalogo, per
-- tutte le funzioni della 999zt: una nuova che lo dimentica diventa rossa da sola.
DO $$
DECLARE
  attese constant text[] := ARRAY['siti_dal_pulsante_archivia_il_vecchio', 'sito_dal_pulsante_tetti', 'sito_dal_pulsante_conto_al',
    'sito_dal_pulsante_prendi', 'chiedi_sito_dal_pulsante', 'conto_sito_dal_pulsante', 'sito_dal_pulsante_non_partito', 'sito_dal_pulsante_senza_sito'];
  definer int; aperte text;
BEGIN
  SELECT count(*), string_agg(p.proname, ', ') FILTER (WHERE NOT coalesce(p.proconfig @> ARRAY['search_path=""'], false))
    INTO definer, aperte
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.prosecdef AND (p.proname LIKE '%sito_dal_pulsante%' OR p.proname LIKE 'siti_dal_pulsante%');
  INSERT INTO esiti VALUES ('⑪ ogni funzione della 999zt coi permessi del proprietario ha il search_path vuoto',
    definer >= 7 AND aperte IS NULL, format('%s funzioni, senza search_path: %s', definer, coalesce(aperte, 'nessuna')));
  SELECT string_agg(a, ', ') INTO aperte FROM unnest(attese) a
   WHERE NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                      WHERE n.nspname = 'public' AND p.proname = a AND p.proconfig @> ARRAY['search_path=""']);
  INSERT INTO esiti VALUES ('⑪ tutte le funzioni della 999zt fissano il search_path', aperte IS NULL, coalesce(aperte, 'tutte'));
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
