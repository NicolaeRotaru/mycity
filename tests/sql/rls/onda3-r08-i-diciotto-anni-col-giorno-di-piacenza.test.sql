-- =============================================================================
-- R08-010 (onda 3) — I 18 anni si contano col giorno di Piacenza anche nel database
-- =============================================================================
--   tests/sql/harness/apply.sh mycity_test && psql -d mycity_test -f <questo file>
--
-- Il vincolo profiles_maggiore_eta (156) contava con CURRENT_DATE, cioè col giorno
-- del fuso della SESSIONE (su Supabase UTC); il modulo conta col giorno di Piacenza.
-- Qui la sessione si mette apposta in un fuso il cui giorno è diverso da quello di
-- Roma in questo momento (UTC+14 o UTC-12: a qualunque ora almeno uno dei due lo è):
--  ① chi compie 18 anni OGGI a Piacenza si salva (col vincolo vecchio, da una
--    sessione col giorno indietro, veniva rifiutato: è il difetto della voce);
--  ② chi li compie DOMANI a Piacenza è rifiutato (col vincolo vecchio, da una
--    sessione col giorno avanti, passava);
--  ③ il controllo vale qualunque sia il fuso: anche in UTC, come su Supabase.
-- Senza la migrazione onda3_R08_1 uno fra ① e ② è rosso. Tutto con ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('e8100000-0000-0000-0000-000000000001', 'fattorino-r08-eta@test.it', '{"role":"rider"}');

-- Il fuso della sessione con un giorno diverso da quello di Roma, adesso.
DO $$
DECLARE
  roma date := (now() AT TIME ZONE 'Europe/Rome')::date;
  fuso text;
BEGIN
  IF (now() AT TIME ZONE 'Etc/GMT-14')::date <> roma THEN
    fuso := 'Etc/GMT-14';
  ELSE
    fuso := 'Etc/GMT+12';
  END IF;
  PERFORM set_config('TimeZone', fuso, true);
  INSERT INTO esiti VALUES ('controprova: la sessione ha un giorno diverso da Piacenza', CURRENT_DATE <> roma,
                            'fuso ' || fuso || ', giorno sessione ' || CURRENT_DATE || ', giorno Piacenza ' || roma);
END $$;

-- ① Compie 18 anni oggi, a Piacenza.
DO $$
DECLARE nascita date := ((now() AT TIME ZONE 'Europe/Rome')::date - INTERVAL '18 years')::date;
BEGIN
  BEGIN
    UPDATE public.profiles SET legal_birth_date = nascita WHERE id = 'e8100000-0000-0000-0000-000000000001';
    INSERT INTO esiti VALUES ('chi compie 18 anni oggi a Piacenza si salva, in qualunque fuso', true,
                              'nato il ' || nascita || ', sessione ' || current_setting('TimeZone'));
  EXCEPTION WHEN check_violation THEN
    INSERT INTO esiti VALUES ('chi compie 18 anni oggi a Piacenza si salva, in qualunque fuso', false,
                              'rifiutato (nato il ' || nascita || ', sessione ' || current_setting('TimeZone') || '): ' || SQLERRM);
  END;
END $$;

-- ② Compie 18 anni domani, a Piacenza.
DO $$
DECLARE nascita date := ((now() AT TIME ZONE 'Europe/Rome')::date + 1 - INTERVAL '18 years')::date;
BEGIN
  BEGIN
    UPDATE public.profiles SET legal_birth_date = nascita WHERE id = 'e8100000-0000-0000-0000-000000000001';
    INSERT INTO esiti VALUES ('chi compie 18 anni domani a Piacenza è rifiutato, in qualunque fuso', false,
                              'accettato (nato il ' || nascita || ', sessione ' || current_setting('TimeZone') || ')');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO esiti VALUES ('chi compie 18 anni domani a Piacenza è rifiutato, in qualunque fuso', true, SQLERRM);
  END;
END $$;

-- ③ Lo stesso in UTC, il fuso delle sessioni di Supabase.
SET LOCAL TIME ZONE 'UTC';
DO $$
DECLARE
  oggi date := ((now() AT TIME ZONE 'Europe/Rome')::date - INTERVAL '18 years')::date;
  domani date := ((now() AT TIME ZONE 'Europe/Rome')::date + 1 - INTERVAL '18 years')::date;
  passa_oggi boolean := true;
  passa_domani boolean := true;
BEGIN
  BEGIN
    UPDATE public.profiles SET legal_birth_date = oggi WHERE id = 'e8100000-0000-0000-0000-000000000001';
  EXCEPTION WHEN check_violation THEN passa_oggi := false;
  END;
  BEGIN
    UPDATE public.profiles SET legal_birth_date = domani WHERE id = 'e8100000-0000-0000-0000-000000000001';
  EXCEPTION WHEN check_violation THEN passa_domani := false;
  END;
  INSERT INTO esiti VALUES ('in UTC: oggi sì, domani no', passa_oggi AND NOT passa_domani,
                            'oggi ' || passa_oggi || ', domani ' || passa_domani);
END $$;

-- La data vuota resta ammessa (un cliente non la scrive mai).
DO $$
BEGIN
  BEGIN
    UPDATE public.profiles SET legal_birth_date = NULL WHERE id = 'e8100000-0000-0000-0000-000000000001';
    INSERT INTO esiti VALUES ('la data di nascita vuota passa', true, '');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO esiti VALUES ('la data di nascita vuota passa', false, SQLERRM);
  END;
END $$;

INSERT INTO esiti
SELECT 'il vincolo è convalidato', convalidated, 'convalidated = ' || convalidated
  FROM pg_constraint WHERE conname = 'profiles_maggiore_eta' AND conrelid = 'public.profiles'::regclass;

DO $$
DECLARE r record; rossi int;
BEGIN
  FOR r IN SELECT * FROM esiti ORDER BY nome LOOP
    RAISE INFO '%  %  — %', CASE WHEN r.ok THEN 'ok  ' ELSE 'ROTTO' END, r.nome, r.dettaglio;
  END LOOP;
  SELECT count(*) INTO rossi FROM esiti WHERE ok IS NOT TRUE;
  IF rossi > 0 THEN
    RAISE EXCEPTION '% controlli su % sono rossi', rossi, (SELECT count(*) FROM esiti);
  END IF;
  RAISE INFO 'tutti verdi: % controlli', (SELECT count(*) FROM esiti);
END $$;

ROLLBACK;
