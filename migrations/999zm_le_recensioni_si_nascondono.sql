-- =============================================================================
-- 999zm — LE RECENSIONI SI NASCONDONO, NON SI CANCELLANO (ondata 3, 03/12/2026)
-- =============================================================================
-- I Termini promettono di togliere le recensioni non genuine. Fino a qui una recensione
-- si poteva solo cancellare: la regola della casa è «non si cancella niente, si archivia».
-- Adesso una recensione segnalata e accolta resta nel database con la data, chi l'ha
-- nascosta e il perché. Il pubblico non la vede più e non conta nelle medie; lo staff
-- la vede sempre e la può rimettere visibile (nascosta_il torna nullo).
--
-- Il sito funziona anche prima di questa migrazione: senza le colonne il codice mostra
-- le recensioni come prima e il tasto «Nascondi» dice che serve questa modifica.
-- Niente DELETE, niente colonne tolte. Si può rifare due volte senza danni.

-- 1) Le tre colonne, su tutte e due le tabelle delle recensioni ------------------------
ALTER TABLE IF EXISTS public.reviews ADD COLUMN IF NOT EXISTS nascosta_il timestamptz;
ALTER TABLE IF EXISTS public.reviews ADD COLUMN IF NOT EXISTS nascosta_da uuid;
ALTER TABLE IF EXISTS public.reviews ADD COLUMN IF NOT EXISTS motivo_nascosta text;
ALTER TABLE IF EXISTS public.store_reviews ADD COLUMN IF NOT EXISTS nascosta_il timestamptz;
ALTER TABLE IF EXISTS public.store_reviews ADD COLUMN IF NOT EXISTS nascosta_da uuid;
ALTER TABLE IF EXISTS public.store_reviews ADD COLUMN IF NOT EXISTS motivo_nascosta text;

-- 2) Chi legge: il pubblico solo le visibili, l'amministratore tutte -------------------
-- Regola RESTRITTIVA: si somma (in AND) alle regole di lettura che ci sono già (prodotto in
-- vetrina, negozio in vetrina) senza riscriverle. Vale per anon e authenticated; il client di
-- servizio la salta, e per questo le rotte che lo usano filtrano nel codice.
DO $$
BEGIN
  IF to_regclass('public.reviews') IS NOT NULL THEN
    DROP POLICY IF EXISTS recensioni_nascoste_solo_staff ON public.reviews;
    CREATE POLICY recensioni_nascoste_solo_staff ON public.reviews
      AS RESTRICTIVE FOR SELECT TO anon, authenticated
      USING (nascosta_il IS NULL OR public.is_admin());
  END IF;
  IF to_regclass('public.store_reviews') IS NOT NULL THEN
    DROP POLICY IF EXISTS recensioni_nascoste_solo_staff ON public.store_reviews;
    CREATE POLICY recensioni_nascoste_solo_staff ON public.store_reviews
      AS RESTRICTIVE FOR SELECT TO anon, authenticated
      USING (nascosta_il IS NULL OR public.is_admin());
  END IF;
END $$;

-- 3) Le medie e i conteggi contano solo le visibili -----------------------------------
-- Stessa firma e stessi permessi della 052 (CREATE OR REPLACE li conserva): in più il
-- filtro esplicito, così la media è giusta anche quando la chiede l'amministratore.
create or replace function public.product_rating_stats(p_product_ids uuid[])
returns table(product_id uuid, avg numeric, count integer)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select r.product_id, avg(r.rating)::numeric as avg, count(*)::int as count
  from public.reviews r
  where r.product_id = any(p_product_ids)
    and r.nascosta_il is null
  group by r.product_id;
$$;

create or replace function public.store_review_stats(p_store_ids uuid[])
returns table(store_id uuid, avg numeric, count integer)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select sr.store_id, avg(sr.rating)::numeric as avg, count(*)::int as count
  from public.store_reviews sr
  where sr.store_id = any(p_store_ids)
    and sr.nascosta_il is null
  group by sr.store_id;
$$;

-- 4) Lo staff cerca in fretta le nascoste --------------------------------------------
CREATE INDEX IF NOT EXISTS reviews_nascosta_il_idx ON public.reviews (nascosta_il) WHERE nascosta_il IS NOT NULL;
CREATE INDEX IF NOT EXISTS store_reviews_nascosta_il_idx ON public.store_reviews (nascosta_il) WHERE nascosta_il IS NOT NULL;

notify pgrst, 'reload schema';
