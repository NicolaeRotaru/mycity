-- =============================================================================
-- R10-003 — Un accesso retrodatato non si scarta per colpa di uno più recente
-- =============================================================================
-- Il freno degli accessi doppi (926) confrontava la distanza col segno: una riga
-- scritta con un created_at vecchio (importazione, ricostruzione del registro)
-- si buttava se la persona aveva un accesso più recente. Qui le righe si scrivono
-- come le scrive la rotta (ruolo service_role), ma con l'ora indicata:
--   ① tre giorni fa, senza sessione, con un accesso di adesso senza sessione: si scrive;
--   ② due ore fa nella stessa scheda di un accesso di adesso: si scrive;
--   ③ due copie dello stesso accesso di tre giorni fa (20 secondi l'una dall'altra,
--     scritte in tutti e due gli ordini): una riga sola, il freno vale anche lì;
--   ④ stessa scheda, 10 minuti PRIMA di un accesso già scritto: è la seconda copia;
--   ⑤ la rotta (adesso, come sempre): un doppione di adesso si scarta ancora.
-- Senza la sezione R10-003 di migrations/onda3_R10_1_minori_r10_database.sql
-- ① e ② sono rossi. Tutto in transazione, ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO service_role;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('e1030000-0000-0000-0000-00000000000a', 'r10-acc-a@test.it', '{"role":"buyer"}'),
  ('e1030000-0000-0000-0000-00000000000b', 'r10-acc-b@test.it', '{"role":"buyer"}'),
  ('e1030000-0000-0000-0000-00000000000c', 'r10-acc-c@test.it', '{"role":"buyer"}'),
  ('e1030000-0000-0000-0000-00000000000d', 'r10-acc-d@test.it', '{"role":"buyer"}'),
  ('e1030000-0000-0000-0000-00000000000e', 'r10-acc-e@test.it', '{"role":"buyer"}'),
  ('e1030000-0000-0000-0000-00000000000f', 'r10-acc-f@test.it', '{"role":"buyer"}');

RESET mycity.allow_profile_write;

-- Un segnale di accesso scritto come lo scrive la rotta (service_role), all'ora data.
CREATE FUNCTION pg_temp.accesso(p_chi uuid, p_sessione text, p_quando timestamptz) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  SET LOCAL ROLE service_role;
  INSERT INTO public.activity_events (category, event_type, summary, actor_id, user_id, session_id, created_at)
  VALUES ('auth', 'login', 'Accesso effettuato', p_chi, p_chi, p_sessione, p_quando);
  RESET ROLE;
END $$;

CREATE FUNCTION pg_temp.accessi(p_chi uuid) RETURNS int
LANGUAGE sql AS $$
  SELECT count(*)::int FROM public.activity_events WHERE user_id = p_chi AND event_type = 'login';
$$;

-- ① tre giorni fa senza sessione, dopo un accesso di adesso senza sessione
SELECT pg_temp.accesso('e1030000-0000-0000-0000-00000000000a', NULL, now());
SELECT pg_temp.accesso('e1030000-0000-0000-0000-00000000000a', NULL, now() - interval '3 days');
INSERT INTO esiti SELECT '① l accesso di tre giorni fa si scrive anche se ce n è uno di adesso',
  pg_temp.accessi('e1030000-0000-0000-0000-00000000000a') = 2,
  pg_temp.accessi('e1030000-0000-0000-0000-00000000000a') || ' righe (attese 2)';

-- ② due ore fa nella stessa scheda di un accesso di adesso
SELECT pg_temp.accesso('e1030000-0000-0000-0000-00000000000b', 'scheda-b', now());
SELECT pg_temp.accesso('e1030000-0000-0000-0000-00000000000b', 'scheda-b', now() - interval '2 hours');
INSERT INTO esiti SELECT '② l accesso di due ore fa nella stessa scheda si scrive',
  pg_temp.accessi('e1030000-0000-0000-0000-00000000000b') = 2,
  pg_temp.accessi('e1030000-0000-0000-0000-00000000000b') || ' righe (attese 2)';

-- ③ due copie dello stesso accesso di tre giorni fa, nei due ordini
SELECT pg_temp.accesso('e1030000-0000-0000-0000-00000000000c', NULL, now());
SELECT pg_temp.accesso('e1030000-0000-0000-0000-00000000000c', NULL, now() - interval '3 days');
SELECT pg_temp.accesso('e1030000-0000-0000-0000-00000000000c', NULL, now() - interval '3 days' + interval '20 seconds');
SELECT pg_temp.accesso('e1030000-0000-0000-0000-00000000000d', NULL, now() - interval '3 days' + interval '20 seconds');
SELECT pg_temp.accesso('e1030000-0000-0000-0000-00000000000d', NULL, now() - interval '3 days');
INSERT INTO esiti SELECT '③ due copie dello stesso accesso vecchio fanno una riga (nei due ordini)',
  pg_temp.accessi('e1030000-0000-0000-0000-00000000000c') = 2
    AND pg_temp.accessi('e1030000-0000-0000-0000-00000000000d') = 1,
  pg_temp.accessi('e1030000-0000-0000-0000-00000000000c') || ' e '
    || pg_temp.accessi('e1030000-0000-0000-0000-00000000000d') || ' righe (attese 2 e 1)';

-- ④ stessa scheda, dieci minuti prima di un accesso già scritto
SELECT pg_temp.accesso('e1030000-0000-0000-0000-00000000000e', 'scheda-e', now() - interval '1 day');
SELECT pg_temp.accesso('e1030000-0000-0000-0000-00000000000e', 'scheda-e', now() - interval '1 day' - interval '10 minutes');
INSERT INTO esiti SELECT '④ nella stessa scheda, dieci minuti prima, è la seconda copia',
  pg_temp.accessi('e1030000-0000-0000-0000-00000000000e') = 1,
  pg_temp.accessi('e1030000-0000-0000-0000-00000000000e') || ' righe (attesa 1)';

-- ⑤ la rotta, adesso: il doppione di adesso si scarta come prima
SELECT pg_temp.accesso('e1030000-0000-0000-0000-00000000000f', 'scheda-f', now());
SELECT pg_temp.accesso('e1030000-0000-0000-0000-00000000000f', NULL, now());
SELECT pg_temp.accesso('e1030000-0000-0000-0000-00000000000f', 'scheda-f', now());
INSERT INTO esiti SELECT '⑤ i doppioni di adesso si scartano come prima',
  pg_temp.accessi('e1030000-0000-0000-0000-00000000000f') = 1,
  pg_temp.accessi('e1030000-0000-0000-0000-00000000000f') || ' righe (attesa 1)';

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
