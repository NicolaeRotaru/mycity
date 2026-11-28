-- =============================================================================
-- Onda 3 (R09-007) — La bacheca del fattorino sa quali ordini sono dello stesso carrello
-- =============================================================================
--   tests/sql/harness/apply.sh mycity_test && psql -d mycity_test -f <questo file>
-- Letta coi permessi veri del fattorino (authenticated + jwt), come la pagina:
--   ① carta: pane e frutta di Maria (stesso gruppo di pagamento) hanno la stessa chiave del carrello;
--   ② la frutta di Anna, stesso negozio ma altro carrello, ha un'altra chiave;
--   ③ contanti con la riga del tentativo di cassa: pane pronto, frutta in preparazione e verdura
--     di Maria stessa chiave; il ritiro in negozio non è sulla bacheca;
--   ④ contanti senza la riga del tentativo (chiave sull'ordine, 999p): stessa chiave fra loro,
--     diversa dalla carta di Anna;
--   ⑤ la chiave è un'impronta (32 caratteri esadecimali), non il gruppo di pagamento in chiaro;
--   ⑥ un ordine senza nessuna chiave del carrello ha la colonna vuota;
--   ⑦ due clienti con la stessa stringa di gruppo non finiscono nello stesso giro.
-- Senza la parte ④ della migrazione onda3_R09_1 il file si ferma (la vista non ha `carrello`).
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';
SET LOCAL mycity.allow_order_write   = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('e9093001-1111-4111-8111-111111111111', 'forno-r09-giro@test.it',  '{"role":"seller"}'),
  ('e9093002-2222-4222-8222-222222222222', 'frutta-r09-giro@test.it', '{"role":"seller"}'),
  ('e9093003-3333-4333-8333-333333333333', 'gino-r09-giro@test.it',   '{"role":"rider"}'),
  ('e9093005-5555-4555-8555-555555555555', 'maria-r09-giro@test.it',  '{"role":"buyer"}'),
  ('e9093006-6666-4666-8666-666666666666', 'anna-r09-giro@test.it',   '{"role":"buyer"}');

UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', store_name = 'Negozio R09',
       store_address = 'Via Roma 1', store_lat = 45.05, store_lng = 9.69
 WHERE id IN ('e9093001-1111-4111-8111-111111111111', 'e9093002-2222-4222-8222-222222222222');
UPDATE public.profiles SET is_approved = true, approval_status = 'approved'
 WHERE id = 'e9093003-3333-4333-8333-333333333333';

INSERT INTO public.orders (
  id, user_id, seller_id, total_price, payment_method, payment_status, delivery_status, pickup_in_store,
  stripe_transfer_group, cod_cart_key, delivery_full_name, delivery_phone, delivery_address, delivery_city, delivery_zip, rider_fee_cents
)
SELECT v.id::uuid, v.cliente::uuid, v.negozio::uuid, 15.00, v.metodo, v.pagamento, v.stato, v.ritiro,
       v.gruppo, v.chiave, 'Cliente R09', '3331234567', 'Via Verdi 10', 'Piacenza', '29121', v.compenso
  FROM (VALUES
    ('e9093000-0000-4000-8000-0000000000c1', 'e9093005-5555-4555-8555-555555555555', 'e9093001-1111-4111-8111-111111111111', 'card', 'PAID',    'READY',    false, 'mc_giro_maria', NULL, 300),
    ('e9093000-0000-4000-8000-0000000000c2', 'e9093005-5555-4555-8555-555555555555', 'e9093002-2222-4222-8222-222222222222', 'card', 'PAID',    'READY',    false, 'mc_giro_maria', NULL, 100),
    ('e9093000-0000-4000-8000-0000000000c3', 'e9093006-6666-4666-8666-666666666666', 'e9093002-2222-4222-8222-222222222222', 'card', 'PAID',    'READY',    false, 'mc_giro_anna',  NULL, 300),
    ('e9093000-0000-4000-8000-0000000000a1', 'e9093005-5555-4555-8555-555555555555', 'e9093001-1111-4111-8111-111111111111', 'cod',  'PENDING', 'READY',    false, NULL, NULL, 300),
    ('e9093000-0000-4000-8000-0000000000a2', 'e9093005-5555-4555-8555-555555555555', 'e9093002-2222-4222-8222-222222222222', 'cod',  'PENDING', 'ACCEPTED', false, NULL, NULL, 100),
    ('e9093000-0000-4000-8000-0000000000a3', 'e9093005-5555-4555-8555-555555555555', 'e9093002-2222-4222-8222-222222222222', 'cod',  'PENDING', 'READY',    true,  NULL, NULL, 0),
    ('e9093000-0000-4000-8000-0000000000a4', 'e9093005-5555-4555-8555-555555555555', 'e9093002-2222-4222-8222-222222222222', 'cod',  'PENDING', 'READY',    false, NULL, NULL, 100),
    ('e9093000-0000-4000-8000-0000000000b1', 'e9093006-6666-4666-8666-666666666666', 'e9093001-1111-4111-8111-111111111111', 'cod',  'PENDING', 'READY',    false, NULL, 'r09-anna-chiave', 300),
    ('e9093000-0000-4000-8000-0000000000b2', 'e9093006-6666-4666-8666-666666666666', 'e9093002-2222-4222-8222-222222222222', 'cod',  'PENDING', 'READY',    false, NULL, 'r09-anna-chiave', 100),
    ('e9093000-0000-4000-8000-0000000000d1', 'e9093006-6666-4666-8666-666666666666', 'e9093001-1111-4111-8111-111111111111', 'cod',  'PENDING', 'READY',    false, NULL, NULL, 300),
    ('e9093000-0000-4000-8000-0000000000e1', 'e9093006-6666-4666-8666-666666666666', 'e9093001-1111-4111-8111-111111111111', 'card', 'PAID',    'READY',    false, 'mc_giro_maria', NULL, 300)
  ) AS v(id, cliente, negozio, metodo, pagamento, stato, ritiro, gruppo, chiave, compenso);

INSERT INTO public.cod_checkout_attempts (chiave, user_id, order_ids) VALUES
  ('r09-maria', 'e9093005-5555-4555-8555-555555555555',
   '[{"id":"e9093000-0000-4000-8000-0000000000a1"},{"id":"e9093000-0000-4000-8000-0000000000a2"},{"id":"e9093000-0000-4000-8000-0000000000a3"},{"id":"e9093000-0000-4000-8000-0000000000a4"}]'::jsonb);

SET LOCAL mycity.allow_order_write = '';
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"e9093003-3333-4333-8333-333333333333","role":"authenticated"}';

