-- 999zl — Il debito del negozio dopo il bonifico del lunedì (02/12/2026).
--
-- Nicola, 02/12/2026 17:15, ondata 2: «1 a te, 2 sì, 3 sì, 4 via». Per il rimborso arrivato dopo il
-- bonifico a mano: nessun soldo mosso su Stripe, nessuna trattenuta inventata. Se un modo per trattenere
-- la somma sul bonifico dopo non c'è, si scrive il debito del negozio e si avvisano gli amministratori.
--
-- PERCHÉ SERVE. Il lunedì Nicola versa a mano i contanti della settimana prima e segna «Bonifico fatto»
-- (916: l'ordine passa a PAID_MANUALLY). Un reso o un reclamo chiuso il martedì rimborsa il cliente, ma
-- la parte del negozio è già nel bonifico partito. `segna_bonifico_fatto` (916) somma solo gli ordini
-- HELD di quel giro: un debito di un altro ordine non lo toglie nessuno. Prima la quota restava scritta
-- solo sull'ordine, e il negozio non la vedeva.
--
-- COSA FA. Una tabella nuova, `public.debiti_dei_negozi`: una riga per rimborso (ordine + chiave del
-- rimborso, unica), con negozio, cifra in centesimi e motivo. La scrive solo il server
-- (`refundOrder`, lib/stripe/payout.ts, con la chiave di servizio). Il negozio legge solo i suoi debiti,
-- l'amministratore li legge tutti. Nessuno li cancella: un debito saldato si chiude con `saldato_il`.
-- Il codice funziona anche prima di questa migrazione: senza la tabella il rimborso al cliente va
-- avanti e l'avviso agli amministratori dice che il debito non è scritto.
--
-- NUMERO. «999zl» viene dopo «999zk_» nell'ordine di byte (LC_ALL=C sort).
-- SI PUÒ RIESEGUIRE: IF NOT EXISTS sulla tabella e sull'indice, le politiche si ricreano.
-- NON si applica a mano: la applica Nicola dopo «ok migrazioni».
-- COME SI TORNA INDIETRO (solo se la tabella è vuota; altrimenti si archivia, non si cancella):
--   DROP TABLE IF EXISTS public.debiti_dei_negozi;

BEGIN;

CREATE TABLE IF NOT EXISTS public.debiti_dei_negozi (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id uuid NOT NULL,
  order_id uuid NOT NULL REFERENCES public.orders (id),
  chiave text NOT NULL,
  importo_cents integer NOT NULL CHECK (importo_cents > 0),
  motivo text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  saldato_il timestamptz NULL,
  CONSTRAINT debiti_dei_negozi_un_rimborso_una_riga UNIQUE (order_id, chiave)
);

CREATE INDEX IF NOT EXISTS debiti_dei_negozi_seller_idx ON public.debiti_dei_negozi (seller_id, created_at DESC);

ALTER TABLE public.debiti_dei_negozi ENABLE ROW LEVEL SECURITY;

-- Leggere: il negozio i suoi, l'amministratore tutti. Scrivere: nessuna politica, quindi solo il server
-- con la chiave di servizio (che salta la RLS).
DROP POLICY IF EXISTS debiti_dei_negozi_lettura ON public.debiti_dei_negozi;
CREATE POLICY debiti_dei_negozi_lettura ON public.debiti_dei_negozi
  FOR SELECT TO authenticated
  USING (seller_id = (SELECT auth.uid()) OR public.is_admin());

REVOKE ALL ON TABLE public.debiti_dei_negozi FROM PUBLIC;
REVOKE ALL ON TABLE public.debiti_dei_negozi FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.debiti_dei_negozi FROM authenticated;
GRANT SELECT ON TABLE public.debiti_dei_negozi TO authenticated;
GRANT ALL ON TABLE public.debiti_dei_negozi TO service_role;

COMMENT ON TABLE public.debiti_dei_negozi IS
  'Debiti dei negozi verso MyCity: la quota di un rimborso arrivato dopo il bonifico a mano già fatto (PAID_MANUALLY). Una riga per rimborso (order_id, chiave). La scrive solo il server; il negozio legge i suoi, l''amministratore tutti. Non si cancella: saldato_il la chiude (migrazione 999zl).';

NOTIFY pgrst, 'reload schema';

COMMIT;
