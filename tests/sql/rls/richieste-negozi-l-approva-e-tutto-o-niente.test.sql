-- =============================================================================
-- 999zs — L'«Approva» delle richieste dei negozi è tutto o niente (Nicola, 9/12/2026 22:23)
-- =============================================================================
--   tests/sql/harness/apply.sh mycity_test && tests/sql/harness/run.sh mycity_test
--
-- La funzione public.applica_richiesta_negozio scrive il lavoro approvato in una transazione sola.
-- Si prova sul database vero, coi grilletti veri (non quelli finti delle prove unitarie):
-- ① il lavoro valido entra intero: tre prodotti (anche nome, descrizione, categoria, stato e disponibilità), la
--    descrizione del negozio e l'esito
-- ② il prodotto tolto dallo staff (grilletto 999k) rifiuta: niente a metà, nemmeno l'esito,
--    e l'errore esce col suo codice, le sue parole e il prodotto nel DETAIL
-- ③ il prezzo sopra il prezzo pieno barrato (controllo 071) rifiuta: niente a metà
-- ④ la guardia copre anche le parole chiave: cambiate dopo la lettura → RN_CAMBIATO, niente scritto
-- ⑤ i numeri si confrontano per valore (4 = 4.00) e una lista vuota vale come nessun valore
-- ⑥ una colonna che l'AD non può toccare → RN_COLONNA, niente scritto
-- ⑦ una colonna cambiata senza il suo valore atteso → RN_SENZA_PRIMA
-- ⑧ il prodotto di un altro negozio → RN_SPARITO, niente scritto
-- ⑨ una richiesta non presa, o già applicata (secondo clic) → RN_NON_PRESA
-- ⑩ la descrizione del negozio cambiata dopo la lettura → RN_CAMBIATO, niente scritto
-- ⑪ né un anonimo né un utente con account possono chiamarla
-- ⑫ cambiare solo il nome non fa scattare i grilletti di altre colonne: un vecchio prodotto non
--    alimentare con «escluso dal recesso» lo tiene (il grilletto 999zb è UPDATE OF non_recedibile,
--    category_id, e scatta solo se la funzione scrive category_id)
-- Senza la funzione ①-⑩ e ⑫ sono rossi. Tutto con ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated, service_role;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('e0a50000-0000-0000-0000-00000000000b', 'forno-zs@test.it', '{"role":"seller"}'),
  ('e0a50000-0000-0000-0000-00000000000c', 'altro-zs@test.it', '{"role":"seller"}');
UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', role = 'seller', store_name = 'Forno zs',
       store_description = 'Un forno di quartiere dal 1980.'
 WHERE id = 'e0a50000-0000-0000-0000-00000000000b';
UPDATE public.profiles SET role = 'seller', store_name = 'Altro zs' WHERE id = 'e0a50000-0000-0000-0000-00000000000c';

INSERT INTO public.products (id, seller_id, name, description, price, compare_at_price, stock, status, has_variants, images, tags, tolto_dallo_staff_at)
VALUES
  ('e0a50000-0000-0000-0000-0000000000f1', 'e0a50000-0000-0000-0000-00000000000b',
   'Focaccia', 'Focaccia all''olio', 3.50, NULL, 10, 'available', false, '[]'::jsonb, '{}', NULL),
  ('e0a50000-0000-0000-0000-0000000000f2', 'e0a50000-0000-0000-0000-00000000000b',
   'Borsa segnalata', 'tolta dallo staff', 20, NULL, 3, 'draft', false, '[]'::jsonb, '{}', now() - interval '1 day'),
  ('e0a50000-0000-0000-0000-0000000000f3', 'e0a50000-0000-0000-0000-00000000000b',
   'Pane di semola', 'Pane', 2.80, 4.00, 5, 'available', false, '[]'::jsonb, '{}', NULL),
  ('e0a50000-0000-0000-0000-0000000000f4', 'e0a50000-0000-0000-0000-00000000000c',
   'Torta', 'Torta di un altro negozio', 9, NULL, 2, 'available', false, '[]'::jsonb, '{}', NULL),
  ('e0a50000-0000-0000-0000-0000000000f6', 'e0a50000-0000-0000-0000-00000000000b',
   'Sciarpa', 'Sciarpa di lana', 15, NULL, 4, 'available', false, '[]'::jsonb, '{}', NULL);

