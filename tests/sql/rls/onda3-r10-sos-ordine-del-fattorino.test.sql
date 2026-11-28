-- =============================================================================
-- R10-002 — Un fattorino non lega il suo SOS a un ordine che non è suo
-- =============================================================================
-- Coi permessi veri del fattorino A (ruolo authenticated, sub = A):
--   ① SOS senza ordine: si scrive;
--   ② SOS con l'ordine che sta consegnando lui: si scrive;
--   ③ SOS con l'ordine di un altro fattorino: rifiutato (è il difetto: prima passava);
--   ④ SOS con un ordine libero, di nessun fattorino: rifiutato;
--   ⑤ SOS a nome di un altro fattorino: rifiutato, come prima;
--   ⑥ la ripresa del pulsante (stessa riga senza ordine) dopo il rifiuto si scrive.
-- Senza la sezione R10-002 di migrations/onda3_R10_1_minori_r10_database.sql
-- ③ e ④ diventano rossi. Tutto in transazione, ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';
SET LOCAL mycity.allow_order_write   = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated;

INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at) VALUES
  ('e1020000-0000-0000-0000-000000000001', 'negozio-sos@test.it', '{"role":"seller"}', now()),
  ('e1020000-0000-0000-0000-000000000002', 'fattorino-a@test.it', '{"role":"rider"}',  now()),
  ('e1020000-0000-0000-0000-000000000003', 'fattorino-b@test.it', '{"role":"rider"}',  now()),
  ('e1020000-0000-0000-0000-000000000004', 'cliente-sos@test.it', '{"role":"buyer"}',  now());

UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', store_name = 'Bottega SOS', store_address = 'Via Roma 1, Piacenza'
 WHERE id = 'e1020000-0000-0000-0000-000000000001';
UPDATE public.profiles SET is_approved = true, approval_status = 'approved'
 WHERE id IN ('e1020000-0000-0000-0000-000000000002', 'e1020000-0000-0000-0000-000000000003');

-- a1: l'ordine che consegna A · b1: quello che consegna B · c1: libero, pronto in negozio.
INSERT INTO public.orders (id, user_id, seller_id, total_price, payment_status, delivery_status,
  delivery_full_name, delivery_phone, delivery_address, delivery_city, delivery_zip)
SELECT v.id::uuid, 'e1020000-0000-0000-0000-000000000004', 'e1020000-0000-0000-0000-000000000001',
       10, 'PAID', 'READY', 'Maria', '3', 'Via Verdi 1', 'Piacenza', '29121'
  FROM (VALUES ('e1020000-0000-0000-0000-0000000000a1'),
               ('e1020000-0000-0000-0000-0000000000b1'),
               ('e1020000-0000-0000-0000-0000000000c1')) AS v(id);
UPDATE public.orders SET rider_id = 'e1020000-0000-0000-0000-000000000002', delivery_status = 'ASSIGNED'
 WHERE id = 'e1020000-0000-0000-0000-0000000000a1';
UPDATE public.orders SET rider_id = 'e1020000-0000-0000-0000-000000000003', delivery_status = 'ASSIGNED'
 WHERE id = 'e1020000-0000-0000-0000-0000000000b1';

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"e1020000-0000-0000-0000-000000000002","role":"authenticated"}';

CREATE FUNCTION pg_temp.prova_sos(p_nome text, p_rider uuid, p_ordine uuid, p_atteso boolean)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE scritto boolean;
BEGIN
  BEGIN
    INSERT INTO public.rider_sos_events (rider_id, order_id, lat, lng) VALUES (p_rider, p_ordine, 45.05, 9.69);
    scritto := true;
  EXCEPTION WHEN insufficient_privilege THEN
    scritto := false;
  END;
  INSERT INTO esiti VALUES (p_nome, scritto = p_atteso,
    CASE WHEN scritto THEN 'scritto' ELSE 'rifiutato dalla regola' END);
END $$;

SELECT pg_temp.prova_sos('① SOS senza ordine: si scrive',
  'e1020000-0000-0000-0000-000000000002', NULL, true);
SELECT pg_temp.prova_sos('② SOS con l ordine che consegna lui: si scrive',
  'e1020000-0000-0000-0000-000000000002', 'e1020000-0000-0000-0000-0000000000a1', true);
SELECT pg_temp.prova_sos('③ SOS con l ordine di un altro fattorino: rifiutato',
  'e1020000-0000-0000-0000-000000000002', 'e1020000-0000-0000-0000-0000000000b1', false);
SELECT pg_temp.prova_sos('④ SOS con un ordine libero: rifiutato',
  'e1020000-0000-0000-0000-000000000002', 'e1020000-0000-0000-0000-0000000000c1', false);
SELECT pg_temp.prova_sos('⑤ SOS a nome di un altro fattorino: rifiutato',
  'e1020000-0000-0000-0000-000000000003', NULL, false);
SELECT pg_temp.prova_sos('⑥ la ripresa del pulsante, senza ordine, si scrive',
  'e1020000-0000-0000-0000-000000000002', NULL, true);

RESET ROLE;

INSERT INTO esiti
SELECT 'nella consolle nessun SOS punta all ordine di un altro',
       count(*) FILTER (WHERE order_id IN ('e1020000-0000-0000-0000-0000000000b1', 'e1020000-0000-0000-0000-0000000000c1')) = 0,
       count(*) || ' SOS di A, ' || count(order_id) || ' con un ordine'
  FROM public.rider_sos_events WHERE rider_id = 'e1020000-0000-0000-0000-000000000002';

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
