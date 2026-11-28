-- =============================================================================
-- onda3 R07-010 — Il database non accetta un codice sconto del 150% né importi
--                 in soldi negativi (e lascia spegnere le righe vecchie storte)
-- =============================================================================
-- Gira contro un database ricostruito dalle migrazioni vere:
--   tests/sql/harness/apply.sh mycity_test
--   psql -d mycity_test -f tests/sql/rls/onda3-r07-i-paletti-degli-sconti-e-dei-soldi.test.sql
--
-- Le scritture storte nuove si rifiutano. Le righe storte scritte prima dei
-- paletti (qui simulate con session_replication_role = replica, che salta i
-- trigger) si possono ancora disattivare, annullare, restituire: è il guasto
-- per cui la 423 (CHECK NOT VALID) fu tolta. Un vecchio codice al 150% nel
-- carrello vale «Codice non valido».
-- Tutto in transazione, ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';
SET LOCAL mycity.allow_order_write   = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;

-- Esegue una scrittura; restituisce NULL se passa, il messaggio d'errore se viene rifiutata.
CREATE FUNCTION pg_temp.rifiuto(sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN SQLERRM;
END $$;

CREATE FUNCTION pg_temp.prova_rifiuto(nome text, sql text, testo text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE m text := pg_temp.rifiuto(sql);
BEGIN
  INSERT INTO esiti VALUES (nome, m IS NOT NULL AND position(testo IN m) > 0, coalesce(m, 'accettato'));
END $$;

CREATE FUNCTION pg_temp.prova_passa(nome text, sql text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE m text := pg_temp.rifiuto(sql);
BEGIN
  INSERT INTO esiti VALUES (nome, m IS NULL, coalesce(m, 'ok'));
END $$;

-- ── I codici sconto nuovi ─────────────────────────────────────────────────
SELECT pg_temp.prova_rifiuto('un codice al 150% non entra',
  $q$INSERT INTO public.coupons (code, type, value) VALUES ('R07P150', 'PERCENT', 150)$q$, 'percentuale');
SELECT pg_temp.prova_rifiuto('un codice allo 0% non entra',
  $q$INSERT INTO public.coupons (code, type, value) VALUES ('R07P0', 'PERCENT', 0)$q$, 'percentuale');
SELECT pg_temp.prova_rifiuto('uno sconto fisso di -5 euro non entra',
  $q$INSERT INTO public.coupons (code, type, value) VALUES ('R07FM5', 'FIXED', -5)$q$, 'sconto fisso');
SELECT pg_temp.prova_rifiuto('una spesa minima negativa non entra',
  $q$INSERT INTO public.coupons (code, type, value, min_subtotal) VALUES ('R07MIN', 'PERCENT', 10, -1)$q$, 'spesa minima');
SELECT pg_temp.prova_rifiuto('gli usi sotto zero non entrano',
  $q$INSERT INTO public.coupons (code, type, value, uses_count) VALUES ('R07USI', 'PERCENT', 10, -3)$q$, 'sotto zero');
SELECT pg_temp.prova_rifiuto('7 usi su un massimo di 1 non entrano',
  $q$INSERT INTO public.coupons (code, type, value, max_uses, uses_count) VALUES ('R07SETTE', 'PERCENT', 10, 1, 7)$q$, 'tutti i suoi');
SELECT pg_temp.prova_rifiuto('un massimo di usi negativo non entra',
  $q$INSERT INTO public.coupons (code, type, value, max_uses) VALUES ('R07MAXN', 'PERCENT', 10, -1)$q$, 'usi massimi');
SELECT pg_temp.prova_passa('un codice al 15% entra',
  $q$INSERT INTO public.coupons (code, type, value, max_uses) VALUES ('R07P15', 'PERCENT', 15, 1)$q$);
SELECT pg_temp.prova_passa('uno sconto fisso di 5 euro entra',
  $q$INSERT INTO public.coupons (code, type, value) VALUES ('R07F5', 'FIXED', 5)$q$);
SELECT pg_temp.prova_passa('la spedizione gratuita (valore 0) entra',
  $q$INSERT INTO public.coupons (code, type, value) VALUES ('R07SPED', 'FREE_SHIPPING', 0)$q$);
SELECT pg_temp.prova_rifiuto('un codice buono non si riscrive al 150%',
  $q$UPDATE public.coupons SET value = 150 WHERE code = 'R07P15'$q$, 'percentuale');

-- Il contatore: claim_coupon arriva al massimo e si ferma; scriverlo oltre a mano no.
INSERT INTO esiti SELECT 'claim_coupon prende l''unico uso', public.claim_coupon('R07P15'), 'rifiutato';
INSERT INTO esiti SELECT 'claim_coupon non va oltre il massimo', NOT public.claim_coupon('R07P15'), 'preso due volte';
SELECT pg_temp.prova_rifiuto('il contatore non sale oltre il massimo a mano',
  $q$UPDATE public.coupons SET uses_count = 2 WHERE code = 'R07P15'$q$, 'tutti i suoi');
INSERT INTO esiti SELECT 'release_coupon restituisce l''uso',
  public.release_coupon('R07P15') = 0, 'non restituito';

-- ── Le righe storte di prima ──────────────────────────────────────────────
SET LOCAL session_replication_role = replica;
INSERT INTO public.coupons (code, type, value, max_uses, uses_count) VALUES
  ('R07VECCHIO150', 'PERCENT', 150, NULL, 0),
  ('R07VECCHIO7SU1', 'PERCENT', 10, 1, 7);
SET LOCAL session_replication_role = origin;

SELECT pg_temp.prova_passa('il vecchio codice al 150% si disattiva',
  $q$UPDATE public.coupons SET active = false WHERE code = 'R07VECCHIO150'$q$);
SELECT pg_temp.prova_passa('il vecchio codice a 7 usi su 1 si disattiva',
  $q$UPDATE public.coupons SET active = false WHERE code = 'R07VECCHIO7SU1'$q$);
SELECT pg_temp.prova_passa('il vecchio codice a 7 usi su 1 restituisce un uso',
  $q$SELECT public.release_coupon('R07VECCHIO7SU1')$q$);
UPDATE public.coupons SET active = true WHERE code = 'R07VECCHIO150';

-- Nel carrello il vecchio codice al 150% non vale (check_coupon, come la cassa).
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('e7071000-0000-0000-0000-000000000001', 'cliente-sconti-r07@test.it', '{"role":"buyer"}'),
  ('e7071000-0000-0000-0000-000000000002', 'negozio-sconti-r07@test.it', '{"role":"seller"}');
SELECT set_config('request.jwt.claims',
  '{"sub":"e7071000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE carrello ON COMMIT DROP AS
  SELECT public.check_coupon('R07VECCHIO150', 20) AS r, public.check_coupon('R07F5', 20) AS buono;
RESET ROLE;
INSERT INTO esiti SELECT 'nel carrello il vecchio codice al 150% e'' «Codice non valido»',
  (SELECT (r->>'ok')::boolean = false AND r->>'reason' = 'Codice non valido' FROM carrello),
  (SELECT r::text FROM carrello);
INSERT INTO esiti SELECT 'nel carrello un codice buono vale ancora',
  (SELECT (buono->>'ok')::boolean AND (buono->>'discount')::numeric = 5 FROM carrello),
  (SELECT buono::text FROM carrello);

-- ── Gli importi degli ordini ──────────────────────────────────────────────
UPDATE public.profiles SET is_approved = true, approval_status = 'approved', store_name = 'Negozio sconti',
       store_address = 'Via Roma 1, Piacenza'
 WHERE id = 'e7071000-0000-0000-0000-000000000002';

CREATE FUNCTION pg_temp.ordine(id text, extra_col text, extra_val text) RETURNS text LANGUAGE sql AS $$
  SELECT format($f$INSERT INTO public.orders (id, user_id, seller_id, total_price, gross_total_cents,
      payment_method, payment_status, delivery_status, pickup_in_store, payout_status, seller_payout_cents,
      delivery_full_name, delivery_phone, delivery_address, delivery_city, delivery_zip%s)
    VALUES (%L, 'e7071000-0000-0000-0000-000000000001', 'e7071000-0000-0000-0000-000000000002', 20.00, 2000,
      'card', 'PAID', 'NEW', false, 'PENDING', 1800,
      'Maria Rossi', '3331234567', 'Via Verdi 10', 'Piacenza', '29121'%s)$f$,
    CASE WHEN extra_col IS NULL THEN '' ELSE ', ' || extra_col END, id,
    CASE WHEN extra_col IS NULL THEN '' ELSE ', ' || extra_val END);
$$;

SELECT pg_temp.prova_rifiuto('un ordine con la consegna a -50 non entra',
  pg_temp.ordine('e7071000-0000-0000-0000-0000000000a1', 'shipping_cost', '-50'), 'negativo');
SELECT pg_temp.prova_rifiuto('un ordine con lo sconto a -20 non entra',
  pg_temp.ordine('e7071000-0000-0000-0000-0000000000a2', 'discount_amount', '-20'), 'negativo');
SELECT pg_temp.prova_rifiuto('un ordine con la commissione a -500 non entra',
  pg_temp.ordine('e7071000-0000-0000-0000-0000000000a3', 'application_fee_cents', '-500'), 'negativo');
SELECT pg_temp.prova_rifiuto('un ordine coi contanti incassati a -100 non entra',
  pg_temp.ordine('e7071000-0000-0000-0000-0000000000a4', 'cash_collected_cents', '-100'), 'negativo');
SELECT pg_temp.prova_rifiuto('uno storno negativo non entra',
  pg_temp.ordine('e7071000-0000-0000-0000-0000000000a5', 'seller_payout_reversed_cents', '-1'), 'negativo');
SELECT pg_temp.prova_rifiuto('un ordine pagato in «bitcoin» non entra',
  replace(pg_temp.ordine('e7071000-0000-0000-0000-0000000000a6', NULL, NULL), '''card''', '''bitcoin'''), 'metodo di pagamento');
SELECT pg_temp.prova_passa('un ordine giusto entra',
  pg_temp.ordine('e7071000-0000-0000-0000-0000000000a7', 'shipping_cost', '3.00'));
SELECT pg_temp.prova_rifiuto('su un ordine giusto non si scrive una consegna negativa',
  $q$UPDATE public.orders SET shipping_cost = -1 WHERE id = 'e7071000-0000-0000-0000-0000000000a7'$q$, 'negativo');

-- Un ordine vecchio con un importo storto si annulla ancora.
SET LOCAL session_replication_role = replica;
SELECT pg_temp.rifiuto(pg_temp.ordine('e7071000-0000-0000-0000-0000000000b1', 'shipping_cost', '-50'));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.prova_passa('l''ordine vecchio con la consegna storta si annulla',
  $q$UPDATE public.orders SET delivery_status = 'CANCELED' WHERE id = 'e7071000-0000-0000-0000-0000000000b1'$q$);

-- ── Reclami e buoni regalo ────────────────────────────────────────────────
SELECT pg_temp.prova_rifiuto('un rimborso negativo in un reclamo non entra',
  $q$INSERT INTO public.disputes (order_id, reason, description, refund_cents)
     VALUES ('e7071000-0000-0000-0000-0000000000a7', 'altro', 'prova', -1)$q$, 'rimborso');
SELECT pg_temp.prova_rifiuto('un buono regalo con l''annullato negativo non entra',
  $q$INSERT INTO public.gift_cards (code, amount_cents, balance_cents, voided_cents)
     VALUES ('R07GIFT', 1000, 1000, -1)$q$, 'annullato');

-- ── Verdetto ──────────────────────────────────────────────────────────────
SELECT nome, CASE WHEN ok THEN 'ok' ELSE 'ROTTO' END AS esito, dettaglio
  FROM esiti ORDER BY nome;

DO $$
DECLARE rossi int; elenco text;
BEGIN
  SELECT count(*), coalesce(string_agg(format('%s → %s', e.nome, e.dettaglio), E'\n  '), '')
    INTO rossi, elenco
  FROM esiti e WHERE e.ok IS NOT TRUE;

  IF rossi > 0 THEN
    RAISE EXCEPTION E'% controllo/i rosso/i sui paletti di sconti e soldi:\n  %', rossi, elenco;
  END IF;
  RAISE NOTICE 'i paletti degli sconti e dei soldi reggono: % controlli verdi', (SELECT count(*) FROM esiti);
END $$;

ROLLBACK;
