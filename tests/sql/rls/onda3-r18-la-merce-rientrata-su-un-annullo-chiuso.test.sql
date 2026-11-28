-- =============================================================================
-- onda3 R18-005 (correzione del collaudo 3) — La merce rientrata si rimette in vendita solo su un
-- annullo chiuso, con una scrittura sola
-- =============================================================================
-- Gira dopo tests/sql/harness/apply.sh. Transazione con ROLLBACK finale.
--
-- Il collaudo: la rotta merce-rientrata leggeva CANCELED e poi chiamava restore_stock_for_order
-- (160), che non guarda lo stato. Con la carta l'annullo scrive CANCELED PRIMA del rimborso e, se il
-- rimborso cade, riporta l'ordine vivo: il tocco del negozio in quella finestra lasciava la torta in
-- vendita su un ordine di nuovo in consegna, col segno già messo (e ancora in vendita dopo la consegna).
-- Qui le scritture vere, nello stesso ordine, con la funzione nuova (migrazione onda3_R18_1) e la
-- guardia nuova del ritorno in vita (lib/ordini/annulla.ts: anche stock_restored_at IS NULL).
--
-- Diventa rossa se la funzione rivendica senza guardare lo stato, il negozio o il rimborso ancora
-- aperto, se somma due volte, o se il client del browser la può chiamare.
-- =============================================================================

BEGIN;

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT INSERT, SELECT ON esiti TO service_role, authenticated;

SET LOCAL mycity.allow_profile_write = '1';
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('18005000-0000-4000-8000-000000000001', 'pane.negozio@test.it', '{"role":"seller"}'),
  ('18005000-0000-4000-8000-000000000002', 'altro.negozio@test.it', '{"role":"seller"}'),
  ('18005000-0000-4000-8000-000000000003', 'maria.cliente@test.it', '{"role":"buyer"}');
UPDATE public.profiles SET is_approved = true, approval_status = 'approved', store_name = 'Pane'
 WHERE id IN ('18005000-0000-4000-8000-000000000001', '18005000-0000-4000-8000-000000000002');

INSERT INTO public.products (id, seller_id, name, description, price, stock, status) VALUES
  ('18005000-0000-4000-8000-0000000000a1', '18005000-0000-4000-8000-000000000001', 'Torta', 'ultima torta', 20.00, 0, 'available'),
  ('18005000-0000-4000-8000-0000000000a2', '18005000-0000-4000-8000-000000000001', 'Pane', 'filone', 3.00, 5, 'available');

SET LOCAL mycity.allow_order_write = '1';
INSERT INTO public.orders (id, user_id, seller_id, total_price, payment_method, payment_status,
  delivery_status, payout_status, seller_payout_cents, rider_fee_cents,
  delivery_full_name, delivery_phone, delivery_address, delivery_city, delivery_zip)
VALUES
  -- carta, col fattorino: è l'ordine del collaudo
  ('18005000-0000-4000-8000-0000000000f1', '18005000-0000-4000-8000-000000000003', '18005000-0000-4000-8000-000000000001',
   23.00, 'card', 'PAID', 'OUT_FOR_DELIVERY', 'HELD', 1800, 300, 'Maria', '333', 'Via Verdi 10', 'Piacenza', '29121'),
  -- contanti, annullato col «cliente assente»: niente rimborso, l'annullo è chiuso subito
  ('18005000-0000-4000-8000-0000000000f2', '18005000-0000-4000-8000-000000000003', '18005000-0000-4000-8000-000000000001',
   6.00, 'cod', 'FAILED', 'CANCELED', 'HELD', 500, 300, 'Maria', '333', 'Via Verdi 10', 'Piacenza', '29121'),
  -- contanti, ancora in consegna
  ('18005000-0000-4000-8000-0000000000f3', '18005000-0000-4000-8000-000000000003', '18005000-0000-4000-8000-000000000001',
   6.00, 'cod', 'PENDING', 'OUT_FOR_DELIVERY', 'HELD', 500, 300, 'Maria', '333', 'Via Verdi 10', 'Piacenza', '29121');
INSERT INTO public.order_items (order_id, product_id, quantity, unit_price) VALUES
  ('18005000-0000-4000-8000-0000000000f1', '18005000-0000-4000-8000-0000000000a1', 1, 20.00),
  ('18005000-0000-4000-8000-0000000000f2', '18005000-0000-4000-8000-0000000000a2', 2, 3.00),
  ('18005000-0000-4000-8000-0000000000f3', '18005000-0000-4000-8000-0000000000a2', 2, 3.00);

-- =============================================================================
-- ① IL CASO DEL COLLAUDO: carta, annullo col rimborso per strada, il negozio tocca, il rimborso cade
-- =============================================================================
-- annullaERimborsa, ramo carta: il turno (CANCELED condizionato sullo stato letto).
UPDATE public.orders SET delivery_status = 'CANCELED', canceled_at = now()
 WHERE id = '18005000-0000-4000-8000-0000000000f1' AND delivery_status <> 'CANCELED' AND delivery_status = 'OUT_FOR_DELIVERY';

