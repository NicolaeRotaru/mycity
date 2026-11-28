-- =============================================================================
-- onda3 R07 — SCONTI E VOTO DEL NEGOZIO
-- =============================================================================
-- (Nome provvisorio: la regia lo rinumera.) Una sola migrazione per le voci di
-- R07 che toccano il database, perche' i nomi liberi sono pochi. Ogni sezione
-- porta il numero della sua voce, si puo' rieseguire e non dipende dalle altre.
-- =============================================================================

BEGIN;

-- =============================================================================
-- ① R07-003 — IN ANALISI IL VOTO MEDIO E' QUELLO DELLE RECENSIONI AL NEGOZIO
-- =============================================================================
-- Il difetto: `andamento_del_negozio` (ultima definizione: 260) calcolava voto
-- medio e numero di recensioni solo da `public.reviews`, le recensioni ai
-- singoli prodotti. I clienti oggi recensiscono il negozio (`store_reviews`):
-- un negozio con tre recensioni leggeva in Analisi «Nessuna recensione»,
-- mentre la pagina Recensioni accanto (app/seller/reviews/page.tsx) ne contava
-- tre, con la loro media. Due numeri diversi per la stessa cosa.
--
-- Ora voto e conteggio contano le recensioni al negozio (`store_reviews` con
-- store_id = auth.uid(), le stesse della pagina Recensioni) INSIEME a quelle
-- ai suoi prodotti, che restavano gia' nel conto: una media unica, pesata per
-- recensione. La pagina Analisi lo dice sotto il numero («al negozio e ai
-- prodotti»), come chiedeva la voce quando si sommano. Un negozio con sole
-- recensioni al negozio legge la stessa media della pagina Recensioni. Il
-- resto della funzione e' identico alla 260; CREATE OR REPLACE tiene i
-- permessi scritti dalla 425.
--
-- Indietro: rieseguire la definizione della 260.
-- LA PROVA: tests/sql/rls/onda3-r07-l-analisi-conta-le-recensioni-del-negozio.test.sql

