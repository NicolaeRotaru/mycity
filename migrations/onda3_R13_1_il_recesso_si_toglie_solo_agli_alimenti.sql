-- onda3_R13_1_il_recesso_si_toglie_solo_agli_alimenti.sql
-- (nome provvisorio dell'onda 3: il regista lo rinumera)
--
-- 28/11/2026 (R13-002, onda 3) — «ESCLUSO DAL RECESSO» SOLO SU UN ALIMENTO.
--
-- La spunta `products.non_recedibile` (migrazione 180) era un interruttore libero
-- del negozio, senza nessun legame col tipo di bene: una merceria poteva spuntarla
-- su un maglione da 60 €, e al ripensamento il sito rifiutava il reso scrivendo
-- che il maglione «è fresco» e che la legge lo esclude. L'elenco dell'art. 59 del
-- Codice del Consumo è chiuso, e il fatto firmato `legale.recesso-esclusi` esclude
-- solo i freschi che si deteriorano in fretta e quello che si prepara su
-- ordinazione: «su tutto il resto il recesso resta di 14 giorni».
--
-- Da qui la spunta vale solo per un prodotto della categoria Alimentari, di una
-- sua sottocategoria, di una categoria dei freschi o di una categoria con
-- l'obbligo degli allergeni (363). Il sito lo controlla nel modulo e nella porta
-- del venditore (lib/ordini/recesso.ts, `categoriaAlimentare`); qui lo ripete il
-- database per chi scrive `products` senza passare di là (il browser col suo
-- permesso per riga, salva_prodotto_e_varianti, il caricamento da file):
--   ① mettere la spunta su un prodotto che non è un alimento si rifiuta (23514);
--   ② un prodotto spuntato spostato fuori dagli alimenti, o una spunta rimasta da
--     prima su un non alimento, perde la spunta invece di bloccare il salvataggio;
--   ③ le spunte già messe su prodotti non alimentari si tolgono adesso: per quei
--     prodotti il cliente torna ad avere i suoi 14 giorni, e il reso lo decide
--     il negozio come per ogni altro prodotto.
--
-- Non dipende dalla 363: la colonna dell'obbligo si legge da `to_jsonb`, cosi'
-- la funzione regge anche dove la 363 non e' applicata. Idempotente.
-- Si annulla con:
--   DROP TRIGGER IF EXISTS il_recesso_si_toglie_solo_agli_alimenti ON public.products;
--   DROP FUNCTION IF EXISTS public.il_recesso_si_toglie_solo_agli_alimenti();
--   DROP FUNCTION IF EXISTS public.categoria_alimentare_per_il_recesso(uuid);
-- (le spunte tolte al punto ③ non tornano: erano proprio il difetto).

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS non_recedibile boolean NOT NULL DEFAULT false;

-- La categoria (o uno dei suoi padri) e' degli alimenti? Senza categoria: no.
-- Gli stessi nomi di CATEGORIE_DEPERIBILI (lib/ordini/recesso-per-categoria.ts).
CREATE OR REPLACE FUNCTION public.categoria_alimentare_per_il_recesso(p_categoria uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = public
AS $$
  WITH RECURSIVE risali(id, parent_id, alimento, passi) AS (
    SELECT c.id, c.parent_id,
           c.slug IN ('alimentari', 'panificio', 'alimentari-dolci', 'salumeria',
                      'alimentari-latticini', 'alimentari-pasta-fresca', 'frutta-verdura')
           OR coalesce((to_jsonb(c) ->> 'richiede_dichiarazioni_alimentari')::boolean, false),
           1
      FROM public.categories c
     WHERE c.id = p_categoria
    UNION ALL
    SELECT c.id, c.parent_id,
           c.slug IN ('alimentari', 'panificio', 'alimentari-dolci', 'salumeria',
                      'alimentari-latticini', 'alimentari-pasta-fresca', 'frutta-verdura')
           OR coalesce((to_jsonb(c) ->> 'richiede_dichiarazioni_alimentari')::boolean, false),
           r.passi + 1
      FROM public.categories c
      JOIN risali r ON c.id = r.parent_id
     WHERE r.passi < 20 -- un cerchio nei dati (A dentro B dentro A) non gira per sempre
  )
  SELECT coalesce(bool_or(alimento), false) FROM risali;
$$;

COMMENT ON FUNCTION public.categoria_alimentare_per_il_recesso(uuid) IS
  'R13-002: la categoria (o un suo padre) e'' degli alimenti, l''unico posto dove la spunta «escluso dal recesso» vale (fatto legale.recesso-esclusi).';

CREATE OR REPLACE FUNCTION public.il_recesso_si_toglie_solo_agli_alimenti()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NOT coalesce(NEW.non_recedibile, false) THEN
    RETURN NEW;
  END IF;
  IF public.categoria_alimentare_per_il_recesso(NEW.category_id) THEN
    RETURN NEW;
  END IF;
  -- ② Era gia' spuntato: spostato fuori dagli alimenti, o una spunta rimasta da prima.
  -- La spunta cade, il salvataggio passa (salva_prodotto_e_varianti riscrive la colonna
  -- anche quando non cambia: rifiutare qui fermerebbe ogni salvataggio di quel prodotto).
  IF TG_OP = 'UPDATE' AND coalesce(OLD.non_recedibile, false) THEN
    NEW.non_recedibile := false;
    RETURN NEW;
  END IF;
  -- ① Mettere la spunta su un prodotto che non e' un alimento.
  RAISE EXCEPTION 'Si può escludere dal recesso solo un alimento fresco o preparato su ordinazione (categoria Alimentari): per gli altri prodotti il cliente ha 14 giorni per ripensarci.'
    USING ERRCODE = '23514';
END
$$;

COMMENT ON FUNCTION public.il_recesso_si_toglie_solo_agli_alimenti() IS
  'R13-002: products.non_recedibile vale solo sugli alimenti (art. 59 lett. c-d Cod. Cons., fatto legale.recesso-esclusi).';

REVOKE ALL ON FUNCTION public.il_recesso_si_toglie_solo_agli_alimenti() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS il_recesso_si_toglie_solo_agli_alimenti ON public.products;
CREATE TRIGGER il_recesso_si_toglie_solo_agli_alimenti
  BEFORE INSERT OR UPDATE OF non_recedibile, category_id ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.il_recesso_si_toglie_solo_agli_alimenti();

-- ③ Le spunte gia' messe fuori dagli alimenti si tolgono.
UPDATE public.products p
   SET non_recedibile = false
 WHERE p.non_recedibile
   AND NOT public.categoria_alimentare_per_il_recesso(p.category_id);

-- =============================================================================
-- 28/11/2026 (R13-021, onda 3) — LA SCHEDA CAMBIATA DOPO LA VENDITA NON TOGLIE IL
-- RECESSO A CHI AVEVA GIA' COMPRATO.
--
-- La rotta dei resi legge l'esclusione del prodotto com'e' ADESSO: il negozio
-- spunta «escluso dal recesso» dopo qualche vendita (o sposta il prodotto in una
-- categoria dei freschi, o lo segna «Frigorifero»), e anche chi aveva comprato
-- prima, quando la scheda gli prometteva i 14 giorni, si vede rifiutare il
-- ripensamento (art. 49 c.1 lett. m Cod. Cons.: l'esclusione va detta prima del
-- contratto). Da qui il prodotto ricorda QUANDO e' cambiato l'ultima volta cio' che
-- decide il recesso: la spunta che si accende, la categoria, la conservazione.
-- La rotta (lib/ordini/recesso.ts, `comeAllAcquisto`) non applica nessuna
-- esclusione di quel prodotto agli ordini nati PRIMA: il reso nasce e decide il
-- negozio. Le spunte gia' accese oggi non sanno da quando lo sono: valgono dagli
-- ordini nati dopo questa migrazione (gli ordini vecchi restano recedibili).
-- Si annulla con:
--   DROP TRIGGER IF EXISTS recesso_cambiato_il_si_segna ON public.products;
--   DROP FUNCTION IF EXISTS public.recesso_cambiato_il_si_segna();
--   ALTER TABLE public.products DROP COLUMN IF EXISTS recesso_cambiato_il;
-- =============================================================================

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS recesso_cambiato_il timestamptz;

COMMENT ON COLUMN public.products.recesso_cambiato_il IS
  'R13-021: quando e'' cambiato l''ultima volta cio'' che decide il recesso (spunta accesa, categoria, conservazione). Le esclusioni valgono solo per gli ordini nati dopo.';

-- La conservazione come la scrive il modulo o il caricamento da file (chiave libera nelle maiuscole).
CREATE OR REPLACE FUNCTION public.conservazione_del_prodotto(p_attributi jsonb)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = public
AS $$
  SELECT string_agg(lower(btrim(value)), '|' ORDER BY value)
    FROM jsonb_each_text(CASE WHEN jsonb_typeof(p_attributi) = 'object' THEN p_attributi ELSE '{}'::jsonb END)
   WHERE lower(btrim(key)) = 'conservazione';
$$;

CREATE OR REPLACE FUNCTION public.recesso_cambiato_il_si_segna()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.recesso_cambiato_il := now();
    RETURN NEW;
  END IF;
  IF (coalesce(NEW.non_recedibile, false) AND NOT coalesce(OLD.non_recedibile, false))
     OR NEW.category_id IS DISTINCT FROM OLD.category_id
     OR public.conservazione_del_prodotto(NEW.attributes) IS DISTINCT FROM public.conservazione_del_prodotto(OLD.attributes) THEN
    NEW.recesso_cambiato_il := now();
  ELSE
    -- Nessuno lo sposta a mano: resta quello che era.
    NEW.recesso_cambiato_il := OLD.recesso_cambiato_il;
  END IF;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.recesso_cambiato_il_si_segna() FROM PUBLIC, anon, authenticated;

-- Il nome viene dopo «il_recesso_si_toglie_solo_agli_alimenti» (i BEFORE girano in ordine
-- alfabetico): la data si segna sulla spunta come l'ha lasciata il guardiano degli alimenti.
-- Solo sulle colonne che contano (non a ogni scorta che scende), piu' la data stessa: chi la
-- riscrive a mano dal browser se la vede rimettere com'era.
DROP TRIGGER IF EXISTS recesso_cambiato_il_si_segna ON public.products;
CREATE TRIGGER recesso_cambiato_il_si_segna
  BEFORE INSERT OR UPDATE OF non_recedibile, category_id, attributes, recesso_cambiato_il ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.recesso_cambiato_il_si_segna();

-- Le spunte accese oggi non sanno da quando: valgono dagli ordini nati da adesso.
UPDATE public.products
   SET recesso_cambiato_il = now()
 WHERE non_recedibile AND recesso_cambiato_il IS NULL;
