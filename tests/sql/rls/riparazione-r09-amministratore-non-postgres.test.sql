-- =============================================================================
-- Le prove SQL danno lo stesso esito della CI anche con un amministratore del
-- database che non si chiama postgres
-- =============================================================================
-- In CI chi lancia le prove e' il ruolo postgres, e il grilletto del segno dello
-- staff sui prodotti (migrations/999k, prodotto_tolto_lo_rimette_lo_staff) lascia
-- scrivere il proprietario del database per nome: service_role, postgres,
-- supabase_admin. Con un superutente che si chiama in un altro modo (root, l'utente
-- del Mac) la stessa scrittura veniva fermata, e una prova verde in CI era rossa
-- solo sul computer. tests/sql/harness/apply.sh ora fa entrare ogni sessione del
-- database ricostruito come postgres.
--   ① la sessione che apre il database scrive il segno dello staff, come in CI;
--   ② e lo svuota;
--   ③ il negozio invece resta fermato dal grilletto: la regola non si allarga.
-- Senza la cura in apply.sh, lanciata da un superutente che non si chiama
-- postgres, ① e' rossa (e ② non prova niente: il segno non c'e'). Tutto in
-- transazione, ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated, service_role;

INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at) VALUES
  ('e9070000-0000-0000-0000-000000000001', 'negozio-amministratore@test.it', '{"role":"seller"}', now());
UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', store_name = 'Bottega Amministratore', store_address = 'Via Roma 2, Piacenza'
 WHERE id = 'e9070000-0000-0000-0000-000000000001';

INSERT INTO public.products (id, seller_id, name, price, stock, status) VALUES
  ('e9070000-0000-0000-0000-0000000000a1', 'e9070000-0000-0000-0000-000000000001', 'Cappello', 12, 4, 'draft');

-- Una scrittura sul segno, come la sessione che apre il database: 'scritto' o l'errore.
CREATE FUNCTION pg_temp.segno(p_valore timestamptz) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.products SET tolto_dallo_staff_at = p_valore
   WHERE id = 'e9070000-0000-0000-0000-0000000000a1';
  RETURN 'scritto';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE || ' ' || SQLERRM;
END $$;

INSERT INTO esiti
SELECT '① il proprietario del database scrive il segno dello staff', r = 'scritto', r || ' (come ' || current_user || ')'
  FROM (SELECT pg_temp.segno(now()) AS r) t;
INSERT INTO esiti
SELECT '① e il segno c''e''', tolto_dallo_staff_at IS NOT NULL, coalesce(tolto_dallo_staff_at::text, 'vuoto')
  FROM public.products WHERE id = 'e9070000-0000-0000-0000-0000000000a1';
INSERT INTO esiti
SELECT '② il proprietario del database lo svuota', r = 'scritto', r || ' (come ' || current_user || ')'
  FROM (SELECT pg_temp.segno(NULL) AS r) t;

-- ③ il negozio, dal browser, prova a scrivere il segno sul suo prodotto.
CREATE FUNCTION pg_temp.segno_dal_negozio() RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', '{"sub":"e9070000-0000-0000-0000-000000000001","role":"authenticated"}', true);
  BEGIN
    UPDATE public.products SET tolto_dallo_staff_at = now()
     WHERE id = 'e9070000-0000-0000-0000-0000000000a1';
    GET DIAGNOSTICS n = ROW_COUNT;
    RESET ROLE;
    RETURN 'scritto ' || n;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN SQLSTATE || ' ' || SQLERRM;
  END;
END $$;

INSERT INTO esiti
SELECT '③ il negozio non scrive il segno dello staff', r LIKE '42501 %' OR r = 'scritto 0', r
  FROM (SELECT pg_temp.segno_dal_negozio() AS r) t;
INSERT INTO esiti
SELECT '③ e il segno resta vuoto', tolto_dallo_staff_at IS NULL, coalesce(tolto_dallo_staff_at::text, 'vuoto')
  FROM public.products WHERE id = 'e9070000-0000-0000-0000-0000000000a1';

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
