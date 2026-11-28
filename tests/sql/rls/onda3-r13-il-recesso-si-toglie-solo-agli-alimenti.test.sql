-- =============================================================================
-- R13-002 — «Escluso dal recesso» vale solo su un alimento
-- =============================================================================
--   ① il negozio (col suo permesso per riga, dal browser) non spunta un maglione;
--   ② ne' lo crea gia' spuntato;
--   ③ la torta su ordinazione (Alimentari) si spunta, e anche un alimento in una
--     sottocategoria creata dal pannello sotto Alimentari;
--   ④ la torta spuntata spostata in Abbigliamento perde la spunta, e il
--     salvataggio passa;
--   ⑤ salva_prodotto_e_varianti non mette la spunta su un maglione;
--   ⑥ una spunta rimasta da prima su un maglione non blocca il cambio di prezzo
--     riscritto con la colonna (la spunta cade);
--   ⑦ la migrazione toglie le spunte gia' messe fuori dagli alimenti.
-- Senza migrations/onda3_R13_1_il_recesso_si_toglie_solo_agli_alimenti.sql
-- ①, ②, ④, ⑤ e ⑦ sono rossi. Tutto in transazione, ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated, service_role;

INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at) VALUES
  ('e1300000-0000-0000-0000-000000000001', 'merceria-r13@test.it', '{"role":"seller"}', now());
UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', store_name = 'Merceria R13', store_address = 'Via Roma 1, Piacenza'
 WHERE id = 'e1300000-0000-0000-0000-000000000001';

INSERT INTO public.categories (id, slug, name, parent_id) VALUES
  ('e1300000-0000-0000-0000-0000000000c1', 'abbigliamento-r13', 'Abbigliamento R13', NULL),
  ('e1300000-0000-0000-0000-0000000000c2', 'torte-su-ordinazione-r13', 'Torte su ordinazione',
     (SELECT id FROM public.categories WHERE slug = 'alimentari'));

INSERT INTO public.products (id, seller_id, name, price, stock, status, category_id) VALUES
  ('e1300000-0000-0000-0000-0000000000a1', 'e1300000-0000-0000-0000-000000000001', 'Maglione', 60, 5, 'draft',
     'e1300000-0000-0000-0000-0000000000c1'),
  ('e1300000-0000-0000-0000-0000000000a2', 'e1300000-0000-0000-0000-000000000001', 'Torta di compleanno', 24, 3, 'draft',
     (SELECT id FROM public.categories WHERE slug = 'alimentari')),
  ('e1300000-0000-0000-0000-0000000000a3', 'e1300000-0000-0000-0000-000000000001', 'Torta di mele', 18, 3, 'draft',
     'e1300000-0000-0000-0000-0000000000c2'),
  ('e1300000-0000-0000-0000-0000000000a4', 'e1300000-0000-0000-0000-000000000001', 'Felpa', 30, 3, 'draft',
     'e1300000-0000-0000-0000-0000000000c1');

