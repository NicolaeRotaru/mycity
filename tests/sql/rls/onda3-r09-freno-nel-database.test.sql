-- =============================================================================
-- Onda 3 (R09-003) — Il freno di sei ore sui prodotti importati in errore sta nel database
-- =============================================================================
--   tests/sql/harness/apply.sh mycity_test && psql -d mycity_test -f <questo file>
--   ① products.external_sync_error_at esiste ed e' un timestamptz;
--   ② il negozio non la cambia (qui: non la svuota) sul proprio prodotto (riservata al server, come le altre
--     colonne della sincronizzazione: svuotandola farebbe ripagare la chiamata AI);
--   ③ un prodotto nuovo del negozio parte con la colonna vuota, anche se la manda piena;
--   ④ la chiave di servizio prende il permesso con la scrittura condizionata del codice
--     (lib/products/externalSync.ts): la prima volta 1 riga, la seconda 0;
--   ⑤ due prese in fila nella stessa ora: la seconda trova la riga gia' presa (0 righe);
--   ⑥ il permesso restituito (data svuotata solo se e' ancora quella scritta) torna disponibile;
--   ⑦ un errore scritto dopo il permesso non si svuota restituendo il permesso;
--   ⑧ passate sei ore il permesso torna.
-- Senza la migrazione onda3_R09_1 il file si ferma al ① (la colonna non c'e').
-- =============================================================================

BEGIN;
SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated, service_role;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('e9090000-0000-0000-0000-000000000001', 'negozio-r09-freno@test.it', '{"role":"seller"}');
UPDATE public.profiles SET is_approved = true, approval_status = 'approved', store_name = 'Negozio R09'
 WHERE id = 'e9090000-0000-0000-0000-000000000001';
RESET mycity.allow_profile_write;

INSERT INTO public.products (id, name, price, seller_id, status, stock,
                             external_source_url, external_marketplace, external_sync_status, external_sync_error_at) VALUES
  ('e9090000-0000-0000-0000-0000000000a1', 'Lampada R09', 40, 'e9090000-0000-0000-0000-000000000001', 'available', 5,
   'https://www.amazon.it/dp/1', 'amazon', 'error', '2026-11-28 03:00:00+00');

INSERT INTO esiti SELECT '1 la colonna del freno esiste ed e'' un timestamptz', data_type = 'timestamp with time zone', data_type
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'external_sync_error_at';

-- La presa del permesso, come la scrive il codice: una UPDATE condizionata, righe scritte.
CREATE FUNCTION pg_temp.prendi(prodotto uuid, adesso timestamptz) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  UPDATE public.products SET external_sync_error_at = adesso
   WHERE id = prodotto
     AND (external_sync_error_at IS NULL OR external_sync_error_at < adesso - interval '6 hours');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
CREATE FUNCTION pg_temp.restituisci(prodotto uuid, scritta timestamptz) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  UPDATE public.products SET external_sync_error_at = NULL
   WHERE id = prodotto AND external_sync_error_at = scritta;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
CREATE FUNCTION pg_temp.cambia(prodotto uuid, valore timestamptz) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  UPDATE public.products SET external_sync_error_at = valore WHERE id = prodotto;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
EXCEPTION WHEN insufficient_privilege THEN RETURN -1;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.prendi(uuid, timestamptz), pg_temp.restituisci(uuid, timestamptz),
  pg_temp.cambia(uuid, timestamptz) TO authenticated, service_role;

-- Il negozio.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"e9090000-0000-0000-0000-000000000001","role":"authenticated"}';
INSERT INTO esiti SELECT '2 il negozio non cambia la colonna del freno', n = -1, 'righe: ' || n
  FROM pg_temp.cambia('e9090000-0000-0000-0000-0000000000a1', NULL) AS n;
INSERT INTO public.products (id, name, price, seller_id, status, stock, external_sync_error_at) VALUES
  ('e9090000-0000-0000-0000-0000000000a2', 'Nuovo R09', 10, 'e9090000-0000-0000-0000-000000000001', 'available', 1,
   '2099-01-01 00:00:00+00');
RESET ROLE;
INSERT INTO esiti SELECT '3 un prodotto nuovo del negozio parte con il freno vuoto', external_sync_error_at IS NULL,
  coalesce(external_sync_error_at::text, 'vuota')
  FROM public.products WHERE id = 'e9090000-0000-0000-0000-0000000000a2';

-- Il server.
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims = '{"role":"service_role"}';
INSERT INTO esiti SELECT '4 la prima presa del permesso scrive la riga', n = 1, 'righe: ' || n
  FROM pg_temp.prendi('e9090000-0000-0000-0000-0000000000a1', '2026-11-28 10:00:00+00') AS n;
INSERT INTO esiti SELECT '5 una seconda presa nella stessa ora non trova la riga', n = 0, 'righe: ' || n
  FROM pg_temp.prendi('e9090000-0000-0000-0000-0000000000a1', '2026-11-28 10:00:01+00') AS n;
INSERT INTO esiti SELECT '6 il permesso restituito torna disponibile', r = 1 AND p = 1, 'restituite: ' || r || ' · prese dopo: ' || p
  FROM pg_temp.restituisci('e9090000-0000-0000-0000-0000000000a1', '2026-11-28 10:00:00+00') AS r,
       LATERAL pg_temp.prendi('e9090000-0000-0000-0000-0000000000a1', '2026-11-28 10:05:00+00') AS p;
-- Dopo il permesso delle 10:05 il tentativo fallisce e il codice scrive l'ora dell'errore.
UPDATE public.products SET external_sync_error_at = '2026-11-28 10:06:00+00' WHERE id = 'e9090000-0000-0000-0000-0000000000a1';
INSERT INTO esiti SELECT '7 restituire il permesso non svuota un errore scritto dopo', n = 0 AND d = '2026-11-28 10:06:00+00'::timestamptz,
  'righe: ' || n || ' · data: ' || d
  FROM pg_temp.restituisci('e9090000-0000-0000-0000-0000000000a1', '2026-11-28 10:05:00+00') AS n,
       LATERAL (SELECT external_sync_error_at AS d FROM public.products WHERE id = 'e9090000-0000-0000-0000-0000000000a1') AS x;
INSERT INTO esiti SELECT '8 passate sei ore dall''errore il permesso torna', a = 0 AND b = 1, 'alle 16:05: ' || a || ' · alle 16:07: ' || b
  FROM pg_temp.prendi('e9090000-0000-0000-0000-0000000000a1', '2026-11-28 16:05:00+00') AS a,
       LATERAL pg_temp.prendi('e9090000-0000-0000-0000-0000000000a1', '2026-11-28 16:07:00+00') AS b;
RESET ROLE;

DO $$
DECLARE r record; rossi int;
BEGIN
  FOR r IN SELECT * FROM esiti ORDER BY nome LOOP
    RAISE INFO '%  %  — %', CASE WHEN r.ok THEN 'ok  ' ELSE 'ROTTO' END, r.nome, r.dettaglio;
  END LOOP;
  SELECT count(*) INTO rossi FROM esiti WHERE ok IS NOT TRUE;
  IF rossi > 0 OR (SELECT count(*) FROM esiti) <> 8 THEN
    RAISE EXCEPTION '% controlli su % sono rossi (onda3 R09-003)', rossi, (SELECT count(*) FROM esiti);
  END IF;
  RAISE INFO 'onda3 R09-003: % controlli verdi', (SELECT count(*) FROM esiti);
END $$;
ROLLBACK;
