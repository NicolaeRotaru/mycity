-- =============================================================================
-- onda3 R07-003 — In Analisi il voto medio conta le recensioni del negozio
-- =============================================================================
-- Gira contro un database ricostruito dalle migrazioni vere:
--   tests/sql/harness/apply.sh mycity_test
--   psql -d mycity_test -f tests/sql/rls/onda3-r07-l-analisi-conta-le-recensioni-del-negozio.test.sql
--
-- Un negozio con tre recensioni al negozio (5, 2 e 4 stelle) e nessuna ai
-- prodotti. La pagina Recensioni legge `store_reviews` e dice «3,7 · 3
-- recensioni». `andamento_del_negozio()`, chiamata dal negozio come fa la
-- pagina Analisi, deve dire lo stesso: 3 recensioni, media 3,67. Un altro
-- negozio con una recensione da 1 stella non entra nel conto. Poi arriva una
-- recensione da 3 stelle a un prodotto del negozio: si somma (4 recensioni,
-- media 3,50), come dice la pagina sotto il numero.
-- Tutto in transazione, ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';
SET LOCAL mycity.allow_order_write   = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT SELECT, INSERT ON esiti TO authenticated;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('e7073000-0000-0000-0000-000000000001', 'negozio-voti-r07@test.it', '{"role":"seller"}'),
  ('e7073000-0000-0000-0000-000000000002', 'altro-negozio-r07@test.it', '{"role":"seller"}'),
  ('e7073000-0000-0000-0000-000000000003', 'cliente-a-r07@test.it',    '{"role":"buyer"}'),
  ('e7073000-0000-0000-0000-000000000004', 'cliente-b-r07@test.it',    '{"role":"buyer"}'),
  ('e7073000-0000-0000-0000-000000000005', 'cliente-c-r07@test.it',    '{"role":"buyer"}');

UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', store_name = 'Negozio dei voti',
       store_address = 'Via Roma 1, Piacenza'
 WHERE id IN ('e7073000-0000-0000-0000-000000000001', 'e7073000-0000-0000-0000-000000000002');

INSERT INTO public.orders (
  id, user_id, seller_id, total_price, gross_total_cents, payment_method, payment_status,
  delivery_status, delivered_at, pickup_in_store, payout_status, seller_payout_cents,
  delivery_full_name, delivery_phone, delivery_address, delivery_city, delivery_zip
)
SELECT o.id::uuid, o.cliente::uuid, o.negozio::uuid, 20.00, 2000, 'cod', 'PAID', 'DELIVERED',
       now() - interval '3 days', false, 'TRANSFERRED', 1800,
       'Maria Rossi', '3331234567', 'Via Verdi 10', 'Piacenza', '29121'
  FROM (VALUES
    ('e7073000-0000-0000-0000-0000000000a1', 'e7073000-0000-0000-0000-000000000003', 'e7073000-0000-0000-0000-000000000001'),
    ('e7073000-0000-0000-0000-0000000000a2', 'e7073000-0000-0000-0000-000000000004', 'e7073000-0000-0000-0000-000000000001'),
    ('e7073000-0000-0000-0000-0000000000a3', 'e7073000-0000-0000-0000-000000000005', 'e7073000-0000-0000-0000-000000000001'),
    ('e7073000-0000-0000-0000-0000000000b1', 'e7073000-0000-0000-0000-000000000003', 'e7073000-0000-0000-0000-000000000002')
  ) AS o(id, cliente, negozio);

INSERT INTO public.store_reviews (store_id, user_id, order_id, rating, comment) VALUES
  ('e7073000-0000-0000-0000-000000000001', 'e7073000-0000-0000-0000-000000000003', 'e7073000-0000-0000-0000-0000000000a1', 5, 'Pane buonissimo'),
  ('e7073000-0000-0000-0000-000000000001', 'e7073000-0000-0000-0000-000000000004', 'e7073000-0000-0000-0000-0000000000a2', 2, NULL),
  ('e7073000-0000-0000-0000-000000000001', 'e7073000-0000-0000-0000-000000000005', 'e7073000-0000-0000-0000-0000000000a3', 4, NULL),
  ('e7073000-0000-0000-0000-000000000002', 'e7073000-0000-0000-0000-000000000003', 'e7073000-0000-0000-0000-0000000000b1', 1, NULL);

-- Come la pagina Analisi: il negozio collegato chiama la funzione.
SELECT set_config('request.jwt.claims',
  '{"sub":"e7073000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

CREATE TEMP TABLE letto ON COMMIT DROP AS SELECT * FROM public.andamento_del_negozio();

INSERT INTO esiti SELECT 'le tre recensioni del negozio si contano',
  (SELECT recensioni = 3 FROM letto), format('recensioni = %s', (SELECT recensioni FROM letto));
INSERT INTO esiti SELECT 'il voto medio e'' quello della pagina Recensioni (3,67)',
  (SELECT voto_medio = 3.67 FROM letto), format('voto_medio = %s', (SELECT voto_medio FROM letto));

RESET ROLE;

-- Una recensione al prodotto del negozio si somma a quelle del negozio.
INSERT INTO public.products (id, seller_id, name, price, stock)
VALUES ('e7073000-0000-0000-0000-0000000000c1', 'e7073000-0000-0000-0000-000000000001', 'Pagnotta', 3.50, 10);
INSERT INTO public.reviews (product_id, user_id, rating, comment)
VALUES ('e7073000-0000-0000-0000-0000000000c1', 'e7073000-0000-0000-0000-000000000004', 3, 'Buona');

SET LOCAL ROLE authenticated;
CREATE TEMP TABLE letto2 ON COMMIT DROP AS SELECT * FROM public.andamento_del_negozio();
INSERT INTO esiti SELECT 'la recensione al prodotto si somma (4 recensioni, media 3,50)',
  (SELECT recensioni = 4 AND voto_medio = 3.50 FROM letto2),
  format('recensioni = %s, voto_medio = %s', (SELECT recensioni FROM letto2), (SELECT voto_medio FROM letto2));
RESET ROLE;

-- ── Verdetto ──────────────────────────────────────────────────────────────
SELECT nome, CASE WHEN ok THEN 'ok' ELSE 'ROTTO' END AS esito, dettaglio
  FROM esiti ORDER BY nome;

DO $$
DECLARE rossi int; elenco text;
BEGIN
  SELECT count(*), coalesce(string_agg(format('%s → %s', e.nome, e.dettaglio), E'\n  '), '')
    INTO rossi, elenco
  FROM esiti e WHERE e.ok IS NOT TRUE;

  IF rossi > 0 THEN
    RAISE EXCEPTION E'% controllo/i rosso/i sul voto medio in Analisi:\n  %', rossi, elenco;
  END IF;
  RAISE NOTICE 'in Analisi il voto medio conta le recensioni del negozio: % controlli verdi', (SELECT count(*) FROM esiti);
END $$;

ROLLBACK;
