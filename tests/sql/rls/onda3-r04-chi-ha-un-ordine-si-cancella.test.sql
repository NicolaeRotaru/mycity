-- =============================================================================
-- onda3 R04-003 — Chi ha fatto anche un solo ordine riesce a cancellare l'account
-- =============================================================================
-- Gira dopo tests/sql/harness/apply.sh. Transazione con ROLLBACK finale.
--
-- In produzione l'account lo cancella il servizio di accesso di Supabase: scrive
-- come `supabase_auth_admin` e SENZA token nella sessione (auth.uid() e
-- auth.jwt() vuoti). La prova 31 cancellava con un token service_role scritto a
-- mano, e per questo restava verde mentre la cancellazione vera falliva per
-- chiunque avesse un ordine. Qui si cancella come in produzione.
--
-- Diventa rossa se si toglie il blocco «lo stacco» da enforce_order_update_rules
-- o da enforce_profile_update_rules
-- (migrations/onda3_R04_1_lo_stacco_alla_cancellazione_passa_i_guardiani.sql).
-- =============================================================================

BEGIN;

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT INSERT, SELECT ON esiti TO supabase_auth_admin, authenticated;

-- In Supabase auth.users e' di supabase_auth_admin: qui lo shim e' di postgres,
-- quindi gli diamo il permesso di cancellare (dentro la transazione, che si annulla).
GRANT USAGE ON SCHEMA auth TO supabase_auth_admin;
GRANT SELECT, DELETE ON auth.users TO supabase_auth_admin;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('a0000000-0000-4000-8000-00000000000a', 'maria.cliente@test.it',  '{"role":"buyer"}'),
  ('b0000000-0000-4000-8000-00000000000b', 'pane.negozio@test.it',   '{"role":"seller"}'),
  ('c0000000-0000-4000-8000-00000000000c', 'luca.fattorino@test.it', '{"role":"rider"}'),
  ('d0000000-0000-4000-8000-00000000000d', 'anna.amica@test.it',     '{"role":"buyer"}'),
  ('e0000000-0000-4000-8000-00000000000e', 'altro.cliente@test.it',  '{"role":"buyer"}');

-- Anna si e' iscritta con l'invito di Maria; il negozio l'ha approvato Maria (come staff, per la prova).
SET LOCAL mycity.allow_profile_write = '1';
UPDATE public.profiles SET referred_by = 'a0000000-0000-4000-8000-00000000000a'
 WHERE id = 'd0000000-0000-4000-8000-00000000000d';
UPDATE public.profiles SET approved_by = 'a0000000-0000-4000-8000-00000000000a'
 WHERE id = 'b0000000-0000-4000-8000-00000000000b';
RESET mycity.allow_profile_write;

-- Due ordini consegnati in contanti: Maria compra, Pane Quotidiano vende, Luca consegna e incassa.
INSERT INTO public.orders (id, user_id, seller_id, rider_id, cash_collected_by, total_price,
                           payment_status, payment_method, delivery_status)
VALUES
  ('0a000000-1111-4111-8111-000000000001', 'a0000000-0000-4000-8000-00000000000a',
   'b0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-00000000000c',
   'c0000000-0000-4000-8000-00000000000c', 24.50, 'PAID', 'cod', 'DELIVERED'),
  ('0a000000-1111-4111-8111-000000000002', 'e0000000-0000-4000-8000-00000000000e',
   'b0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-00000000000c',
   'c0000000-0000-4000-8000-00000000000c', 12.00, 'PAID', 'cod', 'DELIVERED');

-- =============================================================================
-- ① Le scritture che restano VIETATE (il blocco nuovo non apre porte)
-- =============================================================================
-- Il negozio, dal browser, non stacca il cliente dal proprio ordine.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-00000000000b","role":"authenticated"}';
DO $$
BEGIN
  UPDATE public.orders SET user_id = NULL WHERE id = '0a000000-1111-4111-8111-000000000002';
  INSERT INTO esiti VALUES ('dal browser il negozio non stacca il cliente da un ordine', false,
    'passato: il negozio ha tolto il cliente dal proprio ordine');
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO esiti VALUES ('dal browser il negozio non stacca il cliente da un ordine', true, 'respinto');
END $$;
-- Anna, dal browser, non si toglie l'invito di chi esiste ancora.
SET LOCAL request.jwt.claims = '{"sub":"d0000000-0000-4000-8000-00000000000d","role":"authenticated"}';
DO $$
BEGIN
  UPDATE public.profiles SET referred_by = NULL WHERE id = 'd0000000-0000-4000-8000-00000000000d';
  IF FOUND THEN
    INSERT INTO esiti VALUES ('dal browser non si stacca l invito di chi esiste ancora', false,
      'passato: il legame con chi ha invitato e sparito');
  ELSE
    INSERT INTO esiti VALUES ('dal browser non si stacca l invito di chi esiste ancora', true,
      'nessuna riga toccata');
  END IF;
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO esiti VALUES ('dal browser non si stacca l invito di chi esiste ancora', true, 'respinto');
END $$;
RESET ROLE;
RESET request.jwt.claims;