-- Le richieste, già prese da un «Approva» (stato 'approvata', esito vuoto), una per prova.
INSERT INTO public.richieste_negozi (id, seller_id, testo, stato)
SELECT ('e0a50000-0000-0000-0000-0000000000a' || n)::uuid, 'e0a50000-0000-0000-0000-00000000000b', 'Richiesta di prova ' || n, 'approvata'
  FROM generate_series(1, 9) n;
UPDATE public.richieste_negozi SET stato = 'in_attesa' WHERE id = 'e0a50000-0000-0000-0000-0000000000a9';
INSERT INTO public.richieste_negozi (id, seller_id, testo, stato)
VALUES ('e0a50000-0000-0000-0000-0000000000b1', 'e0a50000-0000-0000-0000-00000000000b', 'Solo il nome del libro', 'approvata');

-- ⑫ Un dato di prima della regola 999zb: un libro con «escluso dal recesso». Si scrive col
-- grilletto spento, come è nato in produzione prima che la regola esistesse.
ALTER TABLE public.products DISABLE TRIGGER il_recesso_si_toglie_solo_agli_alimenti;
INSERT INTO public.products (id, seller_id, name, description, price, stock, status, has_variants, images, tags, category_id, non_recedibile)
VALUES ('e0a50000-0000-0000-0000-0000000000f5', 'e0a50000-0000-0000-0000-00000000000b', 'Libro vecchio', 'dato di prima della regola',
        5, 1, 'available', false, '[]'::jsonb, '{}', (SELECT id FROM public.categories WHERE slug = 'libri-romanzi'), true);
ALTER TABLE public.products ENABLE TRIGGER il_recesso_si_toglie_solo_agli_alimenti;

RESET mycity.allow_profile_write;

SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims = '{"role":"service_role"}';

DO $$
DECLARE
  F1 constant uuid := 'e0a50000-0000-0000-0000-0000000000f1';
  F2 constant uuid := 'e0a50000-0000-0000-0000-0000000000f2';
  F3 constant uuid := 'e0a50000-0000-0000-0000-0000000000f3';
  F4 constant uuid := 'e0a50000-0000-0000-0000-0000000000f4';
  F5 constant uuid := 'e0a50000-0000-0000-0000-0000000000f5';
  F6 constant uuid := 'e0a50000-0000-0000-0000-0000000000f6';
  ACCESSORI uuid := (SELECT id FROM public.categories WHERE slug = 'abbigliamento-accessori');
  sciarpa record;
  NEG constant uuid := 'e0a50000-0000-0000-0000-00000000000b';
  ESITO_PROVA constant jsonb := '{"cambiati":["prova"],"non_entrati":[]}';
  ris jsonb;
  st text; msg text; det text; sug text;
  prezzo numeric; parole text[]; descr text; esito_scritto jsonb;
