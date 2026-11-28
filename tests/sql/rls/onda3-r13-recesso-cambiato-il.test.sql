-- =============================================================================
-- R13-021 — Il prodotto ricorda quando è cambiato ciò che decide il recesso
-- =============================================================================
--   ① un prodotto nuovo nasce con la data;
--   ② la scorta che scende (una vendita) e il prezzo non la spostano;
--   ③ la spunta che si accende la sposta ad adesso;
--   ④ la categoria che cambia la sposta;
--   ⑤ la conservazione che diventa «Frigorifero» (chiave scritta come capita) la sposta,
--     gli allergeni no;
--   ⑥ il negozio non la riporta indietro a mano dal browser.
-- Senza la sezione R13-021 di migrations/onda3_R13_1_il_recesso_si_toglie_solo_agli_alimenti.sql
-- la colonna non c'è e il file è rosso. Tutto in transazione, ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated, service_role;

INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at) VALUES
  ('e1310000-0000-0000-0000-000000000001', 'forno-r13@test.it', '{"role":"seller"}', now());
UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', store_name = 'Forno R13', store_address = 'Via Roma 2, Piacenza'
 WHERE id = 'e1310000-0000-0000-0000-000000000001';

INSERT INTO public.products (id, seller_id, name, price, stock, status, category_id, attributes) VALUES
  ('e1310000-0000-0000-0000-0000000000a1', 'e1310000-0000-0000-0000-000000000001', 'Torta di mele', 18, 5, 'draft',
     (SELECT id FROM public.categories WHERE slug = 'alimentari-dispensa'), '{"allergeni":"Glutine","ingredienti":"Mele, farina"}');

INSERT INTO esiti
SELECT '① il prodotto nuovo nasce con la data', recesso_cambiato_il IS NOT NULL, coalesce(recesso_cambiato_il::text, 'vuota')
  FROM public.products WHERE id = 'e1310000-0000-0000-0000-0000000000a1';

-- Si finge che la scheda sia ferma da 10 giorni (scritto senza il guardiano della data).
ALTER TABLE public.products DISABLE TRIGGER recesso_cambiato_il_si_segna;
UPDATE public.products SET recesso_cambiato_il = now() - interval '10 days' WHERE id = 'e1310000-0000-0000-0000-0000000000a1';
ALTER TABLE public.products ENABLE TRIGGER recesso_cambiato_il_si_segna;

CREATE FUNCTION pg_temp.come_negozio(p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', '{"sub":"e1310000-0000-0000-0000-000000000001","role":"authenticated"}', true);
  BEGIN
    EXECUTE p_sql;
    RESET ROLE;
    RETURN 'salvato';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN SQLSTATE || ' ' || SQLERRM;
  END;
END $$;

CREATE FUNCTION pg_temp.eta_giorni() RETURNS numeric LANGUAGE sql AS $$
  SELECT round(extract(epoch FROM now() - recesso_cambiato_il) / 86400)
    FROM public.products WHERE id = 'e1310000-0000-0000-0000-0000000000a1'
$$;

-- ② vendita e prezzo non la spostano
UPDATE public.products SET stock = stock - 1 WHERE id = 'e1310000-0000-0000-0000-0000000000a1';
INSERT INTO esiti SELECT '② la scorta che scende non sposta la data', pg_temp.come_negozio(
  $q$UPDATE public.products SET price = 19 WHERE id = 'e1310000-0000-0000-0000-0000000000a1'$q$) = 'salvato' AND pg_temp.eta_giorni() = 10,
  'giorni: ' || pg_temp.eta_giorni();

-- ⑤ allergeni no, conservazione sì
INSERT INTO esiti SELECT '⑤ gli allergeni cambiati non spostano la data', pg_temp.come_negozio(
  $q$UPDATE public.products SET attributes = attributes || '{"allergeni":"Glutine, uova"}' WHERE id = 'e1310000-0000-0000-0000-0000000000a1'$q$) = 'salvato'
  AND pg_temp.eta_giorni() = 10, 'giorni: ' || pg_temp.eta_giorni();
INSERT INTO esiti SELECT '⑤ «Conservazione: Frigorifero» (chiave come capita) sposta la data ad adesso', pg_temp.come_negozio(
  $q$UPDATE public.products SET attributes = attributes || '{"Conservazione ":"Frigorifero"}' WHERE id = 'e1310000-0000-0000-0000-0000000000a1'$q$) = 'salvato'
  AND pg_temp.eta_giorni() = 0, 'giorni: ' || pg_temp.eta_giorni();

-- ③ la spunta che si accende
ALTER TABLE public.products DISABLE TRIGGER recesso_cambiato_il_si_segna;
UPDATE public.products SET recesso_cambiato_il = now() - interval '10 days' WHERE id = 'e1310000-0000-0000-0000-0000000000a1';
ALTER TABLE public.products ENABLE TRIGGER recesso_cambiato_il_si_segna;
INSERT INTO esiti SELECT '③ la spunta accesa sposta la data ad adesso', pg_temp.come_negozio(
  $q$UPDATE public.products SET non_recedibile = true WHERE id = 'e1310000-0000-0000-0000-0000000000a1'$q$) = 'salvato'
  AND pg_temp.eta_giorni() = 0, 'giorni: ' || pg_temp.eta_giorni();

-- ⑥ il negozio non la riporta indietro a mano
INSERT INTO esiti SELECT '⑥ il negozio non riporta la data indietro dal browser', pg_temp.come_negozio(
  $q$UPDATE public.products SET recesso_cambiato_il = now() - interval '30 days' WHERE id = 'e1310000-0000-0000-0000-0000000000a1'$q$) = 'salvato'
  AND pg_temp.eta_giorni() = 0, 'giorni: ' || pg_temp.eta_giorni();

-- ④ la categoria che cambia
ALTER TABLE public.products DISABLE TRIGGER recesso_cambiato_il_si_segna;
UPDATE public.products SET recesso_cambiato_il = now() - interval '10 days' WHERE id = 'e1310000-0000-0000-0000-0000000000a1';
ALTER TABLE public.products ENABLE TRIGGER recesso_cambiato_il_si_segna;
INSERT INTO esiti SELECT '④ la categoria cambiata (Panificio) sposta la data ad adesso', pg_temp.come_negozio(
  $q$UPDATE public.products SET category_id = (SELECT id FROM public.categories WHERE slug = 'panificio') WHERE id = 'e1310000-0000-0000-0000-0000000000a1'$q$) = 'salvato'
  AND pg_temp.eta_giorni() = 0, 'giorni: ' || pg_temp.eta_giorni();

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
