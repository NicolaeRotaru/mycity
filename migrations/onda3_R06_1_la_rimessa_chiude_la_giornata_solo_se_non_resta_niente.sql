-- =============================================================================
-- onda3_R06_1 — La rimessa chiude la giornata del fattorino solo se non resta niente da versare
-- =============================================================================
--
-- NON APPLICATA. La applica Nicola. Nome provvisorio: la regista lo rinumera.
-- Si può rieseguire (CREATE OR REPLACE delle due forme della funzione).
-- REVERSIBILE: rieseguire le definizioni di prima, cioè la forma a due argomenti della
--   migrazione 127 (blocco ⑭) e quella a tre argomenti della migrazione 501.
--
-- ── Cosa c'è che non va, in parole semplici (R06-011) ────────────────────────
-- «Conferma rimessa» (pagina Rimesse contanti, `confirm_cod_remittance`) rende pagabili gli ordini
-- confermati e poi scrive SEMPRE `remitted_at` sulla riga del registro di quel fattorino·giorno
-- (`cod_reconciliations`). Con la 501 si confermano solo gli ordini che l'amministratore ha visto:
-- se un altro incasso dello stesso giorno resta in attesa (arrivato dopo, o senza l'incasso
-- registrato), la giornata risulta lo stesso chiusa. Chi legge il registro — la guardia di chi chiede
-- la cancellazione dell'account (finché non c'è la 999n), il sorvegliante delle cancellazioni — non vede
-- più quei contanti ancora in tasca al fattorino.
--
-- ── Cosa fa ──────────────────────────────────────────────────────────────────
-- Le due forme fanno quello che facevano, con una differenza sola: `remitted_at` (e `remitted_by`) si
-- scrive solo se, dopo il rilascio, di quel fattorino·giorno non resta nessun ordine in contanti
-- consegnato ancora in attesa di rimessa. Se ne resta qualcuno la riga non si tocca: la giornata resta
-- com'era (aperta se era aperta), e la chiude la conferma che rilascia l'ultimo. La risposta dice anche
-- quanti ne restano (`restano_in_attesa`) e se la giornata è chiusa (`giornata_chiusa`); le chiavi di
-- prima restano uguali, la rotta non cambia.
-- Due conferme dello stesso fattorino·giorno nello stesso istante si mettono in fila (un lucchetto della
-- transazione su fattorino·giorno): la seconda conta i rimasti dopo che la prima ha finito, e nessuna
-- delle due lascia la giornata aperta per una lettura vecchia.
--
-- ── Che rischio ha ───────────────────────────────────────────────────────────
-- Nessuno sui soldi: quali ordini diventano pagabili non cambia. Cambia solo quando la giornata del
-- registro risulta chiusa: più tardi, mai prima. Le righe già scritte non si toccano.
-- La prova: tests/sql/rls/onda3-r06-la-rimessa-chiude-la-giornata-solo-se-non-resta-niente.test.sql
-- =============================================================================

CREATE OR REPLACE FUNCTION public.confirm_cod_remittance(p_rider uuid, p_date date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_released integer; v_saltati integer; v_restano integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'forbidden' USING errcode = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('confirm_cod_remittance:' || p_rider::text || ':' || p_date::text));
  PERFORM set_config('mycity.allow_order_write', '1', true);

  SELECT count(*) INTO v_saltati
    FROM public.orders
   WHERE rider_id = p_rider
     AND payment_method = 'cod'
     AND delivery_status = 'DELIVERED'
     AND payout_status = 'AWAITING_REMITTANCE'
     AND (delivered_at AT TIME ZONE 'Europe/Rome')::date = p_date
     AND cash_confirmed_at IS NULL;

  UPDATE public.orders
    SET payout_status = 'HELD'
  WHERE rider_id = p_rider
    AND payment_method = 'cod'
    AND delivery_status = 'DELIVERED'
    AND payout_status = 'AWAITING_REMITTANCE'
    AND cash_confirmed_at IS NOT NULL
    AND (delivered_at AT TIME ZONE 'Europe/Rome')::date = p_date;
  GET DIAGNOSTICS v_released = ROW_COUNT;

  SELECT count(*) INTO v_restano
    FROM public.orders
   WHERE rider_id = p_rider
     AND payment_method = 'cod'
     AND delivery_status = 'DELIVERED'
     AND payout_status = 'AWAITING_REMITTANCE'
     AND (delivered_at AT TIME ZONE 'Europe/Rome')::date = p_date;

  IF v_restano = 0 THEN
    INSERT INTO public.cod_reconciliations (rider_id, for_date, remitted_at, remitted_by)
    VALUES (p_rider, p_date, now(), (SELECT auth.uid()))
    ON CONFLICT (rider_id, for_date)
    DO UPDATE SET remitted_at = now(), remitted_by = (SELECT auth.uid());
  END IF;

  RETURN jsonb_build_object(
    'rilasciati', v_released,
    'saltati_senza_incasso', v_saltati,
    'restano_in_attesa', v_restano,
    'giornata_chiusa', v_restano = 0
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.confirm_cod_remittance(p_rider uuid, p_date date, p_order_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_released integer; v_saltati integer; v_restano integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'forbidden' USING errcode = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('confirm_cod_remittance:' || p_rider::text || ':' || p_date::text));
  PERFORM set_config('mycity.allow_order_write', '1', true);

  SELECT count(*) INTO v_saltati
    FROM public.orders
   WHERE id = ANY(coalesce(p_order_ids, '{}'::uuid[]))
     AND rider_id = p_rider
     AND payment_method = 'cod'
     AND delivery_status = 'DELIVERED'
     AND payout_status = 'AWAITING_REMITTANCE'
     AND (delivered_at AT TIME ZONE 'Europe/Rome')::date = p_date
     AND cash_confirmed_at IS NULL;

  UPDATE public.orders
    SET payout_status = 'HELD'
  WHERE id = ANY(coalesce(p_order_ids, '{}'::uuid[]))
    AND rider_id = p_rider
    AND payment_method = 'cod'
    AND delivery_status = 'DELIVERED'
    AND payout_status = 'AWAITING_REMITTANCE'
    AND cash_confirmed_at IS NOT NULL
    AND (delivered_at AT TIME ZONE 'Europe/Rome')::date = p_date;
  GET DIAGNOSTICS v_released = ROW_COUNT;

  -- Tutti quelli del fattorino·giorno, non solo quelli dell'elenco: un incasso arrivato dopo
  -- l'apertura della pagina tiene aperta la giornata.
  SELECT count(*) INTO v_restano
    FROM public.orders
   WHERE rider_id = p_rider
     AND payment_method = 'cod'
     AND delivery_status = 'DELIVERED'
     AND payout_status = 'AWAITING_REMITTANCE'
     AND (delivered_at AT TIME ZONE 'Europe/Rome')::date = p_date;

  IF v_restano = 0 THEN
    INSERT INTO public.cod_reconciliations (rider_id, for_date, remitted_at, remitted_by)
    VALUES (p_rider, p_date, now(), (SELECT auth.uid()))
    ON CONFLICT (rider_id, for_date)
    DO UPDATE SET remitted_at = now(), remitted_by = (SELECT auth.uid());
  END IF;

  RETURN jsonb_build_object(
    'rilasciati', v_released,
    'saltati_senza_incasso', v_saltati,
    'restano_in_attesa', v_restano,
    'giornata_chiusa', v_restano = 0
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.confirm_cod_remittance(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_cod_remittance(uuid, date) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.confirm_cod_remittance(uuid, date, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_cod_remittance(uuid, date, uuid[]) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
