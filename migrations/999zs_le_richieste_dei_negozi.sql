-- =============================================================================
-- 999zs — LE RICHIESTE DEI NEGOZI ALL'AD (09/12/2026)
-- =============================================================================
-- Nicola, 9/12/2026: «l'ai deve essere quella di AD», e poi: «Inseriscilo nella pagina
-- dell'admin, ma non voglio inviarlo io tramite whatsapp: una volta che approvo il lavoro,
-- il lavoro viene applicato direttamente nella vetrina del venditore».
--
-- Il giro, in quattro passi (lib/ad/richieste-dei-negozi.ts):
--  1. il negozio scrive cosa gli serve da /seller/scrivi-all-ad: nasce una riga qui,
--     stato 'da_fare';
--  2. l'AD legge le righe 'da_fare' dalla sua porta, coi prodotti del negozio, e prepara
--     il lavoro: le modifiche ai prodotti e alla descrizione del negozio, più due righe
--     per il negoziante. La riga passa a 'in_attesa', con la proposta e la fotografia dei
--     campi com'erano (`prima`);
--  3. Nicola apre Admin → Richieste dei negozi. «Approva»: le modifiche vanno nella vetrina,
--     ma solo dove il negozio non ha cambiato niente nel frattempo. «Scarta»: niente cambia.
--     «Rimanda all'AD»: la riga torna 'da_fare' con la nota di Nicola;
--  4. il negozio riceve un avviso e vede l'esito nella sua pagina.
--
-- La tabella la legge e la scrive solo il server (service_role): il negozio vede le sue
-- righe dalla rotta /api/seller/scrivi-all-ad, che filtra per seller_id.
--
-- Il sito funziona anche prima di questa migrazione: la pagina del negozio e quella di
-- Admin dicono che la funzione si accende quando la tabella c'è.
--
-- Si può rieseguire. Niente DELETE. NON si applica da sola: la applica Nicola.
-- REVERSIBILE (si perdono le richieste e il loro esito; i prodotti restano come sono):
--   DROP TABLE IF EXISTS public.richieste_negozi;

BEGIN;

CREATE TABLE IF NOT EXISTS public.richieste_negozi (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  testo text NOT NULL,
  stato text NOT NULL DEFAULT 'da_fare',
  proposta jsonb,
  prima jsonb,
  nota_ad text,
  nota_nicola text,
  esito jsonb,
  creata_il timestamptz NOT NULL DEFAULT now(),
  proposta_il timestamptz,
  decisa_il timestamptz,
  decisa_da uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);

ALTER TABLE public.richieste_negozi DROP CONSTRAINT IF EXISTS richieste_negozi_stato_ammesso;
ALTER TABLE public.richieste_negozi
  ADD CONSTRAINT richieste_negozi_stato_ammesso
  CHECK (stato IN ('da_fare', 'in_attesa', 'approvata', 'scartata'));

ALTER TABLE public.richieste_negozi DROP CONSTRAINT IF EXISTS richieste_negozi_testo_misurato;
ALTER TABLE public.richieste_negozi
  ADD CONSTRAINT richieste_negozi_testo_misurato
  CHECK (char_length(btrim(testo)) BETWEEN 3 AND 2000);

ALTER TABLE public.richieste_negozi DROP CONSTRAINT IF EXISTS richieste_negozi_note_corte;
ALTER TABLE public.richieste_negozi
  ADD CONSTRAINT richieste_negozi_note_corte
  CHECK ((nota_ad IS NULL OR char_length(nota_ad) <= 500) AND (nota_nicola IS NULL OR char_length(nota_nicola) <= 500));

-- Le due code che si leggono: l'AD le 'da_fare', Nicola le 'in_attesa'.
CREATE INDEX IF NOT EXISTS richieste_negozi_per_stato
  ON public.richieste_negozi (stato, creata_il);

-- La pagina del negozio: le sue richieste, dalla più nuova.
CREATE INDEX IF NOT EXISTS richieste_negozi_per_negozio
  ON public.richieste_negozi (seller_id, creata_il DESC);

-- Ogni chiave esterna ha il suo indice (regola di casa, tests/sql/rls/14): chi ha deciso la richiesta.
CREATE INDEX IF NOT EXISTS richieste_negozi_decisa_da
  ON public.richieste_negozi (decisa_da);

ALTER TABLE public.richieste_negozi ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.richieste_negozi FROM anon, authenticated;
GRANT ALL ON public.richieste_negozi TO service_role;

COMMENT ON TABLE public.richieste_negozi IS
  'Le richieste che i negozi scrivono all''AD da Scrivi all''AD: l''AD prepara il lavoro, Nicola lo approva in Admin e va nella vetrina (migrazione 999zs).';
COMMENT ON COLUMN public.richieste_negozi.stato IS
  'da_fare (il negozio ha scritto) → in_attesa (l''AD ha preparato il lavoro) → approvata o scartata (Nicola). «Rimanda all''AD» torna a da_fare.';
COMMENT ON COLUMN public.richieste_negozi.proposta IS
  'Il lavoro dell''AD: riassunto per Nicola, messaggio per il negozio, modifiche ai prodotti (nome, descrizione, prezzo, unità, disponibilità, categoria, parole chiave, stato) e alla descrizione del negozio. Mai dichiarazioni, prezzo pieno o prodotti nuovi.';
COMMENT ON COLUMN public.richieste_negozi.prima IS
  'Com''erano i campi da cambiare quando l''AD ha proposto il lavoro: all''approvazione si scrive solo dove sono ancora così.';
COMMENT ON COLUMN public.richieste_negozi.esito IS
  'Cosa è entrato davvero nella vetrina all''approvazione, riga per riga, e cosa no.';

-- Il sito vede subito la tabella nuova, senza aspettare che lo schema si ricarichi da solo.
NOTIFY pgrst, 'reload schema';

COMMIT;
