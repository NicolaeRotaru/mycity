-- =============================================================================
-- onda3 R17-002 — Il turno della cancellazione
-- =============================================================================
-- Gira dopo tests/sql/harness/apply.sh. Transazione con ROLLBACK finale.
--
-- Chi annulla mentre il giro notturno ha il turno del suo account non legge più «annullata» per un
-- account che sta sparendo: la richiesta non si azzera finché il turno è vivo (55006), né dalla rotta
-- (chiave di servizio) né dal browser. Il turno lo prende una scrittura sola e condizionata, lo stesso
-- UPDATE di lib/account/turno-della-cancellazione.ts.
--
-- Diventa rossa senza migrations/onda3_R17_1_il_turno_della_cancellazione_e_la_quarta_prova.sql.
-- =============================================================================

BEGIN;

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT INSERT, SELECT ON esiti TO authenticated, service_role;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('a1700000-0000-4000-8000-00000000000a', 'anna.annulla@test.it',   '{"role":"buyer"}'),
  ('b1700000-0000-4000-8000-00000000000b', 'pane.negozio@test.it',   '{"role":"seller"}'),
  ('c1700000-0000-4000-8000-00000000000c', 'luca.fattorino@test.it', '{"role":"rider"}');

-- Anna ha chiesto la cancellazione otto giorni fa: stanotte tocca a lei.
SET LOCAL mycity.allow_profile_write = '1';
UPDATE public.profiles SET deletion_requested_at = now() - interval '8 days'
 WHERE id = 'a1700000-0000-4000-8000-00000000000a';
RESET mycity.allow_profile_write;

-- Il turno: la stessa scrittura condizionata del giro (lib/account/turno-della-cancellazione.ts), sulla
-- richiesta che il giro ha letto nella lista (process_expired_deletions, che decide i 7 giorni).
CREATE TEMP TABLE turno (n int) ON COMMIT DROP;
CREATE TEMP TABLE lista (user_id uuid, deleted_at timestamptz) ON COMMIT DROP;
GRANT INSERT, SELECT, DELETE ON turno, lista TO service_role;

-- =============================================================================
-- ① Il giro prende il turno, e la richiesta non si annulla
-- =============================================================================
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims = '{"role":"service_role"}';

INSERT INTO lista SELECT * FROM public.process_expired_deletions();
INSERT INTO esiti SELECT 'la lista della notte porta la richiesta di Anna', count(*) = 1, count(*) || ' righe'
  FROM lista WHERE user_id = 'a1700000-0000-4000-8000-00000000000a';

WITH presi AS (
  UPDATE public.profiles SET deletion_processing_at = now()
   WHERE id = 'a1700000-0000-4000-8000-00000000000a'
     AND deletion_requested_at = (SELECT deleted_at FROM lista WHERE user_id = 'a1700000-0000-4000-8000-00000000000a')
     AND (deletion_processing_at IS NULL OR deletion_processing_at < now() - interval '15 minutes')
  RETURNING id
)
INSERT INTO turno SELECT count(*) FROM presi;
INSERT INTO esiti SELECT 'il giro prende il turno dell account scaduto', n = 1, n || ' righe' FROM turno;
DELETE FROM turno;

-- Un secondo giro, col turno ancora vivo, non lo prende.
WITH presi AS (
  UPDATE public.profiles SET deletion_processing_at = now()
   WHERE id = 'a1700000-0000-4000-8000-00000000000a'
     AND deletion_requested_at = (SELECT deleted_at FROM lista WHERE user_id = 'a1700000-0000-4000-8000-00000000000a')
     AND (deletion_processing_at IS NULL OR deletion_processing_at < now() - interval '15 minutes')
  RETURNING id
)
INSERT INTO turno SELECT count(*) FROM presi;
INSERT INTO esiti SELECT 'un altro giro non prende un turno vivo', n = 0, n || ' righe' FROM turno;
DELETE FROM turno;

-- La rotta di annullo (chiave di servizio) mentre il giro lavora: respinta con 55006.
DO $$
BEGIN
  UPDATE public.profiles SET deletion_requested_at = NULL WHERE id = 'a1700000-0000-4000-8000-00000000000a';
  INSERT INTO esiti VALUES ('la rotta non annulla una cancellazione in corso', false, 'passato: richiesta azzerata col turno vivo');
EXCEPTION WHEN SQLSTATE '55006' THEN
  INSERT INTO esiti VALUES ('la rotta non annulla una cancellazione in corso', true, 'respinto con 55006');
END $$;

RESET ROLE;

-- Anna dal browser, col suo gettone, mentre il giro lavora: respinta anche lei.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a1700000-0000-4000-8000-00000000000a","role":"authenticated"}';
DO $$
BEGIN
  UPDATE public.profiles SET deletion_requested_at = NULL WHERE id = 'a1700000-0000-4000-8000-00000000000a';
  IF FOUND THEN
    INSERT INTO esiti VALUES ('dal browser non si annulla una cancellazione in corso', false, 'passato: richiesta azzerata col turno vivo');
  ELSE
    INSERT INTO esiti VALUES ('dal browser non si annulla una cancellazione in corso', false, 'nessuna riga: la prova non ha visto il profilo');
  END IF;
