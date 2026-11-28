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

COMMIT;

NOTIFY pgrst, 'reload schema';