-- Fuori dal browser (una funzione del database, senza spia ne' token): staccare chi
-- esiste ancora resta vietato, e cosi' intestare l'ordine a un'altra persona.
DO $$
BEGIN
  BEGIN
    UPDATE public.orders SET seller_id = NULL WHERE id = '0a000000-1111-4111-8111-000000000002';
    INSERT INTO esiti VALUES ('senza token non si stacca un negozio che esiste', false, 'passato');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO esiti VALUES ('senza token non si stacca un negozio che esiste', true, 'respinto');
  END;
  BEGIN
    UPDATE public.orders SET user_id = 'd0000000-0000-4000-8000-00000000000d'
     WHERE id = '0a000000-1111-4111-8111-000000000002';
    INSERT INTO esiti VALUES ('senza token non si intesta un ordine a un altro cliente', false, 'passato');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO esiti VALUES ('senza token non si intesta un ordine a un altro cliente', true, 'respinto');
  END;
  BEGIN
    UPDATE public.orders SET user_id = NULL, total_price = 0.01
     WHERE id = '0a000000-1111-4111-8111-000000000002';
    INSERT INTO esiti VALUES ('lo stacco non si porta dietro altre colonne', false, 'passato');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO esiti VALUES ('lo stacco non si porta dietro altre colonne', true, 'respinto');
  END;
  BEGIN
    UPDATE public.profiles SET approved_by = NULL WHERE id = 'b0000000-0000-4000-8000-00000000000b';
    INSERT INTO esiti VALUES ('senza token non si stacca chi ha approvato e esiste', false, 'passato');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO esiti VALUES ('senza token non si stacca chi ha approvato e esiste', true, 'respinto');
  END;
END $$;

-- =============================================================================
-- ② La cancellazione vera: supabase_auth_admin, nessun token
-- =============================================================================
SET LOCAL ROLE supabase_auth_admin;

DO $$
DECLARE errore text;
BEGIN
  DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-00000000000a';
  INSERT INTO esiti VALUES ('il cliente con un ordine (che ha anche invitato e approvato) si cancella', true, 'DELETE riuscito');
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS errore = MESSAGE_TEXT;
  INSERT INTO esiti VALUES ('il cliente con un ordine (che ha anche invitato e approvato) si cancella', false, 'respinto: ' || errore);
END $$;

DO $$
DECLARE errore text;
BEGIN
  DELETE FROM auth.users WHERE id = 'b0000000-0000-4000-8000-00000000000b';
  INSERT INTO esiti VALUES ('il negozio con due ordini si cancella', true, 'DELETE riuscito');
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS errore = MESSAGE_TEXT;
  INSERT INTO esiti VALUES ('il negozio con due ordini si cancella', false, 'respinto: ' || errore);
END $$;

DO $$
DECLARE errore text;
BEGIN
  DELETE FROM auth.users WHERE id = 'c0000000-0000-4000-8000-00000000000c';
  INSERT INTO esiti VALUES ('il fattorino che ha consegnato e incassato si cancella', true, 'DELETE riuscito');
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS errore = MESSAGE_TEXT;
  INSERT INTO esiti VALUES ('il fattorino che ha consegnato e incassato si cancella', false, 'respinto: ' || errore);
END $$;

RESET ROLE;

-- =============================================================================
-- ③ Cosa resta: le righe dei conti, senza piu' le persone
-- =============================================================================
DO $$
DECLARE o1 record; o2 record; anna record; n int;
BEGIN
  SELECT * INTO o1 FROM public.orders WHERE id = '0a000000-1111-4111-8111-000000000001';
  SELECT * INTO o2 FROM public.orders WHERE id = '0a000000-1111-4111-8111-000000000002';

  INSERT INTO esiti VALUES ('gli ordini restano (scrittura contabile)',
    o1.id IS NOT NULL AND o2.id IS NOT NULL AND o1.total_price = 24.50 AND o2.total_price = 12.00,
    'importi intatti');
  INSERT INTO esiti VALUES ('i legami con le persone cancellate sono staccati',
    o1.user_id IS NULL AND o1.seller_id IS NULL AND o1.rider_id IS NULL AND o1.cash_collected_by IS NULL
      AND o2.seller_id IS NULL AND o2.rider_id IS NULL AND o2.cash_collected_by IS NULL,
    format('o1: user=%s seller=%s rider=%s cassa=%s', o1.user_id, o1.seller_id, o1.rider_id, o1.cash_collected_by));
  INSERT INTO esiti VALUES ('il cliente che non si e cancellato resta sul suo ordine',
    o2.user_id = 'e0000000-0000-4000-8000-00000000000e', coalesce(o2.user_id::text, 'staccato'));
  INSERT INTO esiti VALUES ('lo stato dell ordine non cambia',
    o1.delivery_status = 'DELIVERED' AND o1.payment_status = 'PAID', o1.delivery_status || '/' || o1.payment_status);

  SELECT * INTO anna FROM public.profiles WHERE id = 'd0000000-0000-4000-8000-00000000000d';
  INSERT INTO esiti VALUES ('chi era stato invitato resta, senza il legame con chi se n e andato',
    anna.id IS NOT NULL AND anna.referred_by IS NULL, coalesce(anna.referred_by::text, 'staccato'));

  SELECT count(*) INTO n FROM auth.users WHERE id IN (
    'a0000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000b',
    'c0000000-0000-4000-8000-00000000000c');
  INSERT INTO esiti VALUES ('i tre account non ci sono piu', n = 0, n || ' rimasti');
END $$;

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