EXCEPTION WHEN SQLSTATE '55006' THEN
  INSERT INTO esiti VALUES ('dal browser non si annulla una cancellazione in corso', true, 'respinto con 55006');
END $$;

-- Dal browser il turno non si scrive: è del server.
DO $$
BEGIN
  UPDATE public.profiles SET deletion_processing_at = NULL WHERE id = 'a1700000-0000-4000-8000-00000000000a';
  INSERT INTO esiti VALUES ('dal browser il turno non si tocca', false, 'passato: il turno tolto dal browser');
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO esiti VALUES ('dal browser il turno non si tocca', true, 'respinto');
END $$;
RESET ROLE;

-- =============================================================================
-- ② La cancellazione non va a termine: il giro lascia il turno, e l'annullo torna a passare
-- =============================================================================
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims = '{"role":"service_role"}';
UPDATE public.profiles SET deletion_processing_at = NULL
 WHERE id = 'a1700000-0000-4000-8000-00000000000a' AND deletion_processing_at = now();

DO $$
DECLARE r timestamptz;
BEGIN
  UPDATE public.profiles SET deletion_requested_at = NULL WHERE id = 'a1700000-0000-4000-8000-00000000000a';
  SELECT deletion_requested_at INTO r FROM public.profiles WHERE id = 'a1700000-0000-4000-8000-00000000000a';
  INSERT INTO esiti VALUES ('lasciato il turno, la richiesta si annulla', r IS NULL, coalesce(r::text, 'annullata'));
EXCEPTION WHEN SQLSTATE '55006' THEN
  INSERT INTO esiti VALUES ('lasciato il turno, la richiesta si annulla', false, 'respinto col turno lasciato');
END $$;

-- Annullata la richiesta, il giro (che aveva letto la lista prima) non prende più il turno.
WITH presi AS (
  UPDATE public.profiles SET deletion_processing_at = now()
   WHERE id = 'a1700000-0000-4000-8000-00000000000a'
     AND deletion_requested_at = (SELECT deleted_at FROM lista WHERE user_id = 'a1700000-0000-4000-8000-00000000000a')
     AND (deletion_processing_at IS NULL OR deletion_processing_at < now() - interval '15 minutes')
  RETURNING id
)
INSERT INTO turno SELECT count(*) FROM presi;
INSERT INTO esiti SELECT 'chi ha annullato non viene preso dal giro', n = 0, n || ' righe' FROM turno;
DELETE FROM turno;

-- Un turno che nessuno ha lasciato (la funzione fermata dalla piattaforma) scade: dopo 15 minuti si annulla.
RESET ROLE;
SET LOCAL mycity.allow_profile_write = '1';
UPDATE public.profiles
   SET deletion_requested_at = now() - interval '8 days', deletion_processing_at = now() - interval '20 minutes'
 WHERE id = 'a1700000-0000-4000-8000-00000000000a';
RESET mycity.allow_profile_write;
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims = '{"role":"service_role"}';
DO $$
DECLARE r timestamptz;
BEGIN
  UPDATE public.profiles SET deletion_requested_at = NULL WHERE id = 'a1700000-0000-4000-8000-00000000000a';
  SELECT deletion_requested_at INTO r FROM public.profiles WHERE id = 'a1700000-0000-4000-8000-00000000000a';
  INSERT INTO esiti VALUES ('un turno scaduto non blocca l annullo', r IS NULL, coalesce(r::text, 'annullata'));
EXCEPTION WHEN SQLSTATE '55006' THEN
  INSERT INTO esiti VALUES ('un turno scaduto non blocca l annullo', false, 'respinto con un turno di 20 minuti fa');
END $$;
RESET ROLE;

-- Senza turno l'annullo dal browser passa come prima.
SET LOCAL mycity.allow_profile_write = '1';
UPDATE public.profiles SET deletion_requested_at = now() - interval '2 days', deletion_processing_at = NULL
 WHERE id = 'a1700000-0000-4000-8000-00000000000a';
RESET mycity.allow_profile_write;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a1700000-0000-4000-8000-00000000000a","role":"authenticated"}';
DO $$
BEGIN
  UPDATE public.profiles SET deletion_requested_at = NULL WHERE id = 'a1700000-0000-4000-8000-00000000000a';
  INSERT INTO esiti VALUES ('senza turno l annullo dal browser passa', FOUND, CASE WHEN FOUND THEN 'annullata' ELSE 'nessuna riga' END);
EXCEPTION WHEN OTHERS THEN
  INSERT INTO esiti VALUES ('senza turno l annullo dal browser passa', false, SQLSTATE || ' ' || SQLERRM);
END $$;
RESET ROLE;

-- =============================================================================
-- Verdetto
-- =============================================================================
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
