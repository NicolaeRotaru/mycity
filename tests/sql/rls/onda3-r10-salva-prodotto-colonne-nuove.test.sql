-- =============================================================================
-- R10-009 — salva_prodotto_e_varianti accetta le colonne che le arrivano davvero
-- =============================================================================
--   ① lo staff (chiave di servizio, come app/api/admin/products/route.ts PATCH)
--     salva un prodotto in vendita con le varianti: la rotta manda sempre
--     tolto_dallo_staff_at = null con status 'available' (999k). Prima:
--     colonna_non_ammessa, cioè «Impossibile aggiornare il prodotto»;
--   ② lo staff rimette in vendita un prodotto tolto dopo una segnalazione: il
--     segno si svuota e il prodotto torna 'available', in una scrittura sola;
--   ③ il negozio salva un servizio (tipo, durata_minuti, dove_servizio: 999g)
--     con le varianti. Prima: colonna_non_ammessa;
--   ④ il negozio NON svuota il segno dello staff (resta fuori dalla sua lista);
--   ⑤ il negozio non cambia il proprietario del prodotto, come prima.
-- Senza la sezione R10-009 di migrations/onda3_R10_1_minori_r10_database.sql
-- ①, ② e ③ sono rossi. Tutto in transazione, ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated, service_role;

INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at) VALUES
  ('e1090000-0000-0000-0000-000000000001', 'negozio-salva@test.it', '{"role":"seller"}', now());
UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', store_name = 'Bottega Salva', store_address = 'Via Roma 1, Piacenza'
 WHERE id = 'e1090000-0000-0000-0000-000000000001';

INSERT INTO public.products (id, seller_id, name, price, stock, status) VALUES
  ('e1090000-0000-0000-0000-0000000000a1', 'e1090000-0000-0000-0000-000000000001', 'Felpa', 30, 5, 'available'),
  ('e1090000-0000-0000-0000-0000000000a2', 'e1090000-0000-0000-0000-000000000001', 'Sciarpa', 15, 5, 'draft'),
  ('e1090000-0000-0000-0000-0000000000a3', 'e1090000-0000-0000-0000-000000000001', 'Taglio', 20, 5, 'available');
-- La sciarpa è stata tolta dallo staff dopo una segnalazione accolta.
UPDATE public.products SET tolto_dallo_staff_at = now() - interval '1 day'
 WHERE id = 'e1090000-0000-0000-0000-0000000000a2';

CREATE FUNCTION pg_temp.salva(p_ruolo text, p_id uuid, p_patch jsonb) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE dettaglio text;
BEGIN
  IF p_ruolo = 'servizio' THEN
    SET LOCAL ROLE service_role;
  ELSE
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims', '{"sub":"e1090000-0000-0000-0000-000000000001","role":"authenticated"}', true);
  END IF;
  BEGIN
    PERFORM public.salva_prodotto_e_varianti(p_id, p_patch, NULL,
      '[{"label":"Unica","options":{"taglia":"unica"},"stock":3}]'::jsonb, NULL);
    RESET ROLE;
    RETURN 'salvato';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS dettaglio = PG_EXCEPTION_DETAIL;
    RESET ROLE;
    RETURN SQLERRM || coalesce(' (' || nullif(dettaglio, '') || ')', '');
  END;
END $$;

CREATE TEMP TABLE risposte ON COMMIT DROP AS
SELECT 1 AS n, pg_temp.salva('servizio', 'e1090000-0000-0000-0000-0000000000a1',
         '{"name":"Felpa blu","status":"available","tolto_dallo_staff_at":null}') AS r
UNION ALL
SELECT 2, pg_temp.salva('servizio', 'e1090000-0000-0000-0000-0000000000a2',
         '{"status":"available","tolto_dallo_staff_at":null}')
UNION ALL
SELECT 3, pg_temp.salva('negozio', 'e1090000-0000-0000-0000-0000000000a3',
         '{"tipo":"servizio","durata_minuti":45,"dove_servizio":"in_negozio"}');
GRANT ALL ON risposte TO anon, authenticated, service_role;

INSERT INTO esiti SELECT '① lo staff salva un prodotto in vendita con le varianti', r = 'salvato', r FROM risposte WHERE n = 1;
INSERT INTO esiti SELECT '① e il nome nuovo è scritto, con la variante', p.name = 'Felpa blu'
         AND (SELECT count(*) FROM public.product_variants v WHERE v.product_id = p.id) = 1,
       p.name || ' · varianti ' || (SELECT count(*) FROM public.product_variants v WHERE v.product_id = p.id)
  FROM public.products p WHERE p.id = 'e1090000-0000-0000-0000-0000000000a1';

INSERT INTO esiti SELECT '② lo staff rimette in vendita il prodotto tolto', r = 'salvato', r FROM risposte WHERE n = 2;
INSERT INTO esiti SELECT '② il segno è svuotato e il prodotto è in vendita',
       p.status = 'available' AND p.tolto_dallo_staff_at IS NULL,
       p.status || ' · segno ' || coalesce(p.tolto_dallo_staff_at::text, 'vuoto')
  FROM public.products p WHERE p.id = 'e1090000-0000-0000-0000-0000000000a2';

INSERT INTO esiti SELECT '③ il negozio salva un servizio con le varianti', r = 'salvato', r FROM risposte WHERE n = 3;
INSERT INTO esiti SELECT '③ tipo, durata e luogo sono scritti',
       p.tipo = 'servizio' AND p.durata_minuti = 45 AND p.dove_servizio = 'in_negozio',
       p.tipo || ' · ' || coalesce(p.durata_minuti::text, '—') || ' · ' || coalesce(p.dove_servizio, '—')
  FROM public.products p WHERE p.id = 'e1090000-0000-0000-0000-0000000000a3';

-- ④ ⑤ dopo: il negozio prova a fare quello che non può.
UPDATE public.products SET tolto_dallo_staff_at = now(), status = 'draft'
 WHERE id = 'e1090000-0000-0000-0000-0000000000a2';
INSERT INTO esiti
SELECT '④ il negozio non svuota il segno dello staff', r LIKE 'colonna_non_ammessa%', r
  FROM (SELECT pg_temp.salva('negozio', 'e1090000-0000-0000-0000-0000000000a2',
                             '{"tolto_dallo_staff_at":null}') AS r) t;
INSERT INTO esiti
SELECT '④ e il segno è ancora lì', tolto_dallo_staff_at IS NOT NULL, coalesce(tolto_dallo_staff_at::text, 'vuoto')
  FROM public.products WHERE id = 'e1090000-0000-0000-0000-0000000000a2';
INSERT INTO esiti
SELECT '⑤ il negozio non cambia il proprietario del prodotto', r LIKE 'colonna_non_ammessa%', r
  FROM (SELECT pg_temp.salva('negozio', 'e1090000-0000-0000-0000-0000000000a3',
                             '{"seller_id":"e1090000-0000-0000-0000-000000000001"}') AS r) t;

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
