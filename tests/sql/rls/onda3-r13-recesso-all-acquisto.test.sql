-- =============================================================================
-- R13-021 (rifatta dopo il collaudo) — La riga d'ordine ricorda il recesso dell'acquisto
-- =============================================================================
--   ① una riga d'ordine nuova prende dal prodotto categoria, conservazione (solo
--     quella chiave) e spunta, anche se chi la scrive ne porta un'altra;
--   ② il pane del Panificio venduto, a cui il forno aggiunge «Conservazione: Luogo
--     fresco e asciutto», cambia sottocategoria o accende la spunta: la copia della
--     riga venduta non cambia (il caso del collaudo);
--   ③ una copia scritta non si riscrive, nemmeno a mano;
--   ④ la torta spuntata DOPO la vendita: la riga venduta dice ancora «senza spunta»;
--   ⑤ una riga vecchia senza copia (nata prima della migrazione) la prende dalla
--     parte ③ della migrazione anche col trigger già acceso (la timbratura del
--     collaudo non scriveva niente).
-- Senza la sezione R13-021 di migrations/999zb_il_recesso_si_toglie_solo_agli_alimenti.sql
-- la colonna non c'è e il file è rosso. Tutto in transazione, ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';
SET LOCAL mycity.allow_order_write   = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated, service_role;

INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at) VALUES
  ('e1320000-0000-0000-0000-000000000001', 'forno-r13b@test.it', '{"role":"seller"}', now()),
  ('e1320000-0000-0000-0000-000000000002', 'cliente-r13b@test.it', '{"role":"buyer"}', now());
UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', store_name = 'Forno R13b', store_address = 'Via Roma 4, Piacenza'
 WHERE id = 'e1320000-0000-0000-0000-000000000001';

INSERT INTO public.products (id, seller_id, name, price, stock, status, category_id, attributes, non_recedibile) VALUES
  ('e1320000-0000-0000-0000-0000000000a1', 'e1320000-0000-0000-0000-000000000001', 'Pane casereccio', 4, 50, 'draft',
     (SELECT id FROM public.categories WHERE slug = 'panificio'), '{"allergeni":"Glutine","ingredienti":"Farina, acqua"}', false),
  ('e1320000-0000-0000-0000-0000000000a2', 'e1320000-0000-0000-0000-000000000001', 'Torta di mele', 18, 5, 'draft',
     (SELECT id FROM public.categories WHERE slug = 'alimentari-dispensa'), '{"allergeni":"Glutine, uova","ingredienti":"Mele, farina","Conservazione ":"Frigorifero"}', false);

INSERT INTO public.orders (
  id, user_id, seller_id, total_price, payment_method, payment_status,
  delivery_status, delivered_at, payout_status,
  delivery_full_name, delivery_phone, delivery_address, delivery_city, delivery_zip
) VALUES (
  'e1320000-0000-0000-0000-0000000000c1', 'e1320000-0000-0000-0000-000000000002', 'e1320000-0000-0000-0000-000000000001',
  22, 'cod', 'PAID', 'DELIVERED', now(), 'HELD', 'Maria Rossi', '3331234567', 'Via Verdi 10', 'Piacenza', '29121'
);

-- ① Chi inserisce porta una copia inventata: il database la riscrive dal prodotto.
INSERT INTO public.order_items (id, order_id, product_id, quantity, unit_price, recesso_all_acquisto) VALUES
  ('e1320000-0000-0000-0000-0000000000d1', 'e1320000-0000-0000-0000-0000000000c1', 'e1320000-0000-0000-0000-0000000000a1', 1, 4,
     '{"category_id": null, "attributes": {}, "non_recedibile": false}'),
  ('e1320000-0000-0000-0000-0000000000d2', 'e1320000-0000-0000-0000-0000000000c1', 'e1320000-0000-0000-0000-0000000000a2', 1, 18, NULL);

INSERT INTO esiti
SELECT '① la riga del pane porta il Panificio dell''acquisto, non la copia inventata',
       (oi.recesso_all_acquisto ->> 'category_id')::uuid = (SELECT id FROM public.categories WHERE slug = 'panificio')
       AND oi.recesso_all_acquisto -> 'attributes' = '{}'::jsonb
       AND (oi.recesso_all_acquisto ->> 'non_recedibile')::boolean = false,
       oi.recesso_all_acquisto::text
  FROM public.order_items oi WHERE oi.id = 'e1320000-0000-0000-0000-0000000000d1';
