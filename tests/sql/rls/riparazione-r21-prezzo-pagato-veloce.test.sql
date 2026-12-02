-- =============================================================================
-- Il prezzo che si paga resta veloce con un catalogo grande (20.000 prodotti)
-- =============================================================================
--   tests/sql/harness/apply.sh mycity_test && psql -d mycity_test -f <questo file>
--
-- La griglia ordina e taglia su `prezzo_pagato` (migrazione 911). La prima versione era una funzione
-- con SET search_path e una sotto-ricerca: Postgres non la srotolava e, da anon, con 20.000 prodotti
-- «minimo 10 € e prezzo crescente» durava 4-5 s, oltre il limite di 3 s di anon (errore 57014).
-- La cura è che `prezzo_pagato` si srotoli nella query. Qui, da anon e sulle tre letture vere della
-- griglia (A «minimo 10 € e prezzo crescente», 24 righe; B «fra 10 e 20 € e prezzo decrescente», la
-- colonna tre volte nella stessa domanda; C il conteggio di «minimo 10 €»):
-- ① nel piano di A, B e C `prezzo_pagato` non compare come funzione chiamata: è srotolata. Nello
--    stesso piano la copia lenta compare: il controllo vede il guasto.
-- ② A, B e C girano davvero sui 20.000 prodotti con il contatore delle chiamate acceso: `prezzo_pagato`
--    è chiamata 0 volte, `sconto_che_si_paga` almeno una volta per ogni prodotto che anon vede (le
--    letture hanno calcolato il prezzo di tutto il catalogo). La copia lenta nella stessa lettura è
--    contata: il contatore vede il guasto.
-- ③ A, ④ B, ⑤ C finiscono sotto i 3 s; su una macchina più lenta, almeno due volte più veloci della
--    copia lenta, misurate alternate sulla stessa macchina.
-- Tutto con ROLLBACK.
--
-- 1/12/2026 — IL VERDETTO SULLA CURA STA SUL PIANO E SUI CONTEGGI, NON SUL CRONOMETRO.
-- Sul commit dd63839 di main la prova è caduta due volte di fila senza nessun difetto: «minimo 10 € e
-- prezzo crescente» 4806 ms, la copia lenta 13382 ms, 2,8 volte; il conteggio 3194 ms contro 7949,
-- 2,5 volte. Il tetto era «tre volte più veloce», tarato su Postgres 16, dove la cura vale di più
-- (da 4 a 7 volte nella prova del 28/11; da 3,4 a 4,4 rimisurato il 2/12). Su Postgres 17, quello
-- della CI e della produzione, la cura vale da 2,4 a 3,8 volte (CI e Postgres locale, da 20.000 a
-- 100.000 prodotti): il tre stava DENTRO quello che la cura dà, e la prova era rossa
-- o verde a seconda della macchina. Misurare anche la copia lenta tre volte, alternata, non basta: i
-- tempi sulla CI erano già fermi (4806, 4778, 4871 ms), il 2,8 è quello che la cura vale su quella
-- macchina, non rumore. Un catalogo più grande non allarga la distanza (3,2-3,5 volte con 20.000
-- prodotti, 3,5-3,8 con 50.000, 3,1-3,6 con 100.000) e moltiplica i tempi per 2,5 e per 5.
-- Il piano e i conteggi non dipendono dalla macchina: senza la cura (SET search_path, o la
-- sotto-ricerca dentro `prezzo_pagato`) ① e ② sono rossi ovunque. Il cronometro resta, come
-- controllo in più: senza la cura le due letture sono la stessa (da 0,97 a 1,07 volte), con la cura
-- almeno 2,4 volte; il due sta in mezzo, con margine da tutte e due le parti. Attenzione: la
-- sotto-ricerca senza SET è veloce quanto la cura (2,8-3,0 s contro 2,6-2,7 s sul Postgres locale),
-- quindi il cronometro da solo non la vedrebbe mai: per questo il verdetto è di ① e ②.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon;

INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT ('e7100000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'negozio-veloce-' || g || '@test.it', '{"role":"seller"}'
  FROM generate_series(1, 40) g;

-- Un negozio su cinque è in modalità demo (709): conta anche la regola della vetrina.
UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', role = 'seller', store_name = 'Bottega grande',
       visibile_senza_abbonamento = (right(id::text, 2)::int % 5 <> 0)
 WHERE id::text LIKE 'e7100000-%';

INSERT INTO public.categories (id, slug, name)
SELECT ('e7300000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'r21-veloce-' || g, 'Categoria veloce ' || g
  FROM generate_series(1, 10) g;

INSERT INTO public.products (seller_id, name, description, price, stock, status, images, category_id)
SELECT ('e7100000-0000-0000-0000-' || lpad((1 + g % 40)::text, 12, '0'))::uuid,
       'Prodotto ' || g, 'x', round((1 + (g * 7919 % 6000) / 100.0)::numeric, 2), 5, 'available', '[]'::jsonb,
       ('e7300000-0000-0000-0000-' || lpad((1 + g % 10)::text, 12, '0'))::uuid
  FROM generate_series(1, 20000) g;

INSERT INTO public.seller_promotions (seller_id, title, scope, category_id, discount_percent, status, starts_at, ends_at)
SELECT ('e7100000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'Promo ' || g,
       CASE WHEN g % 2 = 0 THEN 'store' ELSE 'category' END,
       CASE WHEN g % 2 = 0 THEN NULL ELSE ('e7300000-0000-0000-0000-' || lpad((1 + g % 10)::text, 12, '0'))::uuid END,
       10 + g, 'active', now() - interval '1 day', now() + interval '7 days'
  FROM generate_series(1, 12) g;

INSERT INTO public.seller_promotions (seller_id, title, scope, product_ids, discount_percent, status, starts_at, ends_at)
SELECT 'e7100000-0000-0000-0000-000000000020', 'Elenco', 'products', array_agg(p.id), 25, 'active',
       now() - interval '1 day', now() + interval '7 days'
  FROM (SELECT id FROM public.products WHERE seller_id = 'e7100000-0000-0000-0000-000000000020' LIMIT 30) p;

ANALYZE public.products;
ANALYZE public.seller_promotions;
ANALYZE public.profiles;

-- LA COPIA LENTA DI CONTROLLO: `prezzo_pagato` com'è adesso, più SET search_path, quindi NON
-- srotolabile (il guasto che questa prova deve scoprire). Nasce nella transazione e sparisce col
-- ROLLBACK. Serve a due cose: dimostra che ① e ② vedono una funzione non srotolata (se non la
-- vedessero, il loro verde non direbbe niente) ed è il metro dei tempi su una macchina lenta.
DO $c$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.prezzo_pagato(public.products)'::regprocedure);
  d := replace(d, 'FUNCTION public.prezzo_pagato(', 'FUNCTION public.prezzo_pagato_controllo_lento(');
  d := regexp_replace(d, '\s+AS \$function\$', E'\n SET search_path TO ''public''\nAS $function$');
  EXECUTE d;
END $c$;
GRANT EXECUTE ON FUNCTION public.prezzo_pagato_controllo_lento(public.products) TO anon;

-- Il contatore delle chiamate (pg_stat_xact_user_functions) conta solo le funzioni chiamate davvero:
-- una funzione srotolata nella query non è mai chiamata, quindi non è contata. Si accende solo per ②
-- e si spegne prima dei tempi.
SET LOCAL track_functions = 'all';

DO $$
DECLARE
  letture text[][] := ARRAY[
    ['A', 'SELECT p.id FROM public.products p WHERE p.status = ''available'' AND public.prezzo_pagato(p) >= 10 ORDER BY public.prezzo_pagato(p), p.price, p.id LIMIT 24'],
    ['B', 'SELECT p.id FROM public.products p WHERE p.status = ''available'' AND public.prezzo_pagato(p) >= 10 AND public.prezzo_pagato(p) <= 20 ORDER BY public.prezzo_pagato(p) DESC, p.price DESC, p.id LIMIT 24'],
    ['C', 'SELECT count(*) FROM public.products p WHERE p.status = ''available'' AND public.prezzo_pagato(p) >= 10']
  ];
  nomi text[] := ARRAY[
    '③ anon, 20.000 prodotti: minimo 10 € e prezzo crescente sotto i 3 s (o 2 volte più veloce della copia lenta, alternate)',
    '④ anon, 20.000 prodotti: fra 10 e 20 € e prezzo decrescente sotto i 3 s (o 2 volte più veloce della copia lenta, alternate)',
    '⑤ anon, 20.000 prodotti: conteggio di minimo 10 € sotto i 3 s (o 2 volte più veloce della copia lenta, alternate)'
  ];
  -- Il limite di anon in produzione, e quante volte la cura deve battere la copia lenta quando la
  -- macchina è più lenta della produzione (perché due: vedi l'intestazione).
  limite_ms constant numeric := 3000;
  volte constant numeric := 2;
  f_pagato constant oid := 'public.prezzo_pagato(public.products)'::regprocedure;
  f_sconto constant oid := 'public.sconto_che_si_paga(uuid, uuid, uuid)'::regprocedure;
  f_lento constant oid := 'public.prezzo_pagato_controllo_lento(public.products)'::regprocedure;
  q text;
  q_lenta text;
  riga text;
  piano text;
  piano_lento text;
  srotolata int := 0;
  lenta_vista int := 0;
  prima_p bigint; prima_s bigint;
  chiamate_p text := '';
  chiamate_s text := '';
  conteggi_ok boolean := true;
  visibili bigint;
  visibili_negozio bigint;
  chiamate_lenta bigint;
  inizio timestamptz;
  ms numeric;
  migliore numeric;
  migliore_alternata numeric;
  lento numeric;
  tempi text;
  tempi_alternati text;
  n bigint;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  SET LOCAL ROLE anon;

  -- ① Il piano delle tre letture: prezzo_pagato srotolata; la copia lenta chiamata riga per riga.
  FOR i IN 1..3 LOOP
    q := letture[i][2];
    q_lenta := replace(q, 'public.prezzo_pagato(', 'public.prezzo_pagato_controllo_lento(');
    piano := ''; piano_lento := '';
    FOR riga IN EXECUTE 'EXPLAIN (VERBOSE) ' || q LOOP piano := piano || riga || E'\n'; END LOOP;
    FOR riga IN EXECUTE 'EXPLAIN (VERBOSE) ' || q_lenta LOOP piano_lento := piano_lento || riga || E'\n'; END LOOP;
    IF position('prezzo_pagato(' in piano) = 0 THEN srotolata := srotolata + 1; END IF;
    IF position('prezzo_pagato_controllo_lento(' in piano_lento) > 0 THEN lenta_vista := lenta_vista + 1; END IF;
  END LOOP;
  INSERT INTO esiti VALUES ('① anon: nel piano delle tre letture della griglia prezzo_pagato è srotolata (la copia lenta no, e il controllo la vede)',
    srotolata = 3 AND lenta_vista = 3,
    'srotolata in ' || srotolata || ' letture su 3; copia lenta chiamata riga per riga in ' || lenta_vista || ' su 3');

  -- ② Le tre letture vere, una volta ciascuna, con il contatore acceso.
  SELECT count(*) INTO visibili FROM public.products p WHERE p.status = 'available';
  FOR i IN 1..3 LOOP
    prima_p := coalesce(pg_stat_get_xact_function_calls(f_pagato), 0);
    prima_s := coalesce(pg_stat_get_xact_function_calls(f_sconto), 0);
    EXECUTE letture[i][2];
    prima_p := coalesce(pg_stat_get_xact_function_calls(f_pagato), 0) - prima_p;
    prima_s := coalesce(pg_stat_get_xact_function_calls(f_sconto), 0) - prima_s;
    chiamate_p := chiamate_p || letture[i][1] || ' ' || prima_p || ' ';
    chiamate_s := chiamate_s || letture[i][1] || ' ' || prima_s || ' ';
    conteggi_ok := conteggi_ok AND prima_p = 0 AND prima_s >= visibili;
  END LOOP;
  -- La copia lenta, nella lettura C ristretta a un negozio (basta a vedere che il contatore la conta).
  SELECT count(*) INTO visibili_negozio FROM public.products p
   WHERE p.status = 'available' AND p.seller_id = 'e7100000-0000-0000-0000-000000000001';
  chiamate_lenta := coalesce(pg_stat_get_xact_function_calls(f_lento), 0);
  PERFORM count(*) FROM public.products p
   WHERE p.status = 'available' AND p.seller_id = 'e7100000-0000-0000-0000-000000000001'
     AND public.prezzo_pagato_controllo_lento(p) >= 10;
  chiamate_lenta := coalesce(pg_stat_get_xact_function_calls(f_lento), 0) - chiamate_lenta;
  INSERT INTO esiti VALUES ('② anon, 20.000 prodotti: prezzo_pagato chiamata 0 volte, sconto_che_si_paga una volta per prodotto (e il contatore vede la copia lenta)',
    conteggi_ok AND visibili > 0 AND visibili_negozio > 0 AND chiamate_lenta >= visibili_negozio,
    'prezzo_pagato ' || trim(chiamate_p) || '; sconto_che_si_paga ' || trim(chiamate_s) || ' su ' || visibili
      || ' prodotti visibili; copia lenta ' || chiamate_lenta || ' chiamate su ' || visibili_negozio || ' prodotti di un negozio');

  -- Contatore spento: i tempi si misurano come li vede anon in produzione.
  RESET ROLE;
  SET LOCAL track_functions = 'none';
  SET LOCAL ROLE anon;

  -- ③ ④ ⑤ I tempi.
  -- Prima la lettura da sola, fino a tre giri, conta la più veloce: sulle macchine condivise della CI
  -- un giro solo poteva sforare per il rumore. Se sta sotto i 3 s vale il limite di produzione.
  -- Se nessun giro ci sta, la macchina è più lenta della produzione: la lettura e la stessa lettura
  -- con la copia lenta girano alternate (lenta, curata) per tre volte, e si confronta la più veloce
  -- di ciascuna: il rumore della macchina pesa uguale sulle due.
  FOR i IN 1..3 LOOP
    q := letture[i][2];
    q_lenta := replace(q, 'public.prezzo_pagato(', 'public.prezzo_pagato_controllo_lento(');
    migliore := NULL; tempi := '';
    FOR giro IN 1..3 LOOP
      inizio := clock_timestamp();
      IF letture[i][1] = 'C' THEN EXECUTE q INTO n; ELSE EXECUTE q; END IF;
      ms := round(extract(epoch FROM clock_timestamp() - inizio) * 1000);
      tempi := tempi || ms || ' ';
      migliore := least(coalesce(migliore, ms), ms);
      EXIT WHEN migliore < limite_ms;
    END LOOP;
    lento := NULL; migliore_alternata := NULL; tempi_alternati := '';
    IF migliore >= limite_ms THEN
      FOR giro IN 1..3 LOOP
        inizio := clock_timestamp();
        EXECUTE q_lenta;
        ms := round(extract(epoch FROM clock_timestamp() - inizio) * 1000);
        lento := least(coalesce(lento, ms), ms);
        tempi_alternati := tempi_alternati || 'lenta ' || ms || ' / ';
        inizio := clock_timestamp();
        EXECUTE q;
        ms := round(extract(epoch FROM clock_timestamp() - inizio) * 1000);
        migliore_alternata := least(coalesce(migliore_alternata, ms), ms);
        tempi_alternati := tempi_alternati || 'curata ' || ms || ', ';
      END LOOP;
    END IF;
    INSERT INTO esiti VALUES (nomi[i],
      (migliore < limite_ms OR migliore_alternata * volte <= lento) AND (letture[i][1] <> 'C' OR n > 0),
      tempi || 'ms'
        || CASE WHEN letture[i][1] = 'C' THEN ', ' || n || ' prodotti' ELSE '' END
        || coalesce('; alternate: ' || rtrim(tempi_alternati, ', ') || ' ms → migliori ' || migliore_alternata
                    || ' contro ' || lento || ' ms, ' || round(lento / nullif(migliore_alternata, 0), 2) || ' volte', ''));
  END LOOP;

  RESET ROLE;
END $$;

DO $$
DECLARE r record; rossi int;
BEGIN
  FOR r IN SELECT * FROM esiti ORDER BY nome LOOP
    RAISE INFO '%  %  — %', CASE WHEN r.ok THEN 'ok  ' ELSE 'ROTTO' END, r.nome, r.dettaglio;
  END LOOP;
  SELECT count(*) INTO rossi FROM esiti WHERE ok IS NOT TRUE;
  IF rossi > 0 THEN
    RAISE EXCEPTION '% controlli su % sono rossi', rossi, (SELECT count(*) FROM esiti);
  END IF;
  RAISE INFO 'tutti verdi: % controlli', (SELECT count(*) FROM esiti);
END $$;

ROLLBACK;
