-- =============================================================================
-- Onda 3 (R09-009) — La risposta del negozio svuotata e riscritta non riavvisa il cliente
-- =============================================================================
--   tests/sql/harness/apply.sh mycity_test && psql -d mycity_test -f <questo file>
--   ① la prima risposta del negozio avvisa chi ha chiesto: una voce;
--   ② il negozio svuota e riscrive la risposta tre volte (dall'API, col suo gettone): sempre una voce;
--   ③ un'altra domanda dello stesso cliente avvisa anche lei, una volta: due voci in tutto;
--   ④ il negozio che risponde alla domanda che ha fatto lui sul suo prodotto non si avvisa;
--   ⑤ con la chiave di servizio (il server), svuotata e riscritta: una voce sola;
--   ⑥ la voce ha l'id fisso della domanda.
--   (Chi risponde a una domanda sua, guardando auth.uid(), resta provato da riparazione-s01-05.)
-- Senza la parte ② della migrazione onda3_R09_1 ② e ⑤ sono ROSSI (4 voci invece di 1);
-- con la funzione della 930 di R14 (senza il controllo sul negozio) ④.
-- =============================================================================

BEGIN;
SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('e9091000-0000-0000-0000-00000000000a', 'negozio-r09-qa@test.it', '{"role":"seller"}'),
  ('e9091000-0000-0000-0000-00000000000b', 'cliente1-r09-qa@test.it', '{"role":"buyer"}'),
  ('e9091000-0000-0000-0000-00000000000c', 'cliente2-r09-qa@test.it', '{"role":"buyer"}');
UPDATE public.profiles SET is_approved = true, approval_status = 'approved', store_name = 'Forno R09'
 WHERE id = 'e9091000-0000-0000-0000-00000000000a';

INSERT INTO public.products (id, seller_id, name, price, stock, status)
VALUES ('e9091000-1111-0000-0000-000000000001', 'e9091000-0000-0000-0000-00000000000a', 'Focaccia', 4.00, 10, 'available');

INSERT INTO public.product_questions (id, product_id, author_id, question) VALUES
  ('e9091000-2222-0000-0000-000000000001', 'e9091000-1111-0000-0000-000000000001', 'e9091000-0000-0000-0000-00000000000b', 'È senza glutine?'),
  ('e9091000-2222-0000-0000-000000000002', 'e9091000-1111-0000-0000-000000000001', 'e9091000-0000-0000-0000-00000000000b', 'Si può congelare?'),
  ('e9091000-2222-0000-0000-000000000003', 'e9091000-1111-0000-0000-000000000001', 'e9091000-0000-0000-0000-00000000000a', 'Domanda del forno'),
  ('e9091000-2222-0000-0000-000000000004', 'e9091000-1111-0000-0000-000000000001', 'e9091000-0000-0000-0000-00000000000c', 'Quanto pesa?');
RESET mycity.allow_profile_write;

-- Chi scrive la risposta (col gettone di `chi`), oppure la toglie (testo NULL).
CREATE FUNCTION pg_temp.scrivi(p_chi uuid, p_domanda uuid, p_testo text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_chi, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.product_questions SET answer = p_testo WHERE id = p_domanda;
  GET DIAGNOSTICS n = ROW_COUNT;
  RESET ROLE;
  RETURN CASE WHEN n = 1 THEN 'ok' ELSE 'righe ' || n END;
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  RETURN SQLSTATE || ' ' || SQLERRM;
END $$;

-- Il server, con la chiave di servizio.
CREATE FUNCTION pg_temp.scrivi_dal_server(p_domanda uuid, p_testo text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  SET LOCAL ROLE service_role;
  UPDATE public.product_questions SET answer = p_testo WHERE id = p_domanda;
  RESET ROLE;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  RETURN SQLSTATE || ' ' || SQLERRM;
END $$;

CREATE FUNCTION pg_temp.voci(p_chi uuid) RETURNS int
LANGUAGE sql AS $$
  SELECT count(*)::int FROM public.notifications WHERE user_id = p_chi AND title = 'Il negozio ha risposto alla tua domanda';
$$;

-- ① e ②: il negozio risponde, poi svuota e riscrive tre volte.
CREATE FUNCTION pg_temp.giri_del_negozio() RETURNS text
LANGUAGE plpgsql AS $$
DECLARE esiti text[] := '{}';
BEGIN
  FOR i IN 1 .. 3 LOOP
    esiti := esiti || pg_temp.scrivi('e9091000-0000-0000-0000-00000000000a', 'e9091000-2222-0000-0000-000000000001', NULL);
    esiti := esiti || pg_temp.scrivi('e9091000-0000-0000-0000-00000000000a', 'e9091000-2222-0000-0000-000000000001', 'No, contiene farina di grano (giro ' || i || ').');
  END LOOP;
  RETURN array_to_string(esiti, ',');
END $$;

INSERT INTO esiti SELECT '1 la prima risposta avvisa chi ha chiesto',
  e = 'ok' AND pg_temp.voci('e9091000-0000-0000-0000-00000000000b') = 1,
  e || ' · voci: ' || pg_temp.voci('e9091000-0000-0000-0000-00000000000b')
  FROM pg_temp.scrivi('e9091000-0000-0000-0000-00000000000a', 'e9091000-2222-0000-0000-000000000001', 'No, contiene farina di grano.') AS e;
INSERT INTO esiti SELECT '2 svuotata e riscritta tre volte dal negozio: sempre una voce',
  e = 'ok,ok,ok,ok,ok,ok' AND pg_temp.voci('e9091000-0000-0000-0000-00000000000b') = 1,
  e || ' · voci: ' || pg_temp.voci('e9091000-0000-0000-0000-00000000000b')
  FROM pg_temp.giri_del_negozio() AS e;

INSERT INTO esiti SELECT '3 un''altra domanda dello stesso cliente avvisa anche lei',
  e = 'ok' AND pg_temp.voci('e9091000-0000-0000-0000-00000000000b') = 2,
  e || ' · voci: ' || pg_temp.voci('e9091000-0000-0000-0000-00000000000b')
  FROM pg_temp.scrivi('e9091000-0000-0000-0000-00000000000a', 'e9091000-2222-0000-0000-000000000002', 'Sì, fino a un mese.') AS e;

INSERT INTO esiti SELECT '4 il negozio che risponde alla domanda sua non si avvisa',
  e = 'ok' AND pg_temp.voci('e9091000-0000-0000-0000-00000000000a') = 0,
  e || ' · voci: ' || pg_temp.voci('e9091000-0000-0000-0000-00000000000a')
  FROM pg_temp.scrivi('e9091000-0000-0000-0000-00000000000a', 'e9091000-2222-0000-0000-000000000003', 'Risposta del forno.') AS e;

CREATE FUNCTION pg_temp.giri_del_server() RETURNS text
LANGUAGE plpgsql AS $$
DECLARE esiti text[] := '{}';
BEGIN
  esiti := esiti || pg_temp.scrivi_dal_server('e9091000-2222-0000-0000-000000000004', 'Mezzo chilo.');
  FOR i IN 1 .. 3 LOOP
    esiti := esiti || pg_temp.scrivi_dal_server('e9091000-2222-0000-0000-000000000004', '');
    esiti := esiti || pg_temp.scrivi_dal_server('e9091000-2222-0000-0000-000000000004', 'Mezzo chilo, giro ' || i || '.');
  END LOOP;
  RETURN array_to_string(esiti, ',');
END $$;
INSERT INTO esiti SELECT '5 dal server, svuotata e riscritta: una voce sola',
  e = 'ok,ok,ok,ok,ok,ok,ok' AND pg_temp.voci('e9091000-0000-0000-0000-00000000000c') = 1,
  e || ' · voci: ' || pg_temp.voci('e9091000-0000-0000-0000-00000000000c')
  FROM pg_temp.giri_del_server() AS e;

INSERT INTO esiti SELECT '6 la voce ha l''id fisso della domanda',
  count(*) = 1, 'voci con l''id fisso: ' || count(*)
  FROM public.notifications
 WHERE id = md5('mycity:risposta-alla-domanda:e9091000-2222-0000-0000-000000000001')::uuid
   AND user_id = 'e9091000-0000-0000-0000-00000000000b';

DO $$
DECLARE r record; rossi int;
BEGIN
  FOR r IN SELECT * FROM esiti ORDER BY nome LOOP
    RAISE INFO '%  %  — %', CASE WHEN r.ok THEN 'ok  ' ELSE 'ROTTO' END, r.nome, r.dettaglio;
  END LOOP;
  SELECT count(*) INTO rossi FROM esiti WHERE ok IS NOT TRUE;
  IF rossi > 0 OR (SELECT count(*) FROM esiti) <> 6 THEN
    RAISE EXCEPTION '% controlli su % sono rossi (onda3 R09-009)', rossi, (SELECT count(*) FROM esiti);
  END IF;
  RAISE INFO 'onda3 R09-009: % controlli verdi', (SELECT count(*) FROM esiti);
END $$;
ROLLBACK;
