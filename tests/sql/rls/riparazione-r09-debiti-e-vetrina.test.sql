-- =============================================================================
-- I debiti dei negozi e la vetrina col sì o no a MyCity, sul database vero
-- =============================================================================
-- Le due regole nuove (migrations/999zl righe 44-55, migrations/999zm righe 44-67)
-- erano provate solo con un database finto in memoria o leggendo il testo dell'SQL.
-- Qui girano sullo schema ricostruito da tutte le migrazioni.
--
-- A. I debiti (999zl): il negozio legge solo i suoi, l'amministratore tutti,
--    l'anonimo niente; dal browser nessuno scrive, cambia o cancella un debito
--    (saldato_il compreso); il server con la chiave di servizio sì.
-- B. La vetrina (999zm, negozio_in_vetrina): la tavola di su_mycity (vuoto, sì,
--    no) per visibile_senza_abbonamento (no, sì), senza abbonamento: sei casi;
--    più due con un abbonamento in corso. «No, solo i servizi» non va mai in
--    vetrina, «sì» ci va anche senza abbonamento, «vuoto» segue la regola di prima.
-- Se una migrazione futura ricopia negozio_in_vetrina dalla 999zi, o allarga la
-- lettura dei debiti, questi controlli diventano rossi. Tutto in transazione,
-- ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated, service_role;

-- ── Le persone ──────────────────────────────────────────────────────────────
--   …01 negozio uno · …02 negozio due · …03 cliente · …04 amministratore
--   …11-…18 i negozi della tavola della vetrina
INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at)
SELECT v.id::uuid, v.email, v.meta::jsonb, now()
  FROM (VALUES
    ('e9080000-0000-0000-0000-000000000001', 'debiti-uno@test.it',   '{"role":"seller"}'),
    ('e9080000-0000-0000-0000-000000000002', 'debiti-due@test.it',   '{"role":"seller"}'),
    ('e9080000-0000-0000-0000-000000000003', 'debiti-cliente@test.it', '{"role":"buyer"}'),
    ('e9080000-0000-0000-0000-000000000004', 'debiti-staff@test.it', '{"role":"buyer"}'),
    ('e9080000-0000-0000-0000-000000000011', 'vetrina-11@test.it', '{"role":"seller"}'),
    ('e9080000-0000-0000-0000-000000000012', 'vetrina-12@test.it', '{"role":"seller"}'),
    ('e9080000-0000-0000-0000-000000000013', 'vetrina-13@test.it', '{"role":"seller"}'),
    ('e9080000-0000-0000-0000-000000000014', 'vetrina-14@test.it', '{"role":"seller"}'),
    ('e9080000-0000-0000-0000-000000000015', 'vetrina-15@test.it', '{"role":"seller"}'),
    ('e9080000-0000-0000-0000-000000000016', 'vetrina-16@test.it', '{"role":"seller"}'),
    ('e9080000-0000-0000-0000-000000000017', 'vetrina-17@test.it', '{"role":"seller"}'),
    ('e9080000-0000-0000-0000-000000000018', 'vetrina-18@test.it', '{"role":"seller"}')
  ) AS v(id, email, meta);

UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', store_name = 'Bottega ' || right(id::text, 2)
 WHERE id::text LIKE 'e9080000-0000-0000-0000-0000000000_%'
   AND id NOT IN ('e9080000-0000-0000-0000-000000000003', 'e9080000-0000-0000-0000-000000000004');
UPDATE public.profiles SET role = 'admin' WHERE id = 'e9080000-0000-0000-0000-000000000004';

-- ═════════════════════════════════════════════════════════════════════════════
-- A. I debiti dei negozi (999zl)
-- ═════════════════════════════════════════════════════════════════════════════
SET LOCAL mycity.allow_order_write = '1';
INSERT INTO public.orders (id, user_id, seller_id, total_price, payment_status, delivery_status)
VALUES ('e9080000-0000-0000-0000-0000000000c1', 'e9080000-0000-0000-0000-000000000003',
        'e9080000-0000-0000-0000-000000000001', 20.00, 'PAID', 'NEW'),
       ('e9080000-0000-0000-0000-0000000000c2', 'e9080000-0000-0000-0000-000000000003',
        'e9080000-0000-0000-0000-000000000002', 30.00, 'PAID', 'NEW');
RESET mycity.allow_order_write;