INSERT INTO esiti
SELECT '① la riga della torta porta solo la conservazione (con la chiave com''era), non allergeni e ingredienti',
       oi.recesso_all_acquisto -> 'attributes' = '{"Conservazione ":"Frigorifero"}'::jsonb,
       oi.recesso_all_acquisto::text
  FROM public.order_items oi WHERE oi.id = 'e1320000-0000-0000-0000-0000000000d2';

-- ② Il caso del collaudo: dopo la vendita il forno ritocca la scheda del pane.
UPDATE public.products SET attributes = attributes || '{"Conservazione":"Luogo fresco e asciutto"}'
 WHERE id = 'e1320000-0000-0000-0000-0000000000a1';
INSERT INTO public.categories (id, slug, name, parent_id) VALUES
  ('e1320000-0000-0000-0000-0000000000f1', 'pane-r13b', 'Pane speciale', (SELECT id FROM public.categories WHERE slug = 'panificio'));
UPDATE public.products SET category_id = 'e1320000-0000-0000-0000-0000000000f1' WHERE id = 'e1320000-0000-0000-0000-0000000000a1';
INSERT INTO esiti
SELECT '② ritoccato il pane (conservazione, sottocategoria): la riga venduta dice ancora Panificio, senza conservazione',
       (oi.recesso_all_acquisto ->> 'category_id')::uuid = (SELECT id FROM public.categories WHERE slug = 'panificio')
       AND oi.recesso_all_acquisto -> 'attributes' = '{}'::jsonb,
       oi.recesso_all_acquisto::text
  FROM public.order_items oi WHERE oi.id = 'e1320000-0000-0000-0000-0000000000d1';

-- ③ Riscriverla a mano non passa.
UPDATE public.order_items SET recesso_all_acquisto = '{"category_id": null, "attributes": {}, "non_recedibile": true}'
 WHERE id = 'e1320000-0000-0000-0000-0000000000d1';
INSERT INTO esiti
SELECT '③ la copia scritta non si riscrive', (oi.recesso_all_acquisto ->> 'non_recedibile')::boolean = false
       AND oi.recesso_all_acquisto ->> 'category_id' IS NOT NULL, oi.recesso_all_acquisto::text
  FROM public.order_items oi WHERE oi.id = 'e1320000-0000-0000-0000-0000000000d1';

-- ④ La torta spuntata dopo la vendita.
UPDATE public.products SET non_recedibile = true WHERE id = 'e1320000-0000-0000-0000-0000000000a2';
INSERT INTO esiti
SELECT '④ la torta spuntata dopo: la riga venduta dice ancora «senza spunta»',
       (oi.recesso_all_acquisto ->> 'non_recedibile')::boolean = false, oi.recesso_all_acquisto::text
  FROM public.order_items oi WHERE oi.id = 'e1320000-0000-0000-0000-0000000000d2';
-- …e una riga nuova della stessa torta, venduta adesso, la porta.
INSERT INTO public.order_items (id, order_id, product_id, quantity, unit_price) VALUES
  ('e1320000-0000-0000-0000-0000000000d3', 'e1320000-0000-0000-0000-0000000000c1', 'e1320000-0000-0000-0000-0000000000a2', 1, 18);
INSERT INTO esiti
SELECT '④ la torta venduta dopo la spunta: la riga nuova la porta',
       (oi.recesso_all_acquisto ->> 'non_recedibile')::boolean = true, oi.recesso_all_acquisto::text
  FROM public.order_items oi WHERE oi.id = 'e1320000-0000-0000-0000-0000000000d3';

-- ⑤ Una riga vecchia, nata prima della migrazione (copia vuota, scritta senza il trigger):
-- la parte ③ della migrazione, rilanciata col trigger acceso, la riempie lo stesso.
ALTER TABLE public.order_items DISABLE TRIGGER order_items_recesso_all_acquisto;
UPDATE public.order_items SET recesso_all_acquisto = NULL WHERE id = 'e1320000-0000-0000-0000-0000000000d2';
ALTER TABLE public.order_items ENABLE TRIGGER order_items_recesso_all_acquisto;
UPDATE public.order_items oi
   SET recesso_all_acquisto = public.recesso_del_prodotto_adesso(oi.product_id)
 WHERE oi.recesso_all_acquisto IS NULL
   AND oi.product_id IS NOT NULL;
INSERT INTO esiti
SELECT '⑤ la riga vecchia senza copia la prende dalla migrazione anche col trigger acceso',
       oi.recesso_all_acquisto IS NOT NULL AND (oi.recesso_all_acquisto ->> 'non_recedibile')::boolean = true,
       coalesce(oi.recesso_all_acquisto::text, 'vuota')
  FROM public.order_items oi WHERE oi.id = 'e1320000-0000-0000-0000-0000000000d2';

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
