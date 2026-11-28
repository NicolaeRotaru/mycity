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

COMMIT;

NOTIFY pgrst, 'reload schema';
