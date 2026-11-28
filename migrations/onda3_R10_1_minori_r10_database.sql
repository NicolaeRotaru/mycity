-- =============================================================================
-- onda3 R10 · 1 — I difetti minori di R10 che stanno nel database
-- =============================================================================
-- Nome provvisorio: la regista lo rinumera. Una migrazione sola per tutte le voci
-- di R10 che toccano il database (restano pochi nomi liberi): ogni sezione dice
-- la sua voce, la sua prova e come si torna indietro. Tutto idempotente
-- (DROP ... IF EXISTS / CREATE OR REPLACE), tutto in una transazione: o entra
-- tutto o niente. Nessun dato viene toccato.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- R10-002 — Un fattorino non lega il suo SOS a un ordine che non è suo
-- -----------------------------------------------------------------------------
-- La regola di inserimento della 037 (rider_sos_self_insert) guardava solo
-- rider_id = auth.uid(): order_id poteva essere un ordine qualunque, e la
-- consolle degli SOS (app/admin/sos) e il push agli amministratori
-- (app/api/rider/sos/avvisa, «consegna #…») mostravano una consegna che non
-- c'entra. Adesso l'ordine, se c'è, deve essere uno di quelli del fattorino
-- (orders.rider_id = lui) e che lui vede (la sua regola di lettura sugli ordini).
--
-- L'SOS non si perde mai: il pulsante (components/rider/SOSButton.tsx,
-- inviaAvvisoSOS) se la riga con l'ordine viene rifiutata la riscrive subito
-- senza ordine. Lettura e consolle dell'amministratore non cambiano.
--
-- Prova: tests/sql/rls/onda3-r10-sos-ordine-del-fattorino.test.sql
-- Indietro: la regola della 037, righe 27-29.
DROP POLICY IF EXISTS rider_sos_self_insert ON public.rider_sos_events;
CREATE POLICY rider_sos_self_insert ON public.rider_sos_events
  FOR INSERT
  WITH CHECK (
    (SELECT auth.uid()) = rider_id
    AND (
      rider_sos_events.order_id IS NULL
      OR EXISTS (
        SELECT 1
          FROM public.orders o
         WHERE o.id = rider_sos_events.order_id
           AND o.rider_id = (SELECT auth.uid())
      )
    )
  );

-- -----------------------------------------------------------------------------
-- R10-003 — Un accesso retrodatato non si scarta per colpa di uno più recente
-- -----------------------------------------------------------------------------
-- Il freno della 926 confrontava `v_quando - created_at < intervallo` CON IL
-- SEGNO, sui 5 accessi più recenti: per una riga scritta con un created_at
-- vecchio (importazione, ricostruzione del registro) ogni accesso più recente
-- dava una differenza negativa, quindi «meno di 60 secondi», e l'accesso vero
-- di tre giorni fa si buttava come «seconda copia». Lo stesso con la sessione:
-- un accesso di due ore fa nella scheda che oggi è aperta spariva.
--
-- Adesso la distanza vale nei due versi (|differenza| sotto la finestra), e i 5
-- accessi da guardare sono i più VICINI a quello che si scrive, dentro la
-- finestra più larga (30 minuti). Per la rotta, che scrive sempre con now(),
-- non cambia niente: i più vicini sono i più recenti, e una riga fuori dai 30
-- minuti non poteva bastare neanche prima. Finestre uguali a lib/activity.ts
-- (FINESTRA_ACCESSO_DOPPIO_MS 60 s, FINESTRA_STESSA_SESSIONE_MS 30 min). Il
-- lucchetto per persona resta com'era. Trigger e permessi non cambiano.
--
-- Prova: tests/sql/rls/onda3-r10-accesso-retrodatato.test.sql (e quella della
-- 926, tests/sql/rls/riparazione-r24-un-accesso-una-riga.test.sql, resta verde).
-- Indietro: la funzione della 926, righe 51-88.
CREATE OR REPLACE FUNCTION public.activity_events_un_accesso_una_riga()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sessione text := nullif(NEW.session_id, '');
  v_quando   timestamptz := coalesce(NEW.created_at, now());
