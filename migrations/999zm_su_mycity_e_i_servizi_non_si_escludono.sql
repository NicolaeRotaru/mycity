-- 999zm — Su MyCity e i servizi non si escludono: una colonna per dire sì o no al marketplace (02/12/2026).
--
-- Nicola, 02/12/2026, in chat all'AD, guardando il modulo del venditore e il link del preventivo: «si può selezionare
-- MyCity o i servizi, ma uno non esclude l'altro». Le scelte sono tre e indipendenti: il negozio su MyCity (gratis, col
-- 10% sul venduto), l'abbonamento ai servizi (Base, Business, Premium), e quali servizi. Alla domanda «si può prendere
-- un abbonamento senza stare su MyCity, come un'estetista che vuole solo sito e social?» ha risposto «è tutto giusto».
--
-- PERCHÉ SERVE. Oggi la regola della vetrina (`negozio_in_vetrina`, 709 e 999zi) mette in vetrina un negozio approvato
-- se ha `visibile_senza_abbonamento` OPPURE un abbonamento in corso. Quindi chi ha un abbonamento ci finisce sempre,
-- anche se ha detto «solo i servizi»; e chi ha detto «sì» con un abbonamento sparisce quando l'abbonamento finisce.
-- `visibile_senza_abbonamento` non basta a dire «sì»: apre anche la scheda e la pagella del cliente, che sono a pagamento
-- (lib/agenzia/scheda-dopo-abbonamento.ts). Scriverlo per ogni «sì» con abbonamento le avrebbe aperte prima del
-- pagamento, e lasciate aperte dopo un «Ferma» per mancato pagamento (collaudo del 02/12/2026). Serve un segno suo.
--
-- COSA FA.
--   ① `profiles.su_mycity` (boolean, VUOTO per tutti alla nascita): vero = sul marketplace, falso = solo i servizi, vuoto
--     = nessuno l'ha detto (tutti i negozi di oggi, che restano come sono). Lo scrive il server quando il venditore
--     preme «Sì, aggiungi», o quando il titolare conferma dal link (lib/agenzia/solo-mycity.ts, `segnaSuMyCity`).
--     Una persona non lo può cambiare da sé: la guardia dei profili (400, ultima versione 999u) confronta tutte le
--     colonne fuori dal suo elenco di quelle consentite, e questa non c'è (come `visibile_senza_abbonamento`, 709).
--   ② `negozio_in_vetrina`: la regola della 999zi, più due righe. Con `su_mycity` falso non si vede mai; con
--     `su_mycity` vero si vede anche senza abbonamento, perché MyCity è gratis. Con `su_mycity` vuoto vale la regola
--     di prima, uguale.
--
-- NUMERO. «999zm» viene dopo «999zl_» nell'ordine di byte (LC_ALL=C sort), come chiede «Migrazioni a mano». Era «999zl»: il 3/12 alle 02:20
-- è passato a «999zm» perché la 999zl è andata ai debiti dei negozi (mycity#411), unita prima.
-- SI PUÒ RIESEGUIRE: la colonna si aggiunge solo se manca, la funzione si riscrive uguale.
-- NON si applica a mano da sola: la lancia Nicola, o l'AD con la sua firma.
-- SENZA QUESTA MIGRAZIONE il sito funziona come prima: «No, solo i servizi» non si può scegliere (il server lo rifiuta
-- e dice perché), e il «sì» si vede come prima dell'1/12 (senza abbonamento col segno della 709, con l'abbonamento
-- finché l'abbonamento è in corso).
-- COME SI TORNA INDIETRO: riscrivere `negozio_in_vetrina` come nella 999zi (senza le due righe su su_mycity), poi, se
-- serve davvero, ALTER TABLE public.profiles DROP COLUMN su_mycity;

BEGIN;

-- ① Il segno «sul marketplace sì / no» ----------------------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS su_mycity boolean;

COMMENT ON COLUMN public.profiles.su_mycity IS
  'Sul marketplace MyCity sì (true) o no (false, solo i servizi); NULL se nessuno l''ha detto. Indipendente dall''abbonamento ai servizi e da visibile_senza_abbonamento (che apre anche scheda e pagella). Lo scrive solo il server (lib/agenzia/solo-mycity.ts). Migrazione 999zm, 02/12/2026.';

-- ② La vetrina: la regola della 999zi, più il sì e il no ------------------------------------------------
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
       AND p.su_mycity IS DISTINCT FROM false
       AND (
         p.visibile_senza_abbonamento
         OR p.su_mycity IS TRUE
         OR EXISTS (
           SELECT 1 FROM public.abbonamenti_servizi a
            WHERE a.seller_id = p.id AND a.stato IN ('active', 'past_due')
         )
       )
  );
$$;

COMMENT ON FUNCTION public.negozio_in_vetrina(uuid) IS
  'Il negozio si vede sul marketplace: venditore approvato, non archiviato (999zi), non «solo i servizi» (su_mycity falso, 999zm), E (su MyCity per scelta, 999zm / già online prima del 24/11/2026 o entrato gratis, 709 / abbonamento ai servizi active o past_due). Modalità demo, migrazione 709.';

COMMIT;