BEGIN
  -- ① il lavoro valido entra intero
  BEGIN
    ris := public.applica_richiesta_negozio(
      'e0a50000-0000-0000-0000-0000000000a1',
      jsonb_build_array(
        jsonb_build_object('id', F1, 'cambi', '{"price":4}'::jsonb, 'attesi', '{"price":3.5}'::jsonb),
        jsonb_build_object('id', F3, 'cambi', '{"tags":["pane","semola"]}'::jsonb, 'attesi', '{"tags":[]}'::jsonb),
        jsonb_build_object('id', F6,
          'cambi', jsonb_build_object('name', 'Sciarpa a righe', 'description', 'Sciarpa di lana merino a righe', 'category_id', ACCESSORI, 'status', 'draft', 'stock', 5),
          'attesi', '{"name":"Sciarpa","description":"Sciarpa di lana","category_id":null,"status":"available","stock":4}'::jsonb)),
      '{"cambi":{"store_description":"Forno di quartiere: pane e focacce ogni mattina."},"attesi":{"store_description":"Un forno di quartiere dal 1980."}}'::jsonb,
      ESITO_PROVA);
    SELECT price INTO prezzo FROM public.products WHERE id = F1;
    SELECT tags INTO parole FROM public.products WHERE id = F3;
    SELECT store_description INTO descr FROM public.profiles WHERE id = NEG;
    SELECT esito INTO esito_scritto FROM public.richieste_negozi WHERE id = 'e0a50000-0000-0000-0000-0000000000a1';
    SELECT name, description, category_id, status, stock INTO sciarpa FROM public.products WHERE id = F6;
    INSERT INTO esiti VALUES ('① il lavoro valido entra intero',
      prezzo = 4 AND parole = ARRAY['pane','semola'] AND descr LIKE 'Forno di quartiere:%' AND esito_scritto = ESITO_PROVA
        AND sciarpa.name = 'Sciarpa a righe' AND sciarpa.description = 'Sciarpa di lana merino a righe'
        AND ACCESSORI IS NOT NULL AND sciarpa.category_id = ACCESSORI AND sciarpa.status = 'draft' AND sciarpa.stock = 5
        AND ris = '{"prodotti":3,"negozio":true}'::jsonb,
      format('prezzo %s, parole %s, sciarpa %s, esito %s, risposta %s', prezzo, parole, sciarpa, esito_scritto IS NOT NULL, ris));
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO esiti VALUES ('① il lavoro valido entra intero', false, SQLSTATE || ' ' || SQLERRM);
  END;

  -- ② il prodotto tolto dallo staff rifiuta: la focaccia non cambia, l'esito resta vuoto
  BEGIN
    PERFORM public.applica_richiesta_negozio(
      'e0a50000-0000-0000-0000-0000000000a2',
      jsonb_build_array(
        jsonb_build_object('id', F1, 'cambi', '{"price":5}'::jsonb, 'attesi', '{"price":4}'::jsonb),
        jsonb_build_object('id', F2, 'cambi', '{"status":"available"}'::jsonb, 'attesi', '{"status":"draft"}'::jsonb)),
      NULL, ESITO_PROVA);
    INSERT INTO esiti VALUES ('② tolto dallo staff: niente a metà', false, 'la funzione non ha rifiutato');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL;
    SELECT price INTO prezzo FROM public.products WHERE id = F1;
    SELECT esito INTO esito_scritto FROM public.richieste_negozi WHERE id = 'e0a50000-0000-0000-0000-0000000000a2';
    INSERT INTO esiti VALUES ('② tolto dallo staff: niente a metà',
      st = '23514' AND det = 'prodotto:' || F2 AND msg NOT LIKE 'RN_%' AND prezzo = 4 AND esito_scritto IS NULL,
      format('%s «%s» %s; focaccia %s; esito %s', st, msg, det, prezzo, esito_scritto));
  END;

  -- ③ il prezzo sopra il prezzo pieno barrato: niente a metà
  BEGIN
    PERFORM public.applica_richiesta_negozio(
      'e0a50000-0000-0000-0000-0000000000a3',
      jsonb_build_array(
        jsonb_build_object('id', F1, 'cambi', '{"name":"Focaccia genovese"}'::jsonb, 'attesi', '{"name":"Focaccia"}'::jsonb),
        jsonb_build_object('id', F3, 'cambi', '{"price":6}'::jsonb, 'attesi', '{"price":2.8}'::jsonb)),
      NULL, ESITO_PROVA);
    INSERT INTO esiti VALUES ('③ prezzo sopra il barrato: niente a metà', false, 'la funzione non ha rifiutato');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, det = PG_EXCEPTION_DETAIL;
    INSERT INTO esiti VALUES ('③ prezzo sopra il barrato: niente a metà',
      st = '23514' AND det = 'prodotto:' || F3 AND (SELECT name FROM public.products WHERE id = F1) = 'Focaccia',
      format('%s %s; nome %s', st, det, (SELECT name FROM public.products WHERE id = F1)));
  END;

  -- ④ la guardia copre le parole chiave
  BEGIN
    PERFORM public.applica_richiesta_negozio(
      'e0a50000-0000-0000-0000-0000000000a4',
      jsonb_build_array(
        jsonb_build_object('id', F1, 'cambi', '{"price":4.2}'::jsonb, 'attesi', '{"price":4}'::jsonb),
        jsonb_build_object('id', F3, 'cambi', '{"tags":["pane"]}'::jsonb, 'attesi', '{"tags":["vecchia"]}'::jsonb)),
      NULL, ESITO_PROVA);
    INSERT INTO esiti VALUES ('④ la guardia copre le parole chiave', false, 'la funzione non ha rifiutato');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, sug = PG_EXCEPTION_HINT;
    SELECT price INTO prezzo FROM public.products WHERE id = F1;
    INSERT INTO esiti VALUES ('④ la guardia copre le parole chiave',
      msg = 'RN_CAMBIATO' AND det = 'prodotto:' || F3 AND sug = 'tags' AND prezzo = 4,
      format('%s %s %s; focaccia %s', msg, det, sug, prezzo));
  END;

  -- ⑤ numeri per valore, lista vuota come nessun valore (il pane ha le parole del ①)
  BEGIN
    UPDATE public.products SET tags = '{}' WHERE id = F3;
    ris := public.applica_richiesta_negozio(
      'e0a50000-0000-0000-0000-0000000000a5',
      jsonb_build_array(
        jsonb_build_object('id', F1, 'cambi', '{"stock":null}'::jsonb, 'attesi', '{"stock":10.0}'::jsonb),
        jsonb_build_object('id', F3, 'cambi', '{"unit":"kg"}'::jsonb, 'attesi', '{"unit":null}'::jsonb),
        jsonb_build_object('id', F3::text, 'cambi', '{}'::jsonb, 'attesi', '{"tags":null}'::jsonb)),
      NULL, ESITO_PROVA);
    INSERT INTO esiti VALUES ('⑤ numeri per valore, lista vuota come nessun valore',
      (SELECT stock FROM public.products WHERE id = F1) IS NULL AND (SELECT unit FROM public.products WHERE id = F3) = 'kg',
      format('risposta %s', ris));
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, sug = PG_EXCEPTION_HINT;
    INSERT INTO esiti VALUES ('⑤ numeri per valore, lista vuota come nessun valore', false, format('%s %s %s', msg, det, sug));
  END;

  -- ⑥ una colonna che l'AD non può toccare
  BEGIN
    PERFORM public.applica_richiesta_negozio(
      'e0a50000-0000-0000-0000-0000000000a6',
      jsonb_build_array(jsonb_build_object('id', F1, 'cambi', '{"compare_at_price":9}'::jsonb, 'attesi', '{"compare_at_price":null}'::jsonb)),
      NULL, ESITO_PROVA);
    INSERT INTO esiti VALUES ('⑥ colonna non ammessa', false, 'la funzione non ha rifiutato');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT, sug = PG_EXCEPTION_HINT;
    INSERT INTO esiti VALUES ('⑥ colonna non ammessa',
      msg = 'RN_COLONNA' AND sug = 'compare_at_price' AND (SELECT compare_at_price FROM public.products WHERE id = F1) IS NULL,
      format('%s %s', msg, sug));
  END;

  -- ⑦ una colonna cambiata senza il suo valore atteso
  BEGIN
    PERFORM public.applica_richiesta_negozio(
      'e0a50000-0000-0000-0000-0000000000a6',
      jsonb_build_array(jsonb_build_object('id', F1, 'cambi', '{"price":7}'::jsonb, 'attesi', '{}'::jsonb)),
      NULL, ESITO_PROVA);
    INSERT INTO esiti VALUES ('⑦ colonna senza valore atteso', false, 'la funzione non ha rifiutato');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT, sug = PG_EXCEPTION_HINT;
    INSERT INTO esiti VALUES ('⑦ colonna senza valore atteso',
      msg = 'RN_SENZA_PRIMA' AND sug = 'price' AND (SELECT price FROM public.products WHERE id = F1) = 4,
      format('%s %s', msg, sug));
  END;

  -- ⑧ il prodotto di un altro negozio
  BEGIN
    PERFORM public.applica_richiesta_negozio(
      'e0a50000-0000-0000-0000-0000000000a7',
      jsonb_build_array(
        jsonb_build_object('id', F1, 'cambi', '{"price":4.4}'::jsonb, 'attesi', '{"price":4}'::jsonb),
        jsonb_build_object('id', F4, 'cambi', '{"price":1}'::jsonb, 'attesi', '{"price":9}'::jsonb)),
      NULL, ESITO_PROVA);
    INSERT INTO esiti VALUES ('⑧ prodotto di un altro negozio', false, 'la funzione non ha rifiutato');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL;
    INSERT INTO esiti VALUES ('⑧ prodotto di un altro negozio',
      msg = 'RN_SPARITO' AND det = 'prodotto:' || F4 AND (SELECT price FROM public.products WHERE id = F4) = 9
        AND (SELECT price FROM public.products WHERE id = F1) = 4,
      format('%s %s', msg, det));
  END;

  -- ⑨ richiesta non presa (in attesa) e richiesta già applicata (il secondo clic)
  BEGIN
    PERFORM public.applica_richiesta_negozio('e0a50000-0000-0000-0000-0000000000a9', '[]'::jsonb, NULL, ESITO_PROVA);
    INSERT INTO esiti VALUES ('⑨ richiesta non presa', false, 'la funzione non ha rifiutato');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    INSERT INTO esiti VALUES ('⑨ richiesta non presa', msg = 'RN_NON_PRESA', msg);
  END;
  BEGIN
    PERFORM public.applica_richiesta_negozio(
      'e0a50000-0000-0000-0000-0000000000a1',
      jsonb_build_array(jsonb_build_object('id', F1, 'cambi', '{"price":4.5}'::jsonb, 'attesi', '{"price":4}'::jsonb)),
      NULL, ESITO_PROVA);
    INSERT INTO esiti VALUES ('⑨ il secondo clic non riapplica', false, 'la funzione non ha rifiutato');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    INSERT INTO esiti VALUES ('⑨ il secondo clic non riapplica',
      msg = 'RN_NON_PRESA' AND (SELECT price FROM public.products WHERE id = F1) = 4, msg);
  END;

  -- ⑩ la descrizione del negozio cambiata dopo la lettura
  BEGIN
    PERFORM public.applica_richiesta_negozio(
      'e0a50000-0000-0000-0000-0000000000a8',
      jsonb_build_array(jsonb_build_object('id', F1, 'cambi', '{"price":4.6}'::jsonb, 'attesi', '{"price":4}'::jsonb)),
      '{"cambi":{"store_description":"Nuova"},"attesi":{"store_description":"Un forno di quartiere dal 1980."}}'::jsonb,
      ESITO_PROVA);
    INSERT INTO esiti VALUES ('⑩ descrizione cambiata dopo la lettura', false, 'la funzione non ha rifiutato');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL;
    INSERT INTO esiti VALUES ('⑩ descrizione cambiata dopo la lettura',
      msg = 'RN_CAMBIATO' AND det = 'negozio' AND (SELECT price FROM public.products WHERE id = F1) = 4
        AND (SELECT store_description FROM public.profiles WHERE id = NEG) LIKE 'Forno di quartiere:%',
      format('%s %s', msg, det));
  END;

  -- ⑫ solo il nome: il libro vecchio tiene «escluso dal recesso»
  BEGIN
    PERFORM public.applica_richiesta_negozio(
      'e0a50000-0000-0000-0000-0000000000b1',
      jsonb_build_array(jsonb_build_object('id', F5, 'cambi', '{"name":"Libro vecchio (nome nuovo)"}'::jsonb, 'attesi', '{"name":"Libro vecchio"}'::jsonb)),
      NULL, ESITO_PROVA);
    INSERT INTO esiti VALUES ('⑫ solo il nome: gli altri grilletti non scattano',
      (SELECT name FROM public.products WHERE id = F5) = 'Libro vecchio (nome nuovo)'
        AND (SELECT non_recedibile FROM public.products WHERE id = F5),
      format('nome %s, escluso dal recesso %s',
             (SELECT name FROM public.products WHERE id = F5), (SELECT non_recedibile FROM public.products WHERE id = F5)));
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO esiti VALUES ('⑫ solo il nome: gli altri grilletti non scattano', false, SQLSTATE || ' ' || SQLERRM);
  END;