-- Come scrive il browser del negozio: ruolo authenticated, col suo permesso per riga.
CREATE FUNCTION pg_temp.come_negozio(p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', '{"sub":"e1300000-0000-0000-0000-000000000001","role":"authenticated"}', true);
  BEGIN
    EXECUTE p_sql;
    RESET ROLE;
    RETURN 'salvato';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN SQLSTATE || ' ' || SQLERRM;
  END;
END $$;

-- ① il maglione non si spunta
INSERT INTO esiti
SELECT '① il negozio non spunta «escluso dal recesso» su un maglione', r LIKE '23514%', r
  FROM (SELECT pg_temp.come_negozio(
    $q$UPDATE public.products SET non_recedibile = true WHERE id = 'e1300000-0000-0000-0000-0000000000a1'$q$) AS r) t;
INSERT INTO esiti
SELECT '① e il maglione resta recedibile', NOT non_recedibile, non_recedibile::text
  FROM public.products WHERE id = 'e1300000-0000-0000-0000-0000000000a1';

-- ② ne' nasce spuntato
INSERT INTO esiti
SELECT '② un maglione non nasce spuntato', r LIKE '23514%', r
  FROM (SELECT pg_temp.come_negozio(
    $q$INSERT INTO public.products (seller_id, name, price, stock, status, category_id, non_recedibile)
       VALUES ('e1300000-0000-0000-0000-000000000001', 'Sciarpa', 20, 2, 'draft', 'e1300000-0000-0000-0000-0000000000c1', true)$q$) AS r) t;

-- ③ la torta si spunta, anche in una sottocategoria nuova sotto Alimentari
INSERT INTO esiti
SELECT '③ la torta su ordinazione (Alimentari) si spunta', r = 'salvato', r
  FROM (SELECT pg_temp.come_negozio(
    $q$UPDATE public.products SET non_recedibile = true WHERE id = 'e1300000-0000-0000-0000-0000000000a2'$q$) AS r) t;
INSERT INTO esiti
SELECT '③ e anche la torta in una sottocategoria nuova sotto Alimentari', r = 'salvato', r
  FROM (SELECT pg_temp.come_negozio(
    $q$UPDATE public.products SET non_recedibile = true WHERE id = 'e1300000-0000-0000-0000-0000000000a3'$q$) AS r) t;
INSERT INTO esiti
SELECT '③ le due torte risultano escluse', bool_and(non_recedibile), string_agg(name || '=' || non_recedibile, ', ')
  FROM public.products WHERE id IN ('e1300000-0000-0000-0000-0000000000a2', 'e1300000-0000-0000-0000-0000000000a3');

-- ④ la torta spuntata spostata in Abbigliamento perde la spunta
INSERT INTO esiti
SELECT '④ spostare la torta spuntata fuori dagli alimenti si salva', r = 'salvato', r
  FROM (SELECT pg_temp.come_negozio(
    $q$UPDATE public.products SET category_id = 'e1300000-0000-0000-0000-0000000000c1' WHERE id = 'e1300000-0000-0000-0000-0000000000a3'$q$) AS r) t;
INSERT INTO esiti
SELECT '④ e la spunta cade', NOT non_recedibile, non_recedibile::text
  FROM public.products WHERE id = 'e1300000-0000-0000-0000-0000000000a3';

-- ⑤ salva_prodotto_e_varianti non la mette su un maglione
INSERT INTO esiti
SELECT '⑤ salva_prodotto_e_varianti non spunta il maglione', r LIKE '23514%', r
  FROM (SELECT pg_temp.come_negozio(
    $q$SELECT public.salva_prodotto_e_varianti('e1300000-0000-0000-0000-0000000000a1'::uuid, '{"non_recedibile":true}'::jsonb, NULL,
       '[{"label":"Unica","options":{"taglia":"unica"},"stock":3}]'::jsonb, NULL)$q$) AS r) t;

-- ⑥ una spunta rimasta da prima (scritta senza il guardiano) non blocca il salvataggio
ALTER TABLE public.products DISABLE TRIGGER il_recesso_si_toglie_solo_agli_alimenti;
UPDATE public.products SET non_recedibile = true WHERE id = 'e1300000-0000-0000-0000-0000000000a4';
ALTER TABLE public.products ENABLE TRIGGER il_recesso_si_toglie_solo_agli_alimenti;
INSERT INTO esiti
SELECT '⑥ la felpa spuntata da prima cambia prezzo riscrivendo la colonna', r = 'salvato', r
  FROM (SELECT pg_temp.come_negozio(
    $q$UPDATE public.products SET price = 28, non_recedibile = true WHERE id = 'e1300000-0000-0000-0000-0000000000a4'$q$) AS r) t;
INSERT INTO esiti
SELECT '⑥ e la spunta cade', NOT non_recedibile AND price = 28, non_recedibile::text || ' · ' || price
  FROM public.products WHERE id = 'e1300000-0000-0000-0000-0000000000a4';

-- ⑦ la migrazione toglie le spunte gia' messe fuori dagli alimenti
ALTER TABLE public.products DISABLE TRIGGER il_recesso_si_toglie_solo_agli_alimenti;
UPDATE public.products SET non_recedibile = true
 WHERE id IN ('e1300000-0000-0000-0000-0000000000a1', 'e1300000-0000-0000-0000-0000000000a2');
ALTER TABLE public.products ENABLE TRIGGER il_recesso_si_toglie_solo_agli_alimenti;
UPDATE public.products p SET non_recedibile = false
 WHERE p.non_recedibile AND NOT public.categoria_alimentare_per_il_recesso(p.category_id)
   AND p.seller_id = 'e1300000-0000-0000-0000-000000000001';
INSERT INTO esiti
SELECT '⑦ la pulizia toglie la spunta al maglione e la lascia alla torta',
       bool_and(CASE WHEN name = 'Maglione' THEN NOT non_recedibile ELSE non_recedibile END),
       string_agg(name || '=' || non_recedibile, ', ')
  FROM public.products WHERE id IN ('e1300000-0000-0000-0000-0000000000a1', 'e1300000-0000-0000-0000-0000000000a2');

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
