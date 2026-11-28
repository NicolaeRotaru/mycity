-- =============================================================================
-- onda3 R17-004 — La scadenza dei 90 giorni guarda anche la quarta colonna delle prove di consegna
-- =============================================================================
-- Gira dopo tests/sql/harness/apply.sh. Transazione con ROLLBACK finale.
--
-- `foto_consegna_da_cancellare` leggeva cash_photo_url, delivery_photo_url e cash_signature_url, non
-- delivery_signature_url: un file scritto lì restava in cod-proof oltre i 90 giorni. Le tre colonne di
-- prima continuano a valere.
--
-- Diventa rossa senza la parte ② di migrations/onda3_R17_1_il_turno_della_cancellazione_e_la_quarta_prova.sql.
-- =============================================================================

BEGIN;

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT INSERT, SELECT ON esiti TO service_role;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('a1704000-0000-4000-8000-00000000000a', 'maria.cliente@test.it',  '{"role":"buyer"}'),
  ('b1704000-0000-4000-8000-00000000000b', 'pane.negozio@test.it',   '{"role":"seller"}'),
  ('c1704000-0000-4000-8000-00000000000c', 'luca.fattorino@test.it', '{"role":"rider"}');

INSERT INTO public.orders (id, user_id, seller_id, rider_id, cash_collected_by, total_price,
                           payment_status, payment_method, delivery_status, delivered_at,
                           cash_photo_url, delivery_signature_url)
VALUES
  -- Solo la firma della consegna, cento giorni fa.
  ('0a170400-1111-4111-8111-000000000001', 'a1704000-0000-4000-8000-00000000000a',
   'b1704000-0000-4000-8000-00000000000b', 'c1704000-0000-4000-8000-00000000000c',
   'c1704000-0000-4000-8000-00000000000c', 18.00, 'PAID', 'cod', 'DELIVERED',
   now() - interval '100 days',
   NULL, 'c1704000-0000-4000-8000-00000000000c/0a170400-1111-4111-8111-000000000001/firma.png'),
  -- Una foto dei contanti e la firma, cento giorni fa: tutte e due.
  ('0a170400-1111-4111-8111-000000000002', 'a1704000-0000-4000-8000-00000000000a',
   'b1704000-0000-4000-8000-00000000000b', 'c1704000-0000-4000-8000-00000000000c',
   'c1704000-0000-4000-8000-00000000000c', 22.00, 'PAID', 'cod', 'DELIVERED',
   now() - interval '100 days',
   'c1704000-0000-4000-8000-00000000000c/0a170400-1111-4111-8111-000000000002/contanti.jpg',
   'c1704000-0000-4000-8000-00000000000c/0a170400-1111-4111-8111-000000000002/firma.png'),
  -- La firma di una consegna di dieci giorni fa: resta.
  ('0a170400-1111-4111-8111-000000000003', 'a1704000-0000-4000-8000-00000000000a',
   'b1704000-0000-4000-8000-00000000000b', 'c1704000-0000-4000-8000-00000000000c',
   'c1704000-0000-4000-8000-00000000000c', 9.00, 'PAID', 'cod', 'DELIVERED',
   now() - interval '10 days',
   NULL, 'c1704000-0000-4000-8000-00000000000c/0a170400-1111-4111-8111-000000000003/firma.png');

-- La potatura notturna la chiama il server, con la chiave di servizio.
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims = '{"role":"service_role"}';

CREATE TEMP TABLE tolti ON COMMIT DROP AS SELECT * FROM public.foto_consegna_da_cancellare(90);

DO $$
DECLARE p text[]; f1 text; f2 text; c2 text; f3 text;
BEGIN
  SELECT percorsi INTO p FROM tolti WHERE order_id = '0a170400-1111-4111-8111-000000000001';
  INSERT INTO esiti VALUES ('la scadenza trova la sola firma della consegna',
    p = ARRAY['c1704000-0000-4000-8000-00000000000c/0a170400-1111-4111-8111-000000000001/firma.png'],
    coalesce(array_to_string(p, ','), 'non trovata'));

  SELECT percorsi INTO p FROM tolti WHERE order_id = '0a170400-1111-4111-8111-000000000002';
  INSERT INTO esiti VALUES ('la scadenza toglie la foto dei contanti e la firma insieme',
    p = ARRAY['c1704000-0000-4000-8000-00000000000c/0a170400-1111-4111-8111-000000000002/contanti.jpg',
              'c1704000-0000-4000-8000-00000000000c/0a170400-1111-4111-8111-000000000002/firma.png'],
    coalesce(array_to_string(p, ','), 'non trovate'));

  SELECT delivery_signature_url INTO f1 FROM public.orders WHERE id = '0a170400-1111-4111-8111-000000000001';
  SELECT delivery_signature_url, cash_photo_url INTO f2, c2 FROM public.orders WHERE id = '0a170400-1111-4111-8111-000000000002';
  INSERT INTO esiti VALUES ('le colonne scadute si azzerano', f1 IS NULL AND f2 IS NULL AND c2 IS NULL,
    coalesce(f1, '-') || ' / ' || coalesce(f2, '-') || ' / ' || coalesce(c2, '-'));

  SELECT delivery_signature_url INTO f3 FROM public.orders WHERE id = '0a170400-1111-4111-8111-000000000003';
  INSERT INTO esiti VALUES ('la firma di dieci giorni fa resta',
    f3 IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tolti WHERE order_id = '0a170400-1111-4111-8111-000000000003'),
    coalesce(f3, 'tolta'));
END $$;
RESET ROLE;

-- =============================================================================
-- Verdetto
-- =============================================================================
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