END $$;

RESET ROLE;

-- ⑪ né un anonimo né un utente con account
INSERT INTO esiti
SELECT '⑪ solo il server la chiama',
       NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
         AND has_function_privilege('service_role', p.oid, 'EXECUTE'),
       format('anon %s, authenticated %s, service_role %s',
              has_function_privilege('anon', p.oid, 'EXECUTE'), has_function_privilege('authenticated', p.oid, 'EXECUTE'),
              has_function_privilege('service_role', p.oid, 'EXECUTE'))
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname = 'applica_richiesta_negozio';

DO $$
DECLARE r record; rossi int;
BEGIN
  FOR r IN SELECT * FROM esiti ORDER BY nome LOOP
    RAISE INFO '%  %  — %', CASE WHEN r.ok THEN 'ok  ' ELSE 'ROTTO' END, r.nome, r.dettaglio;
  END LOOP;
  SELECT count(*) INTO rossi FROM esiti WHERE ok IS NOT TRUE;
  IF rossi > 0 OR (SELECT count(*) FROM esiti) <> 13 THEN
    RAISE EXCEPTION '% controlli su % sono rossi', rossi, (SELECT count(*) FROM esiti);
  END IF;
  RAISE INFO 'tutti verdi: % controlli', (SELECT count(*) FROM esiti);
END $$;

ROLLBACK;
