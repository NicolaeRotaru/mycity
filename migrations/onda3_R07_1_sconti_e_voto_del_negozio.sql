-- =============================================================================
-- onda3 R07 — SCONTI E VOTO DEL NEGOZIO
-- =============================================================================
-- (Nome provvisorio: la regia lo rinumera.) Una sola migrazione per le voci di
-- R07 che toccano il database, perche' i nomi liberi sono pochi. Ogni sezione
-- porta il numero della sua voce, si puo' rieseguire e non dipende dalle altre.
-- =============================================================================

BEGIN;

-- =============================================================================
-- ① R07-003 — IN ANALISI IL VOTO MEDIO E' QUELLO DELLE RECENSIONI AL NEGOZIO
-- =============================================================================
-- Il difetto: `andamento_del_negozio` (ultima definizione: 260) calcolava voto
-- medio e numero di recensioni solo da `public.reviews`, le recensioni ai
-- singoli prodotti. I clienti oggi recensiscono il negozio (`store_reviews`):
-- un negozio con tre recensioni leggeva in Analisi «Nessuna recensione»,
-- mentre la pagina Recensioni accanto (app/seller/reviews/page.tsx) ne contava
-- tre, con la loro media. Due numeri diversi per la stessa cosa.
--
-- Ora voto e conteggio contano le recensioni al negozio (`store_reviews` con
-- store_id = auth.uid(), le stesse della pagina Recensioni) INSIEME a quelle
-- ai suoi prodotti, che restavano gia' nel conto: una media unica, pesata per
-- recensione. La pagina Analisi lo dice sotto il numero («al negozio e ai
-- prodotti»), come chiedeva la voce quando si sommano. Un negozio con sole
-- recensioni al negozio legge la stessa media della pagina Recensioni. Il
-- resto della funzione e' identico alla 260; CREATE OR REPLACE tiene i
-- permessi scritti dalla 425.
--
-- Indietro: rieseguire la definizione della 260.
-- LA PROVA: tests/sql/rls/onda3-r07-l-analisi-conta-le-recensioni-del-negozio.test.sql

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
    SELECT r.rating FROM public.store_reviews r WHERE r.store_id = (SELECT auth.uid())
    UNION ALL
    SELECT r.rating FROM public.reviews r JOIN miei m ON m.id = r.product_id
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

COMMIT;

NOTIFY pgrst, 'reload schema';