SET LOCAL ROLE service_role;
DO $$
DECLARE esito text;
BEGIN
  esito := public.rimetti_merce_rientrata('18005000-0000-4000-8000-0000000000f1', '18005000-0000-4000-8000-000000000001');
  INSERT INTO esiti VALUES ('① col rimborso per strada il tocco non rimette niente', esito = 'RIMBORSO_IN_CORSO', esito);
END $$;
RESET ROLE;

-- Il rimborso cade: riportaInVitaDopoIlRimborsoCaduto, con la guardia nuova.
SET LOCAL mycity.allow_order_write = '1';
UPDATE public.orders SET delivery_status = 'OUT_FOR_DELIVERY', canceled_at = NULL
 WHERE id = '18005000-0000-4000-8000-0000000000f1' AND delivery_status = 'CANCELED' AND stock_restored_at IS NULL;

DO $$
DECLARE o record; torte int;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = '18005000-0000-4000-8000-0000000000f1';
  SELECT stock INTO torte FROM public.products WHERE id = '18005000-0000-4000-8000-0000000000a1';
  INSERT INTO esiti VALUES ('① l ordine torna in consegna senza la torta in vendita e senza il segno',
    o.delivery_status = 'OUT_FOR_DELIVERY' AND o.stock_restored_at IS NULL AND torte = 0,
    format('stato=%s segno=%s torte=%s', o.delivery_status, o.stock_restored_at IS NOT NULL, torte));
END $$;

-- =============================================================================
-- ② Il secondo annullo va a buon fine (rimborso riuscito): la merce si rimette, una volta sola
-- =============================================================================
SET LOCAL mycity.allow_order_write = '1';
UPDATE public.orders SET delivery_status = 'CANCELED', canceled_at = now(), payment_status = 'REFUNDED'
 WHERE id = '18005000-0000-4000-8000-0000000000f1';

SET LOCAL ROLE service_role;
DO $$
DECLARE primo text; secondo text; altro text; torte int;
BEGIN
  altro := public.rimetti_merce_rientrata('18005000-0000-4000-8000-0000000000f1', '18005000-0000-4000-8000-000000000002');
  INSERT INTO esiti VALUES ('② un altro negozio non tocca niente', altro = 'NON_TROVATO', altro);
  primo := public.rimetti_merce_rientrata('18005000-0000-4000-8000-0000000000f1', '18005000-0000-4000-8000-000000000001');
  secondo := public.rimetti_merce_rientrata('18005000-0000-4000-8000-0000000000f1', '18005000-0000-4000-8000-000000000001');
  SELECT stock INTO torte FROM public.products WHERE id = '18005000-0000-4000-8000-0000000000a1';
  INSERT INTO esiti VALUES ('② rimborso riuscito: la torta torna in vendita, il secondo tocco non somma',
    primo = 'OK' AND secondo = 'GIA_RIMESSA' AND torte = 1, format('%s / %s, torte=%s', primo, secondo, torte));
END $$;
RESET ROLE;

-- Un ritorno in vita dopo che la merce è tornata non passa più (la guardia nuova di annulla.ts).
SET LOCAL mycity.allow_order_write = '1';
WITH tornato AS (
  UPDATE public.orders SET delivery_status = 'OUT_FOR_DELIVERY', canceled_at = NULL
   WHERE id = '18005000-0000-4000-8000-0000000000f1' AND delivery_status = 'CANCELED' AND stock_restored_at IS NULL
  RETURNING id
)
INSERT INTO esiti SELECT '② con la merce già in vendita l ordine non torna in consegna', count(*) = 0, count(*) || ' righe' FROM tornato;

-- =============================================================================
-- ③ Contanti: l'annullo è chiuso subito; un ordine vivo non si tocca
-- =============================================================================
SET LOCAL ROLE service_role;
DO $$
DECLARE annullato text; vivo text; pane int; o3 record;
BEGIN
  annullato := public.rimetti_merce_rientrata('18005000-0000-4000-8000-0000000000f2', '18005000-0000-4000-8000-000000000001');
  vivo := public.rimetti_merce_rientrata('18005000-0000-4000-8000-0000000000f3', '18005000-0000-4000-8000-000000000001');
  SELECT stock INTO pane FROM public.products WHERE id = '18005000-0000-4000-8000-0000000000a2';
  SELECT * INTO o3 FROM public.orders WHERE id = '18005000-0000-4000-8000-0000000000f3';
  INSERT INTO esiti VALUES ('③ contanti annullato: i due filoni tornano', annullato = 'OK' AND pane = 7, format('%s, pane=%s', annullato, pane));
  INSERT INTO esiti VALUES ('③ ordine ancora in consegna: niente', vivo = 'NON_ANNULLATO' AND o3.stock_restored_at IS NULL,
    format('%s, segno=%s', vivo, o3.stock_restored_at IS NOT NULL));
END $$;
RESET ROLE;

-- =============================================================================
-- ④ Il browser non la chiama
-- =============================================================================
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"18005000-0000-4000-8000-000000000001","role":"authenticated"}';
DO $$
BEGIN
  PERFORM public.rimetti_merce_rientrata('18005000-0000-4000-8000-0000000000f3', '18005000-0000-4000-8000-000000000001');
  INSERT INTO esiti VALUES ('④ il negozio dal browser non chiama la funzione', false, 'eseguita');
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO esiti VALUES ('④ il negozio dal browser non chiama la funzione', true, 'permesso negato');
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
