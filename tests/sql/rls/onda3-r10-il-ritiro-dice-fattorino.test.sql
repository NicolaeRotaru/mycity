-- =============================================================================
-- R10-004 — La campanella del ritiro dice «fattorino», non «rider»
-- =============================================================================
-- Il fattorino ritira in negozio col codice (verify_pickup_code, coi suoi
-- permessi): le due campanelle che nascono, al cliente e al negozio, dicono
-- «fattorino» e non «rider». Controprova: il ritiro riesce e l'ordine passa a
-- PICKED_UP, come prima; la campanella «Ordine pronto» (832) dice «fattorino».
-- Senza la sezione R10-004 di migrations/onda3_R10_1_minori_r10_database.sql
-- è rossa. Tutto in transazione, ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';
SET LOCAL mycity.allow_order_write   = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated;

INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at) VALUES
  ('e1040000-0000-0000-0000-000000000001', 'forno-ritiro@test.it',     '{"role":"seller"}', now()),
  ('e1040000-0000-0000-0000-000000000002', 'fattorino-ritiro@test.it', '{"role":"rider"}',  now()),
  ('e1040000-0000-0000-0000-000000000003', 'maria-ritiro@test.it',     '{"role":"buyer"}',  now());

UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', store_name = 'Forno Ritiro', store_address = 'Via Roma 1, Piacenza'
 WHERE id = 'e1040000-0000-0000-0000-000000000001';
UPDATE public.profiles SET is_approved = true, approval_status = 'approved'
 WHERE id = 'e1040000-0000-0000-0000-000000000002';

INSERT INTO public.orders (id, user_id, seller_id, total_price, gross_total_cents, payment_method, payment_status,
  delivery_status, delivery_slot, delivery_full_name, delivery_phone, delivery_address, delivery_city, delivery_zip)
VALUES ('e1040000-0000-0000-0000-0000000000a1', 'e1040000-0000-0000-0000-000000000003', 'e1040000-0000-0000-0000-000000000001',
        10, 1000, 'card', 'PAID', 'ACCEPTED', 'Oggi · 11:00–13:00', 'Maria', '3', 'Via Verdi 1', 'Piacenza', '29121');
UPDATE public.orders SET delivery_status = 'READY' WHERE id = 'e1040000-0000-0000-0000-0000000000a1';
UPDATE public.orders SET delivery_status = 'ASSIGNED', rider_id = 'e1040000-0000-0000-0000-000000000002'
 WHERE id = 'e1040000-0000-0000-0000-0000000000a1';
UPDATE public.order_pickup_codes SET code = '424242' WHERE order_id = 'e1040000-0000-0000-0000-0000000000a1';

RESET mycity.allow_order_write;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"e1040000-0000-0000-0000-000000000002","role":"authenticated"}';
INSERT INTO esiti
SELECT 'controprova: il fattorino ritira col codice del negozio', (r ->> 'ok')::boolean IS TRUE, r::text
  FROM (SELECT public.verify_pickup_code('e1040000-0000-0000-0000-0000000000a1', '424242') AS r) t;
RESET ROLE;

INSERT INTO esiti
SELECT 'controprova: l ordine è PICKED_UP', delivery_status = 'PICKED_UP', delivery_status
  FROM public.orders WHERE id = 'e1040000-0000-0000-0000-0000000000a1';

CREATE TEMP TABLE campanelle ON COMMIT DROP AS
SELECT user_id, title, body FROM public.notifications
 WHERE link IN ('/orders/e1040000-0000-0000-0000-0000000000a1', '/seller/orders/e1040000-0000-0000-0000-0000000000a1');

INSERT INTO esiti
SELECT 'la campanella del ritiro al cliente dice «Il fattorino ha ritirato il tuo ordine»',
       count(*) = 1 AND bool_and(title = 'Ordine ritirato dal fattorino'
                                 AND body LIKE 'Il fattorino ha ritirato il tuo ordine dal negozio.%'),
       coalesce(string_agg(title || ' · ' || body, ' / '), 'nessuna campanella')
  FROM campanelle
 WHERE user_id = 'e1040000-0000-0000-0000-000000000003' AND title LIKE 'Ordine ritirato%';

INSERT INTO esiti
SELECT 'la campanella del ritiro al negozio dice «Il fattorino ha confermato il ritiro»',
       count(*) = 1 AND bool_and(body = 'Il fattorino ha confermato il ritiro con il codice.'),
       coalesce(string_agg(title || ' · ' || body, ' / '), 'nessuna campanella')
  FROM campanelle
 WHERE user_id = 'e1040000-0000-0000-0000-000000000001' AND title = 'Ordine ritirato';

INSERT INTO esiti
SELECT 'nessuna campanella di questo ordine dice «rider»',
       count(*) FILTER (WHERE title ~* '\mrider\M' OR body ~* '\mrider\M') = 0,
       coalesce(string_agg(title || ' · ' || body, ' / ') FILTER (WHERE title ~* '\mrider\M' OR body ~* '\mrider\M'), 'nessuna')
  FROM campanelle;

INSERT INTO esiti
SELECT 'la campanella «Ordine pronto» dice «un fattorino passa a prenderlo»',
       count(*) = 1 AND bool_and(body LIKE '%un fattorino passa a prenderlo%'),
       coalesce(string_agg(body, ' / '), 'nessuna campanella')
  FROM campanelle WHERE title = 'Ordine pronto';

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