-- Il server (chiave di servizio) scrive un debito per negozio, come refundOrder.
CREATE FUNCTION pg_temp.come(p_ruolo text, p_sub text, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE format('SET LOCAL ROLE %I', p_ruolo);
  IF p_sub IS NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('role', p_ruolo)::text, true);
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', p_ruolo)::text, true);
  END IF;
  BEGIN
    IF p_sql ~* '^\s*select' THEN
      EXECUTE p_sql INTO n;
      RESET ROLE;
      PERFORM set_config('request.jwt.claims', '', true);
      RETURN 'letti ' || n;
    END IF;
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN 'scritti ' || n;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN SQLSTATE || ' ' || SQLERRM;
  END;
END $$;

INSERT INTO esiti
SELECT 'A1 il server scrive il debito del negozio uno', r = 'scritti 1', r
  FROM (SELECT pg_temp.come('service_role', NULL, $q$
    INSERT INTO public.debiti_dei_negozi (seller_id, order_id, chiave, importo_cents, motivo)
    VALUES ('e9080000-0000-0000-0000-000000000001', 'e9080000-0000-0000-0000-0000000000c1', 'reso-1', 1500, 'reso dopo il bonifico')
  $q$) AS r) t;
INSERT INTO esiti
SELECT 'A1 e quello del negozio due', r = 'scritti 1', r
  FROM (SELECT pg_temp.come('service_role', NULL, $q$
    INSERT INTO public.debiti_dei_negozi (seller_id, order_id, chiave, importo_cents, motivo)
    VALUES ('e9080000-0000-0000-0000-000000000002', 'e9080000-0000-0000-0000-0000000000c2', 'reso-2', 2500, 'reclamo dopo il bonifico')
  $q$) AS r) t;

INSERT INTO esiti
SELECT 'A2 il negozio uno legge il suo debito e basta', r = 'letti 1', r
  FROM (SELECT pg_temp.come('authenticated', 'e9080000-0000-0000-0000-000000000001', $q$
    SELECT count(*) FROM public.debiti_dei_negozi WHERE seller_id::text LIKE 'e9080000-%'
  $q$) AS r) t;
INSERT INTO esiti
SELECT 'A3 il negozio due non legge i debiti del negozio uno', r = 'letti 0', r
  FROM (SELECT pg_temp.come('authenticated', 'e9080000-0000-0000-0000-000000000002', $q$
    SELECT count(*) FROM public.debiti_dei_negozi WHERE seller_id = 'e9080000-0000-0000-0000-000000000001'
  $q$) AS r) t;
INSERT INTO esiti
SELECT 'A4 il cliente non legge nessun debito', r = 'letti 0', r
  FROM (SELECT pg_temp.come('authenticated', 'e9080000-0000-0000-0000-000000000003', $q$
    SELECT count(*) FROM public.debiti_dei_negozi
  $q$) AS r) t;
INSERT INTO esiti
SELECT 'A5 l''amministratore li legge tutti e due', r = 'letti 2', r
  FROM (SELECT pg_temp.come('authenticated', 'e9080000-0000-0000-0000-000000000004', $q$
    SELECT count(*) FROM public.debiti_dei_negozi WHERE seller_id::text LIKE 'e9080000-%'
  $q$) AS r) t;
INSERT INTO esiti
SELECT 'A6 l''anonimo viene rifiutato', r LIKE '42501 %', r
  FROM (SELECT pg_temp.come('anon', NULL, $q$
    SELECT count(*) FROM public.debiti_dei_negozi
  $q$) AS r) t;
INSERT INTO esiti
SELECT 'A7 il negozio non segna saldato il suo debito', r LIKE '42501 %', r
  FROM (SELECT pg_temp.come('authenticated', 'e9080000-0000-0000-0000-000000000001', $q$
    UPDATE public.debiti_dei_negozi SET saldato_il = now() WHERE seller_id = 'e9080000-0000-0000-0000-000000000001'
  $q$) AS r) t;
INSERT INTO esiti
SELECT 'A8 il negozio non si scrive un debito', r LIKE '42501 %', r
  FROM (SELECT pg_temp.come('authenticated', 'e9080000-0000-0000-0000-000000000001', $q$
    INSERT INTO public.debiti_dei_negozi (seller_id, order_id, chiave, importo_cents, motivo)
    VALUES ('e9080000-0000-0000-0000-000000000001', 'e9080000-0000-0000-0000-0000000000c1', 'finto', 1, 'finto')
  $q$) AS r) t;
