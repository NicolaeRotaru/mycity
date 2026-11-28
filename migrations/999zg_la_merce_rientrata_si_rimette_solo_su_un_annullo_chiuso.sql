-- ═══════════════════════════════════════════════════════════════════════════
-- onda3 R18-005 (correzione del collaudo 3) — LA MERCE RIENTRATA SI RIMETTE IN VENDITA SOLO SU UN
-- ANNULLO CHIUSO, CON UNA SCRITTURA SOLA
-- (nome provvisorio: lo rinumera il regista)
-- ═══════════════════════════════════════════════════════════════════════════
--
-- COSA SI ROMPEVA
-- La rotta app/api/seller/orders/[id]/merce-rientrata (il negozio dice «la merce è tornata, rimettila
-- in vendita») leggeva l'ordine, vedeva CANCELED, e poi chiamava `restore_stock_for_order` (160),
-- che rivendica su `stock_restored_at` ma NON guarda lo stato. Gli annulli con la carta scrivono
-- CANCELED PRIMA di chiamare Stripe, e se il rimborso cade riportano l'ordine com'era
-- (lib/ordini/annulla.ts `riportaInVitaDopoIlRimborsoCaduto`, e il giro expire-stale-orders da NEW).
-- Un tocco del negozio in quella finestra rimetteva la merce in vendita su un ordine vivo, col segno
-- già messo: il prossimo annullo non la toglieva e la consegna lasciava un pezzo fantasma
-- (collaudo 3, parte 4: ordine di nuovo OUT_FOR_DELIVERY, la torta in vendita, e ancora in vendita
-- dopo la consegna).
--
-- COSA FA
-- Una funzione dedicata, `rimetti_merce_rientrata(ordine, negozio)`, che fa tutto in una scrittura:
-- rivendica `stock_restored_at` SOLO se l'ordine è di quel negozio, è CANCELED, la merce non è già
-- tornata, e l'annullo è chiuso — cioè, con la carta, il rimborso è riuscito (payment_status non è
-- più PAID né PARTIALLY_REFUNDED: finché lo è, il rimborso è per strada o è caduto, e l'ordine può
-- ancora tornare vivo). Solo se la rivendicazione tocca la riga rimette la merce, con le stesse
-- somme della 160. Due tocchi, o il tocco e un annullo che torna indietro, si mettono in fila sul
-- lock della riga: ne passa uno. Risponde con un codice, perché la rotta dica il motivo vero:
--   OK · NON_TROVATO (non c'è, o non è di quel negozio) · NON_ANNULLATO · GIA_RIMESSA ·
--   RIMBORSO_IN_CORSO.
-- `restore_stock_for_order` non cambia: la usano otto strade che hanno già le loro guardie.
--
-- RISCHIO / REVERSIBILITA'
-- Una funzione nuova, nessun dato toccato. Si rilancia senza danni (CREATE OR REPLACE). Ritorno
-- indietro: DROP FUNCTION IF EXISTS public.rimetti_merce_rientrata(uuid, uuid); la rotta, senza la
-- funzione, risponde 503 e NON ripiega sulla somma di prima.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

CREATE OR REPLACE FUNCTION public.rimetti_merce_rientrata(p_order_id uuid, p_seller_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
BEGIN
  IF p_order_id IS NULL OR p_seller_id IS NULL THEN
    RETURN 'NON_TROVATO';
  END IF;

  -- La rivendicazione, con tutte le condizioni dentro la stessa scrittura. `stock_restored_at` è un
  -- campo protetto (enforce_order_update_rules): la spia di sessione si accende solo per questa riga.
  PERFORM set_config('mycity.allow_order_write', '1', true);
  UPDATE public.orders o
     SET stock_restored_at = now()
   WHERE o.id = p_order_id
     AND o.seller_id = p_seller_id
     AND o.delivery_status = 'CANCELED'
     AND o.stock_restored_at IS NULL
     AND (o.payment_method IS DISTINCT FROM 'card'
          OR o.payment_status IS NULL
          OR o.payment_status NOT IN ('PAID', 'PARTIALLY_REFUNDED'));
  IF NOT FOUND THEN
    PERFORM set_config('mycity.allow_order_write', '', true);
    SELECT o.seller_id, o.delivery_status, o.stock_restored_at INTO r
      FROM public.orders o WHERE o.id = p_order_id;
    IF NOT FOUND OR r.seller_id IS DISTINCT FROM p_seller_id THEN
      RETURN 'NON_TROVATO';
    END IF;
    IF r.delivery_status IS DISTINCT FROM 'CANCELED' THEN
      RETURN 'NON_ANNULLATO';
    END IF;
    IF r.stock_restored_at IS NOT NULL THEN
      RETURN 'GIA_RIMESSA';
    END IF;
    RETURN 'RIMBORSO_IN_CORSO';
  END IF;
  PERFORM set_config('mycity.allow_order_write', '', true);

  -- Le stesse somme della 160 (restore_stock_for_order).
  UPDATE public.product_variants v
    SET stock = v.stock + oi.quantity
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id AND oi.variant_id = v.id;

  UPDATE public.products p
    SET stock = p.stock + oi.quantity
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id
    AND oi.product_id = p.id
    AND oi.variant_id IS NULL
    AND p.stock IS NOT NULL;

  RETURN 'OK';
END; $$;

COMMENT ON FUNCTION public.rimetti_merce_rientrata(uuid, uuid) IS
  'onda3 R18-005: il negozio rimette in vendita la merce di un ordine annullato e chiuso (con la carta: rimborso riuscito). Rivendica stock_restored_at e rimette la merce in una scrittura sola. Solo service_role.';

REVOKE ALL ON FUNCTION public.rimetti_merce_rientrata(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rimetti_merce_rientrata(uuid, uuid) TO service_role;

COMMIT;
