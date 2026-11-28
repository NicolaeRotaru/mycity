-- 999zb_il_recesso_si_toglie_solo_agli_alimenti.sql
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
-- 28/11/2026 (R13-021, onda 3, rifatta dopo il collaudo) — L'ESCLUSIONE DAL
-- RECESSO SI LEGGE COM'ERA QUANDO IL CLIENTE HA COMPRATO.
--
-- La rotta dei resi leggeva l'esclusione del prodotto com'e' ADESSO: il negozio
-- spunta «escluso dal recesso» dopo qualche vendita (o sposta il prodotto fra i
-- freschi, o lo segna «Frigorifero»), e anche chi aveva comprato quando la scheda
-- prometteva i 14 giorni si vedeva rifiutare il ripensamento (art. 49 c.1 lett. m
-- Cod. Cons.: l'esclusione va detta prima del contratto).
--
-- La prima versione segnava sul prodotto una data a ogni cambio di categoria o di
-- conservazione e, per gli ordini nati prima, toglieva TUTTE le esclusioni: un pane
-- del Panificio a cui il forno aggiungeva «Conservazione: Luogo fresco e asciutto»
-- tornava recedibile per «Cambio idea» (collaudo). E la timbratura una tantum
-- girava dopo il suo trigger, che la annullava.
--
-- Adesso ogni riga d'ordine porta una copia di quello che decide il recesso, presa
-- dal prodotto quando la riga nasce: la categoria, la conservazione (solo quella
-- chiave, scritta come capita) e la spunta del negozio. La regola resta una sola,
-- nel sito (lib/ordini/recesso-per-categoria.ts e lib/ordini/recesso.ts): la rotta
-- la applica alla copia invece che al prodotto di oggi. Cosi' non si toglie
-- un'esclusione che c'era all'acquisto e non se ne aggiunge una arrivata dopo.
--   ① la copia la scrive il database, a ogni riga nuova, da qualunque strada
--     (cassa in contanti, webhook della carta, riga scritta da un tentativo
--     ripreso): chi inserisce non la puo' scegliere;
--   ② una volta scritta non cambia piu';
--   ③ le righe che esistono gia' la prendono adesso dal prodotto com'e' oggi: per
--     loro e' la fotografia piu' vicina all'acquisto che si possa avere (cambi
--     arrivati prima di questa migrazione non si possono piu' sapere).
-- Il sito regge anche prima di questa migrazione: senza la copia legge il prodotto
-- com'e', come prima.
-- Si annulla con:
--   DROP TRIGGER IF EXISTS order_items_recesso_all_acquisto ON public.order_items;
--   DROP FUNCTION IF EXISTS public.order_items_recesso_all_acquisto();
--   DROP FUNCTION IF EXISTS public.recesso_del_prodotto_adesso(uuid);
--   ALTER TABLE public.order_items DROP COLUMN IF EXISTS recesso_all_acquisto;
-- =============================================================================

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS recesso_all_acquisto jsonb;

COMMENT ON COLUMN public.order_items.recesso_all_acquisto IS
  'R13-021: quello che decideva il recesso quando la riga e'' nata: {category_id, attributes (solo la conservazione), non_recedibile}. La scrive il database; non cambia.';

-- La fotografia di oggi del prodotto: categoria, conservazione, spunta. NULL se il prodotto non c'e'.
CREATE OR REPLACE FUNCTION public.recesso_del_prodotto_adesso(p_prodotto uuid)
RETURNS jsonb
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
           'category_id', p.category_id,
           'attributes', coalesce(
             (SELECT jsonb_object_agg(e.key, e.value)
                FROM jsonb_each(CASE WHEN jsonb_typeof(p.attributes) = 'object' THEN p.attributes ELSE '{}'::jsonb END) e
               WHERE lower(btrim(e.key)) = 'conservazione'),
             '{}'::jsonb),
           'non_recedibile', coalesce(p.non_recedibile, false)
         )
    FROM public.products p
   WHERE p.id = p_prodotto;
$$;

REVOKE ALL ON FUNCTION public.recesso_del_prodotto_adesso(uuid) FROM PUBLIC, anon, authenticated;

-- ③ Le righe che ci sono gia': PRIMA del trigger, che poi rende la copia immutabile.
UPDATE public.order_items oi
   SET recesso_all_acquisto = public.recesso_del_prodotto_adesso(oi.product_id)
 WHERE oi.recesso_all_acquisto IS NULL
   AND oi.product_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.order_items_recesso_all_acquisto()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD.recesso_all_acquisto IS NULL THEN
    -- ① Dal prodotto di adesso, qualunque cosa porti chi scrive. Vale anche per una riga
    -- vecchia rimasta senza copia (rilanciando la migrazione, la parte ③ la riempie qui).
    NEW.recesso_all_acquisto := CASE WHEN NEW.product_id IS NULL THEN NULL
                                     ELSE public.recesso_del_prodotto_adesso(NEW.product_id) END;
    RETURN NEW;
  END IF;
  -- ② Una volta scritta non cambia (nemmeno se la riga cambia prodotto).
  NEW.recesso_all_acquisto := OLD.recesso_all_acquisto;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.order_items_recesso_all_acquisto() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS order_items_recesso_all_acquisto ON public.order_items;
CREATE TRIGGER order_items_recesso_all_acquisto
  BEFORE INSERT OR UPDATE OF recesso_all_acquisto, product_id ON public.order_items
  FOR EACH ROW
  EXECUTE FUNCTION public.order_items_recesso_all_acquisto();