CREATE OR REPLACE FUNCTION public.andamento_del_negozio()
 RETURNS TABLE(viste_30 bigint, viste_7 bigint, viste_oggi bigint, viste_per_prodotto jsonb, voto_medio numeric, recensioni bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH miei AS (
    SELECT id FROM public.products WHERE seller_id = (SELECT auth.uid())
  ),
  confini AS (
    SELECT now() - interval '30 days' AS da30,
           now() - interval '7 days'  AS da7,
           (((now() AT TIME ZONE 'Europe/Rome')::date)::timestamp AT TIME ZONE 'Europe/Rome') AS inizio_oggi
  ),
  visite AS (
    SELECT v.product_id, v.viewed_at
      FROM public.product_views v
      JOIN miei m ON m.id = v.product_id, confini c
     WHERE v.viewed_at >= c.da30
       -- 260 — le visite del negoziante stesso e degli amministratori non contano.
       AND (
         v.user_id IS NULL
         OR (
           v.user_id <> (SELECT auth.uid())
           AND NOT EXISTS (SELECT 1 FROM public.profiles a WHERE a.id = v.user_id AND a.role = 'admin')
         )
       )
  ),
  voti AS (
    SELECT r.rating FROM public.store_reviews r WHERE r.store_id = (SELECT auth.uid())
    UNION ALL
    SELECT r.rating FROM public.reviews r JOIN miei m ON m.id = r.product_id
  )
  SELECT
    (SELECT count(*) FROM visite)::bigint,
    (SELECT count(*) FROM visite, confini c WHERE visite.viewed_at >= c.da7)::bigint,
    (SELECT count(*) FROM visite, confini c WHERE visite.viewed_at >= c.inizio_oggi)::bigint,
    coalesce((SELECT jsonb_object_agg(product_id::text, n)
                FROM (SELECT product_id, count(*) AS n FROM visite GROUP BY product_id) x), '{}'::jsonb),
    -- onda3 R07-003 — le recensioni al negozio (come la pagina Recensioni) e ai suoi prodotti.
    (SELECT round(avg(t.rating)::numeric, 2) FROM voti t),
    (SELECT count(*) FROM voti)::bigint;
$function$;

-- =============================================================================
-- ② R07-010 — I PALETTI SUGLI SCONTI E SUI SOLDI
-- =============================================================================
-- Il difetto: `coupons` controllava solo il tipo (014): un codice PERCENT con
-- valore 150 entrava, e un cliente con 20 euro di spesa si vedeva 30 euro di
-- sconto e pagava un centesimo. Entravano anche valori negativi, usi oltre il
-- massimo o sotto zero. Su `orders` mancavano i paletti per spedizione, sconto,
-- commissione, contanti incassati e storni negativi, e il metodo di pagamento
-- era testo libero; su `disputes` per il rimborso, su `gift_cards` per
-- l'importo annullato.
--
-- PERCHE' NON SONO CHECK. La prima riparazione (R18-019, migrazione 423, tolta
-- col 58e23838) li aveva scritti come CHECK NOT VALID. Un CHECK, anche NOT
-- VALID, si riguarda su OGNI aggiornamento della riga: il «Disattiva»
-- dell'amministratore su un vecchio codice al 150% veniva rifiutato, e cosi'
-- l'annullo o la conferma dei contanti su un ordine vecchio con un importo
-- storto (collaudo K07). Qui i paletti sono trigger che guardano solo il valore
-- che si sta scrivendo: un INSERT, o un UPDATE che CAMBIA quella colonna. Una
-- riga vecchia storta si puo' ancora spegnere, annullare, chiudere; non si puo'
-- scrivere un valore storto nuovo. Nessun dato esistente viene toccato.
--
-- I paletti:
--   · coupons: PERCENT fra 0 (escluso) e 100; FIXED sopra zero; spedizione
--     gratuita non negativo; spesa minima non negativa; usi massimi da 1 in su
--     (vuoto = senza limite); usi fatti mai sotto zero, e mai oltre il massimo
--     quando crescono (scendere si puo' sempre: release_coupon).
--   · orders: shipping_cost, discount_amount, application_fee_cents,
--     cash_collected_cents e i quattro storni (*_reversed_cents) non negativi;
--     payment_method solo 'card' o 'cod' (vuoto ammesso, come le righe vecchie).
--   · disputes.refund_cents e gift_cards.voided_cents non negativi.
-- E per i codici gia' scritti storti: `check_coupon` (il carrello) li dice
-- «Codice non valido», come validateCoupon (la cassa, lib/coupons.ts). Il resto
-- di check_coupon e' identico alla 230; CREATE OR REPLACE tiene i permessi.
--
-- Indietro: DROP TRIGGER coupons_paletti ON public.coupons;
-- DROP TRIGGER orders_paletti_dei_soldi ON public.orders;
-- DROP TRIGGER disputes_paletti_dei_soldi ON public.disputes;
-- DROP TRIGGER gift_cards_paletti_dei_soldi ON public.gift_cards; le quattro
-- funzioni omonime; rieseguire check_coupon della 230.
-- LA PROVA: tests/sql/rls/onda3-r07-i-paletti-degli-sconti-e-dei-soldi.test.sql

CREATE OR REPLACE FUNCTION public.coupons_paletti()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  nuovo boolean := TG_OP = 'INSERT';
BEGIN
  IF nuovo OR NEW.value IS DISTINCT FROM OLD.value OR NEW.type IS DISTINCT FROM OLD.type THEN
    IF NEW.type = 'PERCENT' AND NOT (NEW.value > 0 AND NEW.value <= 100) THEN
      RAISE EXCEPTION 'coupons: una percentuale va da 1 a 100 (scritto %)', NEW.value USING ERRCODE = '23514';
    ELSIF NEW.type = 'FIXED' AND NOT (NEW.value > 0) THEN
      RAISE EXCEPTION 'coupons: uno sconto fisso deve essere sopra zero (scritto %)', NEW.value USING ERRCODE = '23514';
    ELSIF NEW.value < 0 THEN
      RAISE EXCEPTION 'coupons: il valore non puo'' essere negativo (scritto %)', NEW.value USING ERRCODE = '23514';
    END IF;
  END IF;

  IF (nuovo OR NEW.min_subtotal IS DISTINCT FROM OLD.min_subtotal) AND NEW.min_subtotal < 0 THEN
    RAISE EXCEPTION 'coupons: la spesa minima non puo'' essere negativa (scritto %)', NEW.min_subtotal USING ERRCODE = '23514';
  END IF;

  IF (nuovo OR NEW.max_uses IS DISTINCT FROM OLD.max_uses) AND NEW.max_uses < 1 THEN
    RAISE EXCEPTION 'coupons: gli usi massimi partono da 1, vuoto vuol dire senza limite (scritto %)', NEW.max_uses USING ERRCODE = '23514';
  END IF;

  IF nuovo OR NEW.uses_count IS DISTINCT FROM OLD.uses_count THEN
    IF NEW.uses_count < 0 THEN
      RAISE EXCEPTION 'coupons: gli usi non scendono sotto zero (scritto %)', NEW.uses_count USING ERRCODE = '23514';
    END IF;
    IF NEW.max_uses IS NOT NULL AND NEW.uses_count > NEW.max_uses
       AND (nuovo OR NEW.uses_count > coalesce(OLD.uses_count, 0)) THEN
      RAISE EXCEPTION 'coupons: il codice % ha gia'' tutti i suoi % usi', NEW.code, NEW.max_uses USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.orders_paletti_dei_soldi()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  nuovo boolean := TG_OP = 'INSERT';
BEGIN
  IF (nuovo OR NEW.shipping_cost IS DISTINCT FROM OLD.shipping_cost) AND NEW.shipping_cost < 0
     OR (nuovo OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount) AND NEW.discount_amount < 0
     OR (nuovo OR NEW.application_fee_cents IS DISTINCT FROM OLD.application_fee_cents) AND NEW.application_fee_cents < 0
     OR (nuovo OR NEW.cash_collected_cents IS DISTINCT FROM OLD.cash_collected_cents) AND NEW.cash_collected_cents < 0
     OR (nuovo OR NEW.seller_payout_reversed_cents IS DISTINCT FROM OLD.seller_payout_reversed_cents) AND NEW.seller_payout_reversed_cents < 0
     OR (nuovo OR NEW.rider_payout_reversed_cents IS DISTINCT FROM OLD.rider_payout_reversed_cents) AND NEW.rider_payout_reversed_cents < 0
     OR (nuovo OR NEW.dispute_seller_reversed_cents IS DISTINCT FROM OLD.dispute_seller_reversed_cents) AND NEW.dispute_seller_reversed_cents < 0
     OR (nuovo OR NEW.dispute_rider_reversed_cents IS DISTINCT FROM OLD.dispute_rider_reversed_cents) AND NEW.dispute_rider_reversed_cents < 0
  THEN
    RAISE EXCEPTION 'orders: un importo in soldi non puo'' essere negativo' USING ERRCODE = '23514';
  END IF;

  IF (nuovo OR NEW.payment_method IS DISTINCT FROM OLD.payment_method)
     AND NEW.payment_method IS NOT NULL AND NEW.payment_method NOT IN ('card', 'cod') THEN
    RAISE EXCEPTION 'orders: metodo di pagamento sconosciuto (%): si paga con la carta o in contanti', NEW.payment_method
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.disputes_paletti_dei_soldi()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF (TG_OP = 'INSERT' OR NEW.refund_cents IS DISTINCT FROM OLD.refund_cents) AND NEW.refund_cents < 0 THEN
    RAISE EXCEPTION 'disputes: il rimborso non puo'' essere negativo (scritto %)', NEW.refund_cents USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.gift_cards_paletti_dei_soldi()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF (TG_OP = 'INSERT' OR NEW.voided_cents IS DISTINCT FROM OLD.voided_cents) AND NEW.voided_cents < 0 THEN
    RAISE EXCEPTION 'gift_cards: l''importo annullato non puo'' essere negativo (scritto %)', NEW.voided_cents USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.coupons_paletti() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.orders_paletti_dei_soldi() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.disputes_paletti_dei_soldi() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gift_cards_paletti_dei_soldi() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS coupons_paletti ON public.coupons;
CREATE TRIGGER coupons_paletti
  BEFORE INSERT OR UPDATE ON public.coupons
  FOR EACH ROW EXECUTE FUNCTION public.coupons_paletti();

DROP TRIGGER IF EXISTS orders_paletti_dei_soldi ON public.orders;
CREATE TRIGGER orders_paletti_dei_soldi
  BEFORE INSERT OR UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.orders_paletti_dei_soldi();

DROP TRIGGER IF EXISTS disputes_paletti_dei_soldi ON public.disputes;
CREATE TRIGGER disputes_paletti_dei_soldi
  BEFORE INSERT OR UPDATE ON public.disputes
  FOR EACH ROW EXECUTE FUNCTION public.disputes_paletti_dei_soldi();

DROP TRIGGER IF EXISTS gift_cards_paletti_dei_soldi ON public.gift_cards;
CREATE TRIGGER gift_cards_paletti_dei_soldi
  BEFORE INSERT OR UPDATE ON public.gift_cards
  FOR EACH ROW EXECUTE FUNCTION public.gift_cards_paletti_dei_soldi();

CREATE OR REPLACE FUNCTION public.check_coupon(p_code text, p_subtotal numeric)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c public.coupons;
  uid uuid := (SELECT auth.uid());
  ordini int;
  sconto numeric := 0;
  spedizione_gratis boolean := false;
BEGIN
  IF uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Devi accedere per usare un codice');
  END IF;

  SELECT * INTO c FROM public.coupons
   WHERE code = upper(trim(p_code)) AND active = true;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Codice non valido');
  END IF;

  IF c.expires_at IS NOT NULL AND c.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Codice scaduto');
  END IF;
  IF c.max_uses IS NOT NULL AND c.uses_count >= c.max_uses THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Codice esaurito');
  END IF;
  -- onda3 R07-010 — Un codice scritto storto prima dei paletti (una percentuale
  -- oltre 100 o a zero, uno sconto fisso a zero o negativo) non vale: la stessa
  -- regola di validateCoupon in lib/coupons.ts, che risponde alla cassa.
  IF (c.type = 'PERCENT' AND NOT (c.value > 0 AND c.value <= 100))
     OR (c.type = 'FIXED' AND NOT (c.value > 0)) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Codice non valido');
  END IF;
  IF p_subtotal < c.min_subtotal THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'Spesa minima richiesta: €' || to_char(c.min_subtotal, 'FM999999990.00'));
  END IF;
  IF c.first_order_only THEN
    -- Stessa regola di validateCoupon (lib/coupons.ts): gli ordini annullati e
    -- quelli col pagamento fallito non sono un "primo ordine". Uno stato vuoto
    -- (NULL) invece conta: con <> la riga spariva dal conteggio.
    SELECT count(*) INTO ordini FROM public.orders
     WHERE user_id = uid
       AND delivery_status IS DISTINCT FROM 'CANCELED'
       AND payment_status IS DISTINCT FROM 'FAILED';
    IF ordini > 0 THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'Codice valido solo al primo ordine');
    END IF;
  END IF;

  IF c.type = 'PERCENT' THEN
    sconto := round(p_subtotal * (c.value / 100.0), 2);
  ELSIF c.type = 'FIXED' THEN
    sconto := least(p_subtotal, c.value);
  ELSIF c.type = 'FREE_SHIPPING' THEN
    spedizione_gratis := true;
  END IF;

  -- Solo i campi che servono a mostrare il codice applicato: niente max_uses,
  -- uses_count, min_subtotal degli altri codici, niente elenco.
  RETURN jsonb_build_object(
    'ok', true,
    'discount', sconto,
    'freeShipping', spedizione_gratis,
    'coupon', jsonb_build_object(
      'id', c.id, 'code', c.code, 'type', c.type, 'value', c.value,
      'description', c.description
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.check_coupon(text, numeric) FROM public, anon;
GRANT  EXECUTE ON FUNCTION public.check_coupon(text, numeric) TO authenticated, service_role;

-- =============================================================================
-- ③ R07-011 — increment_coupon_usage GUARDA IL MASSIMO, COME claim_coupon
-- =============================================================================
-- Il difetto: `increment_coupon_usage` (114) faceva uses_count + 1 senza
-- guardare max_uses ne' se il codice e' attivo. Nessun codice del sito la
-- chiama piu' (app/api/orders/cod/route.ts e lib/stripe/webhook/ordini.ts lo
-- dicono), ma esiste ancora e la chiave di servizio la puo' chiamare.
-- Non si toglie: la elencano i permessi della 425 e un DROP su produzione e'
-- un passo in piu' che non serve. Si allinea a claim_coupon(text) (108): sale
-- solo se il codice e' attivo e sotto il massimo, in una sola UPDATE
-- condizionata (niente lettura e poi scrittura). Oltre il massimo non fa niente,
-- invece di sbattere sul paletto della sezione ②. Stessa firma, stessi permessi
-- (solo service_role, 425).
--
-- Indietro: rieseguire la definizione della 114.
-- LA PROVA: tests/sql/rls/onda3-r07-increment-coupon-usage-guarda-il-massimo.test.sql

CREATE OR REPLACE FUNCTION public.increment_coupon_usage(p_code text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.coupons
     SET uses_count = COALESCE(uses_count, 0) + 1
   WHERE code = upper(trim(p_code))
     AND active = true
     AND (max_uses IS NULL OR COALESCE(uses_count, 0) < max_uses);
$function$;

REVOKE ALL ON FUNCTION public.increment_coupon_usage(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_coupon_usage(text) TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