INSERT INTO esiti
SELECT 'A9 il negozio non cancella il suo debito', r LIKE '42501 %', r
  FROM (SELECT pg_temp.come('authenticated', 'e9080000-0000-0000-0000-000000000001', $q$
    DELETE FROM public.debiti_dei_negozi WHERE seller_id = 'e9080000-0000-0000-0000-000000000001'
  $q$) AS r) t;
INSERT INTO esiti
SELECT 'A10 e il debito resta aperto', count(*) = 1, count(*) || ' aperti'
  FROM public.debiti_dei_negozi
 WHERE seller_id = 'e9080000-0000-0000-0000-000000000001' AND saldato_il IS NULL;

-- ═════════════════════════════════════════════════════════════════════════════
-- B. La vetrina col sì o no a MyCity (999zm)
-- ═════════════════════════════════════════════════════════════════════════════
--   negozio  su_mycity  visibile_senza_abbonamento  abbonamento  in vetrina
--     11      vuoto        no                         no            no
--     12      vuoto        sì                         no            sì
--     13      sì           no                         no            sì
--     14      sì           sì                         no            sì
--     15      no           no                         no            no
--     16      no           sì                         no            no
--     17      no           no                         active        no
--     18      vuoto        no                         past_due      sì
UPDATE public.profiles p
   SET su_mycity = v.su, visibile_senza_abbonamento = v.vis
  FROM (VALUES
    ('e9080000-0000-0000-0000-000000000011'::uuid, NULL::boolean, false),
    ('e9080000-0000-0000-0000-000000000012', NULL, true),
    ('e9080000-0000-0000-0000-000000000013', true,  false),
    ('e9080000-0000-0000-0000-000000000014', true,  true),
    ('e9080000-0000-0000-0000-000000000015', false, false),
    ('e9080000-0000-0000-0000-000000000016', false, true),
    ('e9080000-0000-0000-0000-000000000017', false, false),
    ('e9080000-0000-0000-0000-000000000018', NULL,  false)
  ) AS v(id, su, vis)
 WHERE p.id = v.id;

INSERT INTO public.abbonamenti_servizi (seller_id, fascia, canone_centesimi, stripe_subscription_id, stato)
VALUES ('e9080000-0000-0000-0000-000000000017', 'base', 2900, 'sub_prova_r09_17', 'active'),
       ('e9080000-0000-0000-0000-000000000018', 'business', 4900, 'sub_prova_r09_18', 'past_due');

INSERT INTO esiti
SELECT format('B%s su_mycity %s, visibile_senza_abbonamento %s%s: in vetrina %s',
              right(v.id::text, 2), coalesce(v.su::text, 'vuoto'), v.vis,
              CASE WHEN v.abb IS NULL THEN '' ELSE ', abbonamento ' || v.abb END, v.atteso),
       public.negozio_in_vetrina(v.id) IS NOT DISTINCT FROM v.atteso,
       'risponde ' || coalesce(public.negozio_in_vetrina(v.id)::text, 'vuoto')
  FROM (VALUES
    ('e9080000-0000-0000-0000-000000000011'::uuid, NULL::boolean, false, NULL::text, false),
    ('e9080000-0000-0000-0000-000000000012', NULL,  true,  NULL, true),
    ('e9080000-0000-0000-0000-000000000013', true,  false, NULL, true),
    ('e9080000-0000-0000-0000-000000000014', true,  true,  NULL, true),
    ('e9080000-0000-0000-0000-000000000015', false, false, NULL, false),
    ('e9080000-0000-0000-0000-000000000016', false, true,  NULL, false),
    ('e9080000-0000-0000-0000-000000000017', false, false, 'active', false),
    ('e9080000-0000-0000-0000-000000000018', NULL,  false, 'past_due', true)
  ) AS v(id, su, vis, abb, atteso);

DO $$
DECLARE r record; rossi int;
BEGIN
  FOR r IN SELECT * FROM esiti ORDER BY nome LOOP
    RAISE INFO '%  %  — %', CASE WHEN r.ok THEN 'ok  ' ELSE 'ROTTO' END, r.nome, r.dettaglio;
  END LOOP;
  SELECT count(*) INTO rossi FROM esiti WHERE ok IS NOT TRUE;
  IF rossi > 0 OR (SELECT count(*) FROM esiti) < 19 THEN
    RAISE EXCEPTION '% controlli rossi in questo file (su %)', rossi, (SELECT count(*) FROM esiti);
  END IF;
END $$;

ROLLBACK;