BEGIN
  IF NEW.event_type IS DISTINCT FROM 'login' OR NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('activity_events:login:' || NEW.user_id::text, 0));

  IF EXISTS (
    SELECT 1
      FROM (
        SELECT r.created_at, nullif(r.session_id, '') AS session_id
          FROM public.activity_events r
         WHERE r.user_id = NEW.user_id
           AND r.event_type = 'login'
           AND r.created_at > v_quando - interval '30 minutes'
           AND r.created_at < v_quando + interval '30 minutes'
         ORDER BY abs(extract(epoch FROM (r.created_at - v_quando)))
         LIMIT 5
      ) vicini
     WHERE CASE
             WHEN v_sessione IS NOT NULL AND vicini.session_id IS NOT NULL
               THEN vicini.session_id = v_sessione
                    -- dentro i 30 minuti, nei due versi, c'è già per costruzione
             ELSE vicini.created_at > v_quando - interval '60 seconds'
                  AND vicini.created_at < v_quando + interval '60 seconds'
           END
  ) THEN
    RETURN NULL;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.activity_events_un_accesso_una_riga() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- R10-004 — La campanella del ritiro dice «fattorino», non «rider»
-- -----------------------------------------------------------------------------
-- La campanella «Ordine pronto» dice già «un fattorino passa a prenderlo»
-- (832, notify_buyer_on_order_status). Quella del ritiro no: verify_pickup_code
-- (ultima versione: 540) scriveva al cliente «Ordine ritirato dal rider · Il
-- rider ha ritirato il tuo ordine dal negozio» e al negozio «Il rider ha
-- confermato il ritiro con il codice», mentre la pagina dell'ordine dice «Il
-- fattorino ha ritirato il tuo ordine» (app/orders/[id]/page.tsx, PICKED_UP).
-- Qui cambiano SOLO quei tre testi: il resto della funzione è identico alla 540
-- (controlli, tentativi, blocco, scritture), firma e permessi restano.
--
-- Prova: tests/sql/rls/onda3-r10-il-ritiro-dice-fattorino.test.sql
-- Indietro: la funzione della 540 (stessa, coi tre testi di prima).
CREATE OR REPLACE FUNCTION public.verify_pickup_code(p_order_id uuid, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE stored_code text; current_status text; is_assigned boolean; v_seller_id uuid; v_buyer_id uuid;
        v_attempts int; v_locked timestamptz;
BEGIN
  IF p_code IS NULL OR btrim(p_code) = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'WRONG_CODE');
  END IF;

  -- 540 (R30-023) — e solo se e' ancora un fattorino approvato: il sospeso non ritira.
  SELECT (rider_id = (SELECT auth.uid()) AND delivery_status = 'ASSIGNED' AND public.is_rider_approvato()),
         seller_id, user_id, delivery_status
  INTO is_assigned, v_seller_id, v_buyer_id, current_status
  FROM public.orders WHERE id = p_order_id;
  IF v_seller_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_NOT_FOUND'); END IF;
  IF is_assigned IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_ASSIGNED_OR_WRONG_STATUS', 'status', current_status);
  END IF;

  SELECT code, attempts, locked_until INTO stored_code, v_attempts, v_locked
  FROM public.order_pickup_codes WHERE order_id = p_order_id FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'CODE_NOT_ISSUED');
  END IF;

  IF v_locked IS NOT NULL AND v_locked > now() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'LOCKED');
  END IF;

  IF stored_code IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'CODE_NOT_ISSUED');
  END IF;

  IF stored_code IS DISTINCT FROM btrim(p_code) THEN
    UPDATE public.order_pickup_codes
      SET attempts = attempts + 1,
          locked_until = CASE WHEN attempts + 1 >= 5 THEN now() + interval '15 minutes' ELSE locked_until END
      WHERE order_id = p_order_id;
    IF v_attempts + 1 >= 5 THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'LOCKED');
    END IF;
    RETURN jsonb_build_object('ok', false, 'reason', 'WRONG_CODE');
  END IF;

  PERFORM set_config('mycity.allow_order_write', '1', true);

  UPDATE public.order_pickup_codes SET verified_at = now(), attempts = 0, locked_until = NULL
    WHERE order_id = p_order_id;
  UPDATE public.orders SET delivery_status = 'PICKED_UP', picked_up_at = now() WHERE id = p_order_id;
  BEGIN
    -- R10-004 — «fattorino», come la pagina dell'ordine e la campanella «Ordine pronto».
    INSERT INTO public.notifications (user_id, title, body, link, category) VALUES
      (v_buyer_id,  'Ordine ritirato dal fattorino', 'Il fattorino ha ritirato il tuo ordine dal negozio. Sta arrivando da te.', '/orders/' || p_order_id, 'order'),
      (v_seller_id, 'Ordine ritirato', 'Il fattorino ha confermato il ritiro con il codice.', '/seller/orders/' || p_order_id, 'order');
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN jsonb_build_object('ok', true);
END;
$function$;

COMMIT;

NOTIFY pgrst, 'reload schema';
