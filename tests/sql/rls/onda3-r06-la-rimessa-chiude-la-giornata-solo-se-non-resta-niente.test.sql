-- =============================================================================
-- Onda 3 · R06-011 — Confermare la rimessa di un ordine non chiude la giornata se un altro incasso
-- dello stesso giorno resta in attesa
-- =============================================================================
-- Gira contro un database ricostruito dalle migrazioni vere:
--   tests/sql/harness/apply.sh mycity_test
--   psql -d mycity_test -f tests/sql/rls/onda3-r06-la-rimessa-chiude-la-giornata-solo-se-non-resta-niente.test.sql
--
-- Il fattorino oggi ha due consegne in contanti, A e B, tutte e due con l'incasso registrato.
-- L'amministratore apre la pagina delle rimesse quando c'è solo A, la conta e preme «Conferma»: A
-- diventa pagabile, B resta in attesa. Prima la funzione scriveva lo stesso `remitted_at` sulla
-- giornata: per il registro i contanti di B non c'erano più (la guardia della cancellazione e il
-- sorvegliante leggono lì). Con onda3_R06_1 la giornata resta aperta finché c'è B; la conferma di B
-- la chiude. Senza la migrazione la prova è ROSSA sul primo controllo della giornata.
-- Tutto in transazione, ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';
SET LOCAL mycity.allow_order_write   = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('d3060000-0000-0000-0000-000000000001', 'fornaio-o3r06@test.it',   '{"role":"seller"}'),
  ('d3060000-0000-0000-0000-000000000002', 'fattorino-o3r06@test.it', '{"role":"rider"}'),
  ('d3060000-0000-0000-0000-000000000003', 'cliente-o3r06@test.it',   '{"role":"buyer"}'),
  ('d3060000-0000-0000-0000-000000000004', 'capo-o3r06@test.it',      '{"role":"admin"}');

UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', store_name = 'Forno di prova',
       store_address = 'Via Roma 1, Piacenza'
 WHERE id = 'd3060000-0000-0000-0000-000000000001';
UPDATE public.profiles SET is_approved = true, approval_status = 'approved'
 WHERE id IN ('d3060000-0000-0000-0000-000000000002', 'd3060000-0000-0000-0000-000000000003');
UPDATE public.profiles SET role = 'admin' WHERE id = 'd3060000-0000-0000-0000-000000000004';

INSERT INTO public.orders (
  id, user_id, seller_id, rider_id, total_price, gross_total_cents, payment_method, payment_status,
  delivery_status, delivered_at, cash_confirmed_at, cash_collected_cents, pickup_in_store, payout_status,
  seller_payout_cents, rider_fee_cents,
  delivery_full_name, delivery_phone, delivery_address, delivery_city, delivery_zip
) VALUES
(
  'd3060000-0000-0000-0000-0000000000a1',
  'd3060000-0000-0000-0000-000000000003', 'd3060000-0000-0000-0000-000000000001',
  'd3060000-0000-0000-0000-000000000002',
  25.00, 2500, 'cod', 'PAID', 'DELIVERED', now(), now(), 2200, false, 'AWAITING_REMITTANCE', 2250, 300,
  'Cliente di prova', '3330000000', 'Via Verdi 10', 'Piacenza', '29121'
),
(
  'd3060000-0000-0000-0000-0000000000b2',
  'd3060000-0000-0000-0000-000000000003', 'd3060000-0000-0000-0000-000000000001',
  'd3060000-0000-0000-0000-000000000002',
  40.00, 4000, 'cod', 'PAID', 'DELIVERED', now(), now(), 3700, false, 'AWAITING_REMITTANCE', 3600, 300,
  'Cliente di prova', '3330000000', 'Via Verdi 10', 'Piacenza', '29121'
);
SET LOCAL mycity.allow_order_write = '';

-- La riga della giornata, come la scrive la quadratura della sera: 59 € incassati, non ancora versati.
INSERT INTO public.cod_reconciliations (rider_id, for_date, expected_cents, collected_cents, status)
SELECT 'd3060000-0000-0000-0000-000000000002', (now() AT TIME ZONE 'Europe/Rome')::date, 5900, 5900, 'OK';

