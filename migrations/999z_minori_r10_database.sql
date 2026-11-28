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

-- -----------------------------------------------------------------------------
-- R10-009 — La funzione che salva prodotto e varianti accetta le colonne che le
-- arrivano davvero
-- -----------------------------------------------------------------------------
-- salva_prodotto_e_varianti (405, 709) ha una lista chiusa delle colonne del
-- prodotto. Due migrazioni arrivate dopo hanno aggiunto colonne senza toccarla:
--   · 999k (tolto_dallo_staff_at): la rotta dell'amministrazione
--     (app/api/admin/products/route.ts, PATCH) mette tolto_dallo_staff_at = null
--     in ogni salvataggio con status 'available', e con le varianti (il modulo
--     le manda sempre, anche vuote) chiama questa funzione: la risposta era
--     colonna_non_ammessa, cioè «Impossibile aggiornare il prodotto» a OGNI
--     modifica di un prodotto in vendita dalla scheda dello staff. Entra solo
--     nella lista della chiave di servizio: per tutti gli altri il grilletto
--     della 999k la ferma comunque;
--   · 999g (tipo, durata_minuti, dove_servizio): un servizio salvato con le
--     varianti cadeva con colonna_non_ammessa. Il negozio quelle colonne le
--     scrive già (lib/products/salvataggio-tracciato.ts) e la funzione è
--     SECURITY INVOKER: le regole e i grilletti della tabella valgono uguali.
-- Nessuno può fare di più di quello che fa con un UPDATE diretto. Il resto della
-- funzione è identico alla 709; firma e permessi restano.
--
-- Prova: tests/sql/rls/onda3-r10-salva-prodotto-colonne-nuove.test.sql
-- Indietro: la funzione della 709, righe 443-587.
CREATE OR REPLACE FUNCTION public.salva_prodotto_e_varianti(p_product_id uuid, p_prodotto jsonb DEFAULT '{}'::jsonb, p_scorta_vista integer DEFAULT NULL::integer, p_varianti jsonb DEFAULT NULL::jsonb, p_scorte_viste jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_servizio  boolean := current_user NOT IN ('anon', 'authenticated') AND (current_user = 'service_role' OR coalesce((SELECT auth.jwt() ->> 'role'), '') = 'service_role');
  v_chi       uuid    := auth.uid();
  v_patch     jsonb   := coalesce(p_prodotto, '{}'::jsonb);
  v_ammesse   text[]  := ARRAY['name', 'description', 'price', 'compare_at_price', 'unit', 'condition',
                               'stock', 'category_id', 'images', 'attributes', 'tags', 'express_enabled',
                               'status', 'non_recedibile',
                               -- R10-009 — le colonne del servizio (999g), come le scrive la rotta del negozio.
                               'tipo', 'durata_minuti', 'dove_servizio'];
  v_negozio   uuid;
  v_scorta    integer;
  v_colonna   text;
  v_set       text;
  v_riga      public.products;
  v_esistenti jsonb   := '{}'::jsonb;
  v_var       jsonb;
  v_pos       integer;
  v_id        text;
  v_stock     integer;
  v_vista     numeric;
  v_adesso    integer;
  v_scrivi    boolean;
  v_tenute    text[]  := '{}';
  v_update    jsonb   := '[]'::jsonb;
  v_insert    jsonb   := '[]'::jsonb;
  v_cancella  uuid[];
BEGIN
  IF p_product_id IS NULL THEN
    RAISE EXCEPTION 'prodotto_mancante' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(v_patch) <> 'object'
     OR (p_varianti IS NOT NULL AND jsonb_typeof(p_varianti) <> 'array')
     OR (p_scorte_viste IS NOT NULL AND jsonb_typeof(p_scorte_viste) <> 'object') THEN
    RAISE EXCEPTION 'argomenti_non_validi' USING ERRCODE = '22023';
  END IF;

  -- Chi chiama: la chiave di servizio (la rotta dell'amministrazione), oppure un
  -- negozio approvato o in verifica con la richiesta mandata (709), o un amministratore, che deve essere il proprietario.
  IF NOT v_servizio THEN
    IF v_chi IS NULL THEN
      RAISE EXCEPTION 'prodotto_non_tuo' USING ERRCODE = '42501';
    END IF;
    IF NOT (public.is_admin() OR public.negozio_puo_preparare(v_chi)) THEN
      RAISE EXCEPTION 'negozio_non_approvato' USING ERRCODE = '42501';
    END IF;
  ELSE
    v_ammesse := v_ammesse || ARRAY['seller_id', 'external_source_url', 'external_marketplace',
                                    'external_data', 'external_synced_at', 'external_sync_status',
                                    -- R10-009 — lo staff che rimette in vendita svuota il segno (999k).
                                    'tolto_dallo_staff_at'];
  END IF;

  -- Le righe si bloccano come in reserve_stock: prima le varianti, poi il prodotto.
  IF p_varianti IS NOT NULL THEN
    PERFORM 1 FROM public.product_variants WHERE product_id = p_product_id ORDER BY id FOR UPDATE;
  END IF;
  SELECT p.seller_id, p.stock INTO v_negozio, v_scorta
    FROM public.products p WHERE p.id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    IF v_servizio THEN
      RAISE EXCEPTION 'prodotto_non_trovato' USING ERRCODE = 'P0002';
    END IF;
    RAISE EXCEPTION 'prodotto_non_tuo' USING ERRCODE = '42501';
  END IF;
  IF NOT v_servizio AND v_negozio IS DISTINCT FROM v_chi THEN
    RAISE EXCEPTION 'prodotto_non_tuo' USING ERRCODE = '42501';
  END IF;

  -- Il prodotto: lista chiusa delle colonne, prezzo, scorta vista.
  FOR v_colonna IN SELECT jsonb_object_keys(v_patch) LOOP
    IF NOT (v_colonna = ANY (v_ammesse)) THEN
      RAISE EXCEPTION 'colonna_non_ammessa' USING ERRCODE = '42501', DETAIL = v_colonna;
    END IF;
  END LOOP;
  v_riga := jsonb_populate_record(NULL::public.products, v_patch);
  IF NOT v_servizio AND v_patch ? 'price' AND (v_riga.price IS NULL OR v_riga.price <= 0) THEN
    RAISE EXCEPTION 'prezzo_non_valido' USING ERRCODE = '22023';
  END IF;
  IF v_patch ? 'stock' AND p_scorta_vista IS NOT NULL AND v_scorta IS DISTINCT FROM p_scorta_vista THEN
    RAISE EXCEPTION 'scorta_prodotto_cambiata' USING ERRCODE = 'P0001',
      DETAIL = jsonb_build_object('vista', p_scorta_vista, 'adesso', v_scorta)::text;
  END IF;

  -- Le varianti: cosa cancellare, aggiornare e inserire, con le stesse regole di
  -- persistVariantsServer.ts. Tutto controllato prima di scrivere qualunque cosa.
  IF p_varianti IS NOT NULL THEN
    SELECT coalesce(jsonb_object_agg(v.id::text, v.stock), '{}'::jsonb) INTO v_esistenti
      FROM public.product_variants v WHERE v.product_id = p_product_id;

    FOR v_var, v_pos IN
      SELECT e.value, (e.ordinality - 1)::integer FROM jsonb_array_elements(p_varianti) WITH ORDINALITY AS e
    LOOP
      IF jsonb_typeof(v_var) <> 'object' THEN
        RAISE EXCEPTION 'variante_non_valida' USING ERRCODE = '22023', DETAIL = '';
      END IF;
      -- La scorta scritta: un numero intero non negativo (vuota = 0).
      IF v_var -> 'stock' IS NULL OR jsonb_typeof(v_var -> 'stock') = 'null' THEN
        v_stock := 0;
      ELSIF jsonb_typeof(v_var -> 'stock') = 'number' THEN
        v_stock := greatest(trunc((v_var ->> 'stock')::numeric), 0)::integer;
      ELSE
        RAISE EXCEPTION 'variante_non_valida' USING ERRCODE = '22023', DETAIL = coalesce(v_var ->> 'label', '');
      END IF;

      v_id := nullif(v_var ->> 'id', '');
      IF v_id IS NOT NULL AND v_esistenti ? v_id THEN
        v_tenute := v_tenute || v_id;
        v_vista := CASE WHEN jsonb_typeof(p_scorte_viste -> v_id) = 'number'
                        THEN (p_scorte_viste ->> v_id)::numeric END;
        -- La scorta non toccata (uguale a quella vista) non si riscrive.
        v_scrivi := v_vista IS NULL OR v_stock <> v_vista;
        v_adesso := (v_esistenti ->> v_id)::integer;
        IF v_scrivi AND v_vista IS NOT NULL AND v_adesso IS DISTINCT FROM v_vista THEN
          RAISE EXCEPTION 'scorta_variante_cambiata' USING ERRCODE = 'P0001',
            DETAIL = jsonb_build_object('id', v_id, 'label', v_var ->> 'label',
                                        'vista', v_vista, 'adesso', v_adesso)::text;
        END IF;
        v_update := v_update || jsonb_build_array(
          jsonb_build_object('id', v_id, 'options', v_var -> 'options', 'label', v_var ->> 'label', 'position', v_pos)
          || CASE WHEN v_scrivi THEN jsonb_build_object('stock', v_stock) ELSE '{}'::jsonb END);
      ELSE
        v_insert := v_insert || jsonb_build_array(
          jsonb_build_object('options', v_var -> 'options', 'label', v_var ->> 'label',
                             'stock', v_stock, 'position', v_pos));
      END IF;
    END LOOP;

    -- Si cancella solo la variante che il negoziante ha visto e tolto.
    SELECT coalesce(array_agg(k::uuid), '{}'::uuid[]) INTO v_cancella
      FROM jsonb_object_keys(v_esistenti) AS k
     WHERE NOT (k = ANY (v_tenute))
       AND (p_scorte_viste IS NULL OR p_scorte_viste ? k);
  END IF;

  -- Le scritture: prima il prodotto (coi suoi trigger), poi le varianti.
  IF v_patch <> '{}'::jsonb THEN
    SELECT string_agg(format('%1$I = ($1).%1$I', k), ', ') INTO v_set FROM jsonb_object_keys(v_patch) AS k;
    EXECUTE format('UPDATE public.products SET %s WHERE id = $2', v_set) USING v_riga, p_product_id;
  END IF;
  IF p_varianti IS NOT NULL THEN
    PERFORM public.salva_varianti(p_product_id, v_cancella, v_update, v_insert);
  END IF;
END;
$function$;

COMMIT;

NOTIFY pgrst, 'reload schema';
