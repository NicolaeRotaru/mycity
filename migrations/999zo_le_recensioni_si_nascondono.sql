-- =============================================================================
-- 999zo — LE RECENSIONI SI NASCONDONO, NON SI CANCELLANO (ondata 3, 03/12/2026)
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

-- 3b) Le funzioni che leggono coi permessi del proprietario ---------------------------
-- La regola di lettura del punto 2 non ferma una funzione SECURITY DEFINER: lei vede tutte
-- le righe. Per questo il filtro va scritto dentro, in ognuna. Sono tre:
--   · prodotti_con_voto_almeno (127) — il filtro «4 stelle e più» e «solo con recensioni»
--     del catalogo, aperto anche a chi non ha fatto l'accesso;
--   · andamento_del_negozio (999w) — il voto medio e il numero di recensioni che il
--     negoziante vede nella sua pagina;
--   · check_achievements_on_review (860) — il traguardo «Top rated» del negozio e quello
--     «5 recensioni» del cliente: una recensione tolta perché non genuina non li fa vincere.
-- Stessa firma, stessi permessi e stesso corpo delle definizioni di prima (CREATE OR REPLACE
-- li conserva): cambia solo «nascosta_il IS NULL». Per tornare indietro basta rieseguire il
-- blocco della migrazione indicata accanto a ogni nome.
CREATE OR REPLACE FUNCTION public.prodotti_con_voto_almeno(p_min numeric)
RETURNS TABLE(product_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT r.product_id
    FROM public.reviews r
   WHERE r.nascosta_il IS NULL
   GROUP BY r.product_id
  HAVING avg(r.rating)::numeric >= COALESCE(p_min, 0);
$function$;

CREATE OR REPLACE FUNCTION public.andamento_del_negozio()
 RETURNS TABLE(viste_30 bigint, viste_7 bigint, viste_oggi bigint, viste_per_prodotto jsonb, voto_medio numeric, recensioni bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH miei AS (
    SELECT id FROM public.products WHERE seller_id = (SELECT auth.uid())
  ),
  confini AS (
    SELECT now() - interval '30 days' AS da30,
           now() - interval '7 days'  AS da7,
           (((now() AT TIME ZONE 'Europe/Rome')::date)::timestamp AT TIME ZONE 'Europe/Rome') AS inizio_oggi
  ),
  visite AS (
    SELECT v.product_id, v.viewed_at
      FROM public.product_views v
      JOIN miei m ON m.id = v.product_id, confini c
     WHERE v.viewed_at >= c.da30
       -- 260 — le visite del negoziante stesso e degli amministratori non contano.
       AND (
         v.user_id IS NULL
         OR (
           v.user_id <> (SELECT auth.uid())
           AND NOT EXISTS (SELECT 1 FROM public.profiles a WHERE a.id = v.user_id AND a.role = 'admin')
         )
       )
  ),
  voti AS (
    -- 999zo — le recensioni nascoste non contano nel voto né nel numero.
    SELECT r.rating FROM public.store_reviews r WHERE r.store_id = (SELECT auth.uid()) AND r.nascosta_il IS NULL
    UNION ALL
    SELECT r.rating FROM public.reviews r JOIN miei m ON m.id = r.product_id WHERE r.nascosta_il IS NULL
  )
  SELECT
    (SELECT count(*) FROM visite)::bigint,
    (SELECT count(*) FROM visite, confini c WHERE visite.viewed_at >= c.da7)::bigint,
    (SELECT count(*) FROM visite, confini c WHERE visite.viewed_at >= c.inizio_oggi)::bigint,
    coalesce((SELECT jsonb_object_agg(product_id::text, n)
                FROM (SELECT product_id, count(*) AS n FROM visite GROUP BY product_id) x), '{}'::jsonb),
    -- onda3 R07-003 — le recensioni al negozio (come la pagina Recensioni) e ai suoi prodotti.
    (SELECT round(avg(t.rating)::numeric, 2) FROM voti t),
    (SELECT count(*) FROM voti)::bigint;
$function$;

CREATE OR REPLACE FUNCTION public.check_achievements_on_review()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_review_count int;
    v_seller_id uuid;
    v_seller_review_count int;
    v_seller_avg_rating numeric;
BEGIN
    IF TG_TABLE_NAME = 'store_reviews' THEN
        -- Recensione al negozio: il venditore e' il negozio recensito.
        v_seller_id := NEW.store_id;
    ELSE
        -- Buyer: 5 recensioni visibili (ai prodotti, come prima)
        SELECT COUNT(*) INTO v_review_count FROM public.reviews
         WHERE user_id = NEW.user_id AND nascosta_il IS NULL;
        IF v_review_count >= 5 THEN
            PERFORM public.unlock_achievement(NEW.user_id, 'reviewer_5');
        END IF;

        SELECT seller_id INTO v_seller_id FROM public.products WHERE id = NEW.product_id;
    END IF;

    -- Seller: Top rated (rating medio 4.5+ con almeno 10 recensioni visibili, ai prodotti E al negozio)
    IF v_seller_id IS NOT NULL THEN
        SELECT COUNT(*), AVG(voto)
          INTO v_seller_review_count, v_seller_avg_rating
          FROM (
                SELECT r.rating AS voto
                  FROM public.reviews r
                  JOIN public.products p ON p.id = r.product_id
                 WHERE p.seller_id = v_seller_id
                   AND r.nascosta_il IS NULL
                UNION ALL
                SELECT sr.rating
                  FROM public.store_reviews sr
                 WHERE sr.store_id = v_seller_id
                   AND sr.nascosta_il IS NULL
               ) tutte;
        IF v_seller_review_count >= 10 AND v_seller_avg_rating >= 4.5 THEN
            PERFORM public.unlock_achievement(v_seller_id, 'seller_top_rated');
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- 4) Lo staff cerca in fretta le nascoste --------------------------------------------
CREATE INDEX IF NOT EXISTS reviews_nascosta_il_idx ON public.reviews (nascosta_il) WHERE nascosta_il IS NOT NULL;
CREATE INDEX IF NOT EXISTS store_reviews_nascosta_il_idx ON public.store_reviews (nascosta_il) WHERE nascosta_il IS NOT NULL;

notify pgrst, 'reload schema';