-- ① La conferma con l'elenco che l'amministratore vedeva: solo A.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"d3060000-0000-0000-0000-000000000004","role":"authenticated"}';
DO $$
DECLARE esito jsonb; giorno date;
BEGIN
  SELECT (delivered_at AT TIME ZONE 'Europe/Rome')::date INTO giorno
    FROM public.orders WHERE id = 'd3060000-0000-0000-0000-0000000000a1';
  esito := public.confirm_cod_remittance('d3060000-0000-0000-0000-000000000002'::uuid, giorno,
                                         ARRAY['d3060000-0000-0000-0000-0000000000a1']::uuid[]);
  INSERT INTO esiti VALUES ('1 · la conferma rilascia solo A', (esito->>'rilasciati')::int = 1, esito::text);
END $$;
RESET ROLE;

INSERT INTO esiti
SELECT '2 · con B ancora in attesa la giornata NON risulta versata',
       NOT EXISTS (
         SELECT 1 FROM public.cod_reconciliations r
          WHERE r.rider_id = 'd3060000-0000-0000-0000-000000000002'
            AND r.remitted_at IS NOT NULL),
       coalesce((SELECT string_agg(r.for_date::text || ' remitted_at=' || coalesce(r.remitted_at::text, 'vuoto'), '; ')
                   FROM public.cod_reconciliations r
                  WHERE r.rider_id = 'd3060000-0000-0000-0000-000000000002'), 'nessuna riga');

INSERT INTO esiti
SELECT '3 · B resta in attesa di rimessa', o.payout_status = 'AWAITING_REMITTANCE', o.payout_status
  FROM public.orders o WHERE o.id = 'd3060000-0000-0000-0000-0000000000b2';

-- ④ La conferma di B: non resta niente, la giornata si chiude (anche con la forma per giorno).
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"d3060000-0000-0000-0000-000000000004","role":"authenticated"}';
DO $$
DECLARE esito jsonb; giorno date;
BEGIN
  SELECT (delivered_at AT TIME ZONE 'Europe/Rome')::date INTO giorno
    FROM public.orders WHERE id = 'd3060000-0000-0000-0000-0000000000b2';
  esito := public.confirm_cod_remittance('d3060000-0000-0000-0000-000000000002'::uuid, giorno);
  INSERT INTO esiti VALUES ('4 · la conferma per giorno rilascia B', (esito->>'rilasciati')::int = 1, esito::text);
END $$;
RESET ROLE;

INSERT INTO esiti
SELECT '5 · senza più niente in attesa la giornata risulta versata, da chi ha confermato',
       r.remitted_at IS NOT NULL AND r.remitted_by = 'd3060000-0000-0000-0000-000000000004',
       'remitted_at=' || coalesce(r.remitted_at::text, 'vuoto')
  FROM public.cod_reconciliations r
 WHERE r.rider_id = 'd3060000-0000-0000-0000-000000000002';

-- ⑥ Chi non è amministratore resta fuori.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"d3060000-0000-0000-0000-000000000002","role":"authenticated"}';
DO $$
DECLARE rifiutato boolean := false;
BEGIN
  BEGIN
    PERFORM public.confirm_cod_remittance('d3060000-0000-0000-0000-000000000002'::uuid, current_date, ARRAY[]::uuid[]);
  EXCEPTION WHEN insufficient_privilege THEN rifiutato := true;
  END;
  INSERT INTO esiti VALUES ('6 · il fattorino non si conferma la rimessa da solo', rifiutato, 'rifiutato: ' || rifiutato);
END $$;
RESET ROLE;

-- ── Verdetto ──────────────────────────────────────────────────────────────
SELECT nome, CASE WHEN ok THEN 'ok' ELSE 'ROTTO' END AS esito, dettaglio
  FROM esiti ORDER BY nome;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM esiti WHERE NOT ok) THEN
    RAISE EXCEPTION 'onda3-r06 rimessa: % controlli rotti', (SELECT count(*) FROM esiti WHERE NOT ok);
  END IF;
END $$;

ROLLBACK;
