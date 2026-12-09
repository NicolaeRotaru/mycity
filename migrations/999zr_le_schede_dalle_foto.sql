-- =============================================================================
-- 999zr — LE SCHEDE DALLE FOTO (09/12/2026)
-- =============================================================================
-- Nicola, 9/12/2026: «sì costruiscilo, con la mia approvazione su ogni scheda, e
-- l'approvazione è una pagina di una voce del menu dentro admin».
--
-- Il giro, in quattro passi:
--  1. il negozio manda le foto di un prodotto, un nome breve e il prezzo da
--     /seller/products/dalle-foto. Nasce una BOZZA in `products` (status 'draft',
--     non si vede in vetrina) e una riga qui, stato 'da_scrivere';
--  2. l'AD legge le righe 'da_scrivere', guarda le foto e scrive una PROPOSTA di
--     scheda (titolo, descrizione, categoria, parole chiave). La riga passa
--     a 'in_attesa'. L'AD non scrive mai prezzo, unità, stato, allergeni o ingredienti;
--  3. Nicola apre Admin → Schede dalle foto e, scheda per scheda, approva o scarta.
--     Approvata: la proposta va sulla bozza del negozio, che resta bozza, ma solo nei
--     campi che il negozio non ha toccato nel frattempo (`bozza_iniziale` dice com'era
--     la bozza appena nata). Scartata: la bozza resta com'è;
--  4. il negozio riceve un avviso, controlla, aggiunge allergeni e ingredienti e
--     pubblica lui.
--
-- La tabella la legge e la scrive solo il server (service_role): il negozio vede le
-- sue righe dalla rotta /api/seller/schede-dalle-foto, che filtra per seller_id.
--
-- Il prodotto si cancella solo da chi lo cancella (negozio o Admin): allora la sua scheda
-- va con lui (ON DELETE CASCADE), perché senza il prodotto non c'è niente da scrivere.
--
-- Una scheda aperta per prodotto: l'indice unico parziale impedisce due righe
-- 'da_scrivere' o 'in_attesa' sulla stessa bozza.
--
-- Il sito funziona anche prima di questa migrazione: la pagina del negozio e quella
-- di Admin dicono che la funzione si accende quando la tabella c'è.
--
-- Si può rieseguire. Niente DELETE. NON si applica da sola: la applica Nicola.
-- REVERSIBILE (si perdono le schede in attesa, le bozze dei prodotti restano):
--   DROP TABLE IF EXISTS public.schede_dalle_foto;

BEGIN;

CREATE TABLE IF NOT EXISTS public.schede_dalle_foto (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  seller_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  stato text NOT NULL DEFAULT 'da_scrivere',
  proposta jsonb,
  bozza_iniziale jsonb,
  nota text,
  creata_il timestamptz NOT NULL DEFAULT now(),
  proposta_il timestamptz,
  decisa_il timestamptz,
  decisa_da uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);

-- Rieseguibile anche su una tabella nata da una versione precedente di questo file,
-- quella senza la fotografia della bozza: la colonna si aggiunge se manca.
ALTER TABLE public.schede_dalle_foto ADD COLUMN IF NOT EXISTS bozza_iniziale jsonb;

ALTER TABLE public.schede_dalle_foto DROP CONSTRAINT IF EXISTS schede_dalle_foto_stato_ammesso;
ALTER TABLE public.schede_dalle_foto
  ADD CONSTRAINT schede_dalle_foto_stato_ammesso
  CHECK (stato IN ('da_scrivere', 'in_attesa', 'approvata', 'scartata'));

ALTER TABLE public.schede_dalle_foto DROP CONSTRAINT IF EXISTS schede_dalle_foto_nota_corta;
ALTER TABLE public.schede_dalle_foto
  ADD CONSTRAINT schede_dalle_foto_nota_corta
  CHECK (nota IS NULL OR char_length(nota) <= 500);

-- Una sola scheda aperta per bozza.
CREATE UNIQUE INDEX IF NOT EXISTS schede_dalle_foto_una_aperta_per_prodotto
  ON public.schede_dalle_foto (product_id)
  WHERE stato IN ('da_scrivere', 'in_attesa');

-- Le due code che si leggono: l'AD le 'da_scrivere', Nicola le 'in_attesa'.
CREATE INDEX IF NOT EXISTS schede_dalle_foto_per_stato
  ON public.schede_dalle_foto (stato, creata_il);

CREATE INDEX IF NOT EXISTS schede_dalle_foto_per_negozio
  ON public.schede_dalle_foto (seller_id, creata_il DESC);

-- Quando si cancella un prodotto, il database cerca TUTTE le sue schede (anche quelle già
-- decise) per cancellarle con lui: l'indice unico qui sopra copre solo quelle aperte.
CREATE INDEX IF NOT EXISTS schede_dalle_foto_per_prodotto
  ON public.schede_dalle_foto (product_id);

-- Ogni chiave esterna ha il suo indice (regola di casa, tests/sql/rls/14): chi ha deciso la scheda.
CREATE INDEX IF NOT EXISTS schede_dalle_foto_decisa_da
  ON public.schede_dalle_foto (decisa_da);

ALTER TABLE public.schede_dalle_foto ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.schede_dalle_foto FROM anon, authenticated;
GRANT ALL ON public.schede_dalle_foto TO service_role;

COMMENT ON TABLE public.schede_dalle_foto IS
  'Schede prodotto scritte dall''AD dalle foto del negozio e approvate una per una da Nicola in Admin (migrazione 999zr).';
COMMENT ON COLUMN public.schede_dalle_foto.stato IS
  'da_scrivere (il negozio ha mandato le foto) → in_attesa (l''AD ha scritto la proposta) → approvata o scartata (Nicola).';
COMMENT ON COLUMN public.schede_dalle_foto.bozza_iniziale IS
  'Com''era la bozza quando sono arrivate le foto (name, description, category_id, tags, attributes): all''approvazione entrano solo i campi che il negozio non ha toccato.';
COMMENT ON COLUMN public.schede_dalle_foto.proposta IS
  'La scheda proposta dall''AD: name, description, category_slug, subcategory_name, tags, attributes. Mai prezzo, unità, stato, allergeni, ingredienti.';

-- Il sito vede subito la tabella nuova, senza aspettare che lo schema si ricarichi da solo.
NOTIFY pgrst, 'reload schema';

COMMIT;
