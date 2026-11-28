-- =============================================================================
-- Onda 3 (R09-010) — La scadenza del documento d'identità ha la sua colonna
-- =============================================================================
--   tests/sql/harness/apply.sh mycity_test && psql -d mycity_test -f <questo file>
--   ① profiles.kyc_id_doc_expires_on esiste ed è una data, come le scadenze di patente e polizza;
--   ② parte vuota per chi c'è già: nessun dato cambia;
--   ③ il fattorino non la scrive dal browser (la scrive solo il server);
--   ④ il fattorino scrive ancora dal browser la scadenza della patente (niente di più stretto di prima);
--   ⑤ la chiave di servizio la scrive.
-- Senza la parte ③ della migrazione onda3_R09_1 il file si ferma al ① (la colonna non c'è).
-- =============================================================================

BEGIN;
SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated, service_role;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('e9092000-0000-0000-0000-000000000001', 'fattorino-r09-doc@test.it', '{"role":"rider"}');
RESET mycity.allow_profile_write;

INSERT INTO esiti SELECT '1 la colonna della scadenza del documento esiste ed è una data',
  string_agg(column_name || ':' || data_type, ', ' ORDER BY column_name) = 'kyc_id_doc_expires_on:date, rider_insurance_expires_on:date, rider_license_expires_on:date',
  string_agg(column_name || ':' || data_type, ', ' ORDER BY column_name)
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'profiles'
   AND column_name IN ('kyc_id_doc_expires_on', 'rider_license_expires_on', 'rider_insurance_expires_on');

INSERT INTO esiti SELECT '2 parte vuota', kyc_id_doc_expires_on IS NULL, coalesce(kyc_id_doc_expires_on::text, 'vuota')
  FROM public.profiles WHERE id = 'e9092000-0000-0000-0000-000000000001';

CREATE FUNCTION pg_temp.scrivi(colonna text, valore date) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  EXECUTE format('UPDATE public.profiles SET %I = %L WHERE id = %L', colonna, valore, 'e9092000-0000-0000-0000-000000000001');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
EXCEPTION WHEN insufficient_privilege THEN RETURN -1;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.scrivi(text, date) TO authenticated, service_role;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"e9092000-0000-0000-0000-000000000001","role":"authenticated"}';
INSERT INTO esiti SELECT '3 il fattorino non la scrive dal browser', n = -1, 'righe: ' || n
  FROM pg_temp.scrivi('kyc_id_doc_expires_on', '2030-01-31') AS n;
INSERT INTO esiti SELECT '4 la scadenza della patente si scrive ancora dal browser', n = 1, 'righe: ' || n
  FROM pg_temp.scrivi('rider_license_expires_on', '2031-05-01') AS n;
RESET ROLE;

SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims = '{"role":"service_role"}';
INSERT INTO esiti SELECT '5 la chiave di servizio la scrive', n = 1, 'righe: ' || n
  FROM pg_temp.scrivi('kyc_id_doc_expires_on', '2030-01-31') AS n;
RESET ROLE;

DO $$
DECLARE r record; rossi int;
BEGIN
  FOR r IN SELECT * FROM esiti ORDER BY nome LOOP
    RAISE INFO '%  %  — %', CASE WHEN r.ok THEN 'ok  ' ELSE 'ROTTO' END, r.nome, r.dettaglio;
  END LOOP;
  SELECT count(*) INTO rossi FROM esiti WHERE ok IS NOT TRUE;
  IF rossi > 0 OR (SELECT count(*) FROM esiti) <> 5 THEN
    RAISE EXCEPTION '% controlli su % sono rossi (onda3 R09-010)', rossi, (SELECT count(*) FROM esiti);
  END IF;
  RAISE INFO 'onda3 R09-010: % controlli verdi', (SELECT count(*) FROM esiti);
END $$;
ROLLBACK;
