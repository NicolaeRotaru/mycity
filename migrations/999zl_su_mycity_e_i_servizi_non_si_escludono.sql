-- 999zl — Su MyCity e i servizi non si escludono: chi vuole solo i servizi non va sul marketplace (02/12/2026).
--
-- Nicola, 02/12/2026, in chat all'AD, guardando il modulo del venditore e il link del preventivo: «si può selezionare
-- MyCity o i servizi, ma uno non esclude l'altro». Le scelte sono tre e indipendenti: il negozio su MyCity (gratis, col
-- 10% sul venduto), l'abbonamento ai servizi (Base, Business, Premium), e quali servizi. Alla domanda «si può prendere
-- un abbonamento senza stare su MyCity, come un'estetista che vuole solo sito e social?» ha risposto «è tutto giusto».
--
-- PERCHÉ SERVE. Oggi la regola della vetrina (`negozio_in_vetrina`, 709 e 999zi) mette in vetrina un negozio approvato
-- se ha `visibile_senza_abbonamento` OPPURE un abbonamento in corso. Quindi chi ha un abbonamento ci finisce sempre,
-- anche se ha detto «solo i servizi». Serve un segno per dire «non su MyCity», e la regola deve guardarlo.
--
-- COSA FA.
--   ① `profiles.fuori_dal_marketplace` (boolean, falso per tutti alla nascita): lo scrive il server quando il venditore
--     segna «No, solo i servizi», o quando il titolare toglie MyCity dal link (lib/agenzia/solo-mycity.ts,
--     `segnaSuMyCity`). Nessun negozio di oggi cambia: tutti nascono falsi.
--     Una persona non lo può cambiare da sé: la guardia dei profili (400) confronta tutte le colonne fuori dal suo
--     elenco di quelle consentite, e questa non c'è (come `visibile_senza_abbonamento`, 709).
--   ② `negozio_in_vetrina`: la regola della 999zi, più «non fuori dal marketplace».
--
-- NUMERO. «999zl» viene dopo «999zk_» nell'ordine di byte (LC_ALL=C sort), come chiede «Migrazioni a mano».
-- SI PUÒ RIESEGUIRE: la colonna si aggiunge solo se manca, la funzione si riscrive uguale.
-- NON si applica a mano da sola: la lancia Nicola, o l'AD con la sua firma.
-- SENZA QUESTA MIGRAZIONE il sito funziona lo stesso: il «no» non si scrive, e l'avviso a Nicola dice che il negozio,
-- approvato, si vedrebbe col suo abbonamento.
-- COME SI TORNA INDIETRO: riscrivere `negozio_in_vetrina` come nella 999zi (senza la riga su fuori_dal_marketplace),
-- poi, se serve davvero, ALTER TABLE public.profiles DROP COLUMN fuori_dal_marketplace;

BEGIN;

-- ① Il segno «non su MyCity» --------------------------------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS fuori_dal_marketplace boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.profiles.fuori_dal_marketplace IS
  'Vero se l''attività ha scelto solo i servizi, senza stare su MyCity: non si vede sul marketplace nemmeno con un abbonamento. Lo scrive solo il server (lib/agenzia/solo-mycity.ts). Migrazione 999zl, 02/12/2026.';

-- ② La vetrina: la regola della 999zi, più «non fuori dal marketplace» ---------------------------------
CREATE OR REPLACE FUNCTION public.negozio_in_vetrina(p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = p_id
       AND p.role = 'seller'
       AND p.is_approved = true
       AND NOT public.attivita_archiviata(p.id)
       AND NOT p.fuori_dal_marketplace
       AND (
         p.visibile_senza_abbonamento
         OR EXISTS (
           SELECT 1 FROM public.abbonamenti_servizi a
            WHERE a.seller_id = p.id AND a.stato IN ('active', 'past_due')
         )
       )
  );
$$;

COMMENT ON FUNCTION public.negozio_in_vetrina(uuid) IS
  'Il negozio si vede sul marketplace: venditore approvato, non archiviato (999zi), non fuori dal marketplace (999zl), E (su MyCity / già online prima del 24/11/2026 O abbonamento ai servizi active/past_due). Modalità demo, migrazione 709.';

COMMIT;