CREATE TEMP TABLE b ON COMMIT DROP AS
  SELECT right(id::text, 2) AS o, carrello FROM public.ordini_disponibili_rider
   WHERE id::text LIKE 'e9093000-%';
RESET ROLE;

CREATE FUNCTION pg_temp.c(p text) RETURNS text LANGUAGE sql AS $$ SELECT carrello FROM b WHERE o = p $$;

INSERT INTO esiti SELECT '1 carta: pane e frutta di Maria hanno la stessa chiave del carrello',
  pg_temp.c('c1') IS NOT NULL AND pg_temp.c('c1') = pg_temp.c('c2'), coalesce(pg_temp.c('c1'), '∅') || ' / ' || coalesce(pg_temp.c('c2'), '∅');
INSERT INTO esiti SELECT '2 la frutta di Anna è un altro carrello',
  pg_temp.c('c3') IS NOT NULL AND pg_temp.c('c3') <> pg_temp.c('c2'), coalesce(pg_temp.c('c3'), '∅');
INSERT INTO esiti SELECT '3 contanti col tentativo di cassa: stessa chiave, e il ritiro in negozio non c''è',
  pg_temp.c('a1') IS NOT NULL AND pg_temp.c('a1') = pg_temp.c('a2') AND pg_temp.c('a1') = pg_temp.c('a4')
    AND NOT EXISTS (SELECT 1 FROM b WHERE o = 'a3'),
  concat_ws(' / ', pg_temp.c('a1'), pg_temp.c('a2'), pg_temp.c('a4'), (SELECT count(*)::text FROM b WHERE o = 'a3'));
INSERT INTO esiti SELECT '4 contanti con la chiave sull''ordine: stessa chiave, diversa dalla carta di Anna',
  pg_temp.c('b1') IS NOT NULL AND pg_temp.c('b1') = pg_temp.c('b2') AND pg_temp.c('b1') <> pg_temp.c('c3'),
  concat_ws(' / ', pg_temp.c('b1'), pg_temp.c('b2'));
INSERT INTO esiti SELECT '5 la chiave è un''impronta, non il gruppo di pagamento',
  pg_temp.c('c1') ~ '^[0-9a-f]{32}$' AND (SELECT bool_and(carrello IS NULL OR carrello !~ 'mc_giro|r09-') FROM b), pg_temp.c('c1');
INSERT INTO esiti SELECT '6 un ordine senza chiave del carrello ha la colonna vuota',
  EXISTS (SELECT 1 FROM b WHERE o = 'd1') AND pg_temp.c('d1') IS NULL, coalesce(pg_temp.c('d1'), '∅');
INSERT INTO esiti SELECT '7 due clienti con la stessa stringa di gruppo non sono lo stesso giro',
  pg_temp.c('e1') IS NOT NULL AND pg_temp.c('e1') <> pg_temp.c('c1'), coalesce(pg_temp.c('e1'), '∅');

DO $$
DECLARE r record; rossi int;
BEGIN
  FOR r IN SELECT * FROM esiti ORDER BY nome LOOP
    RAISE INFO '%  %  — %', CASE WHEN r.ok THEN 'ok  ' ELSE 'ROTTO' END, r.nome, r.dettaglio;
  END LOOP;
  SELECT count(*) INTO rossi FROM esiti WHERE ok IS NOT TRUE;
  IF rossi > 0 OR (SELECT count(*) FROM esiti) <> 7 THEN
    RAISE EXCEPTION '% controlli su % sono rossi (onda3 R09-007)', rossi, (SELECT count(*) FROM esiti);
  END IF;
  RAISE INFO 'onda3 R09-007: % controlli verdi', (SELECT count(*) FROM esiti);
END $$;
ROLLBACK;
