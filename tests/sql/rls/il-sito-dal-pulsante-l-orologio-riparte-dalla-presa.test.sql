-- =============================================================================
-- Il sito dal pulsante: l'orologio dei 45 minuti riparte a ogni pressione presa (999zt)
-- =============================================================================
-- Sesto collaudo (A-m3), dalla prova del collaudatore 5-A (a3-orologio-45.sql).
-- Il server chiude una corsa «fuori tempo» contando 45 minuti da `aggiornato_il`
-- (lib/agenzia/sito-dal-pulsante.ts, `aggiornaIlSitoDelPulsante`). Quella data la rimette all'ora
-- della presa il grilletto della 999zt. Qui: una riga di due giorni fa, poi una presa nuova.
-- Se `aggiornato_il` restasse di due giorni fa, la prima lettura chiuderebbe la corsa nuova come
-- scaduta mentre l'AD la sta ancora scrivendo.
-- Tutto in transazione con ROLLBACK: non lascia dati.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL mycity.allow_profile_write = '1';
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('a3a30000-0000-4000-8000-000000000001','a3@test.it','{"role":"seller"}');
SELECT public.sito_dal_pulsante_prendi('a3a30000-0000-4000-8000-000000000001', false, 'a3a3aaaa-0000-4000-8000-000000000001', 'Tre', 'business', now() - interval '2 days');
UPDATE public.siti_dal_pulsante SET sito='{"a":1}', sito_il=now(), sito_stato='pronto' WHERE seller_id='a3a30000-0000-4000-8000-000000000001';
-- La data di due giorni fa si mette a grilletto spento: col grilletto acceso tornerebbe a adesso.
ALTER TABLE public.siti_dal_pulsante DISABLE TRIGGER siti_dal_pulsante_archivia;
UPDATE public.siti_dal_pulsante SET aggiornato_il = now() - interval '2 days' WHERE seller_id='a3a30000-0000-4000-8000-000000000001';
ALTER TABLE public.siti_dal_pulsante ENABLE TRIGGER siti_dal_pulsante_archivia;
SELECT public.sito_dal_pulsante_prendi('a3a30000-0000-4000-8000-000000000001', false, 'a3a3aaaa-0000-4000-8000-000000000002', 'Tre', 'business', now())->>'esito' AS seconda;
DO $$
DECLARE v timestamptz;
BEGIN
  SELECT aggiornato_il INTO v FROM public.siti_dal_pulsante WHERE seller_id='a3a30000-0000-4000-8000-000000000001';
  IF v < now() - interval '1 minute' THEN
    RAISE EXCEPTION 'ROTTO: dopo la presa aggiornato_il è %, non l''ora della presa: la corsa nasce già scaduta', v;
  END IF;
  RAISE INFO 'ok    l''orologio dei 45 minuti riparte dalla presa (%)', v;
END $$;
ROLLBACK;
