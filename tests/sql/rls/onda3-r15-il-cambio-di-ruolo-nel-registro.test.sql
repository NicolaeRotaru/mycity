-- =============================================================================
-- R15-010 (onda 3) — Il cambio di ruolo di un utente resta nel registro delle azioni
-- =============================================================================
--   tests/sql/harness/apply.sh mycity_test && psql -d mycity_test -f <questo file>
--
-- Un amministratore, con la sua sessione (come il pannello Utenti dal browser):
--  ① promuove un cliente a negozio: nasce UNA riga in audit_logs, con lui come
--    autore e i due ruoli (senza la migrazione onda3_R15_1 le righe sono zero:
--    è il difetto della voce);
--  ② promuove il negozio ad amministratore: un'altra riga;
--  ③ la scrittura col ruolo di partenza vecchio (la pagina del secondo
--    amministratore) non cambia niente e non scrive niente;
--  ④ cambiare il telefono, o riscrivere lo stesso ruolo, non scrive niente;
--  ⑤ controprova: il client di servizio (nessuna persona dietro) non scrive.
-- Tutto con ROLLBACK.
-- =============================================================================

BEGIN;

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO authenticated;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('f1500000-0000-4000-8000-00000000000a', 'admin-r15@test.it', '{}'),
  ('f1500000-0000-4000-8000-00000000000b', 'cliente-r15@test.it', '{}');

SET LOCAL mycity.allow_profile_write = '1';
UPDATE public.profiles SET role = 'admin' WHERE id = 'f1500000-0000-4000-8000-00000000000a';
UPDATE public.profiles SET role = 'buyer' WHERE id = 'f1500000-0000-4000-8000-00000000000b';
RESET mycity.allow_profile_write;

INSERT INTO esiti
SELECT 'preparazione: il ruolo dell amministratore dato senza una persona dietro non è nel registro', count(*) = 0, count(*)::text
  FROM public.audit_logs WHERE action = 'user.role_change' AND target_id = 'f1500000-0000-4000-8000-00000000000a';

-- L'amministratore, con la sua sessione.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"f1500000-0000-4000-8000-00000000000a","role":"authenticated"}';

-- ① cliente → negozio, col ruolo di partenza che l'amministratore ha davanti.
WITH cambiati AS (
  UPDATE public.profiles SET role = 'seller'
   WHERE id = 'f1500000-0000-4000-8000-00000000000b' AND role = 'buyer'
  RETURNING id
)
INSERT INTO esiti SELECT '① la promozione a negozio si scrive', count(*) = 1, count(*)::text FROM cambiati;

-- ② negozio → amministratore.
UPDATE public.profiles SET role = 'admin'
 WHERE id = 'f1500000-0000-4000-8000-00000000000b' AND role = 'seller';

-- ③ il secondo amministratore aveva davanti «buyer»: la sua scrittura non trova la riga.
WITH cambiati AS (
  UPDATE public.profiles SET role = 'buyer', phone = '3330000000'
   WHERE id = 'f1500000-0000-4000-8000-00000000000b' AND role = 'buyer'
  RETURNING id
)
INSERT INTO esiti SELECT '③ col ruolo di partenza vecchio non si cambia niente', count(*) = 0, count(*)::text FROM cambiati;

-- ④ il telefono, e lo stesso ruolo riscritto.
UPDATE public.profiles SET phone = '3331112222' WHERE id = 'f1500000-0000-4000-8000-00000000000b';
UPDATE public.profiles SET role = 'admin' WHERE id = 'f1500000-0000-4000-8000-00000000000b';

RESET ROLE;
RESET request.jwt.claims;

-- ⑤ il client di servizio: nessuna persona dietro.
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims = '{"role":"service_role"}';
UPDATE public.profiles SET role = 'buyer' WHERE id = 'f1500000-0000-4000-8000-00000000000b';
RESET ROLE;
RESET request.jwt.claims;

INSERT INTO esiti
SELECT '① ② due cambi di ruolo, due righe nel registro (né il telefono, né lo stesso ruolo, né il client di servizio)',
       count(*) = 2, count(*)::text
  FROM public.audit_logs WHERE action = 'user.role_change' AND target_id = 'f1500000-0000-4000-8000-00000000000b';

INSERT INTO esiti
SELECT '① la riga dice chi, cosa e da quale ruolo a quale',
       count(*) = 1, string_agg(coalesce(actor_id::text, '∅') || ' ' || target_table || ' ' || metadata::text, ' | ')
  FROM public.audit_logs
 WHERE action = 'user.role_change' AND target_id = 'f1500000-0000-4000-8000-00000000000b'
   AND actor_id = 'f1500000-0000-4000-8000-00000000000a'
   AND target_table = 'profiles'
   AND metadata = '{"ruolo_prima":"buyer","ruolo_dopo":"seller"}'::jsonb;

INSERT INTO esiti
SELECT '② la promozione ad amministratore è nel registro',
       count(*) = 1, count(*)::text
  FROM public.audit_logs
 WHERE action = 'user.role_change' AND target_id = 'f1500000-0000-4000-8000-00000000000b'
   AND metadata = '{"ruolo_prima":"seller","ruolo_dopo":"admin"}'::jsonb;

INSERT INTO esiti
SELECT '③ il secondo amministratore non ha riscritto sopra il primo: il ruolo è «admin» fino al client di servizio',
       role = 'buyer' AND phone = '3331112222', role || ' ' || coalesce(phone, '∅')
  FROM public.profiles WHERE id = 'f1500000-0000-4000-8000-00000000000b';

INSERT INTO esiti
SELECT 'la funzione del registro c è e non si chiama da fuori',
       coalesce(NOT has_function_privilege('authenticated', to_regprocedure('public.registra_cambio_di_ruolo()'), 'EXECUTE'), false),
       'authenticated EXECUTE = ' || coalesce(has_function_privilege('authenticated', to_regprocedure('public.registra_cambio_di_ruolo()'), 'EXECUTE')::text, 'funzione assente');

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
