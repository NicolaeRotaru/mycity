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
--  3. Nicola apre Admin → Richieste dei negozi. «Approva»: le modifiche vanno nella vetrina
--     tutte insieme o nessuna (funzione `applica_richiesta_negozio`, qui sotto), e solo se i
--     campi da cambiare sono ancora come li ha letti l'«Approva». «Scarta»: niente cambia.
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
--   DROP FUNCTION IF EXISTS public.applica_richiesta_negozio(uuid, jsonb, jsonb, jsonb);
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

-- -----------------------------------------------------------------------------
-- L'«Approva», TUTTO O NIENTE (Nicola, 9/12/2026 22:23: «continua con il tutto o niente»)
-- -----------------------------------------------------------------------------
-- Prima l'«Approva» scriveva un prodotto alla volta: se il database ne rifiutava uno a metà (il
-- prodotto tolto dallo staff, un alimento senza dichiarazioni, il prezzo pieno barrato), gli altri
-- restavano scritti e la vetrina restava cambiata a metà. Questa funzione scrive il lavoro intero in
-- una transazione sola: un rifiuto qualsiasi, di un grilletto, di un controllo o della guardia qui
-- sotto, annulla tutto, anche l'esito della richiesta.
--
-- La chiama solo il server (service_role), dopo aver preso la richiesta: stato 'approvata' ed esito
-- ancora vuoto. L'esito si scrive qui dentro: «esito vuoto» vuol dire «la vetrina non è cambiata».
--
--   p_prodotti: [{ "id": uuid, "cambi": { colonna: valore }, "attesi": { colonna: valore } }]
--               Le colonne ammesse sono le otto che l'AD può proporre. Ogni colonna cambiata deve
--               avere il suo valore atteso: si scrive solo se la riga ha ancora quel valore (una
--               lista vuota vale come nessun valore, come nel conto del sito).
--   p_negozio:  null, oppure { "cambi": { "store_description": … }, "attesi": { "store_description": … } }
--   p_esito:    quello che il negozio leggerà nella sua pagina.
--
-- Gli errori della funzione hanno un messaggio fisso e i dettagli dove li legge il sito:
--   RN_NON_PRESA   la richiesta non è presa da un «Approva» in corso (o è già applicata);
--   RN_FORMA       il lavoro non ha la forma attesa;
--   RN_COLONNA     una colonna che l'AD non può toccare (HINT: la colonna);
--   RN_SENZA_PRIMA una colonna cambiata senza il suo valore atteso (HINT: la colonna);
--   RN_SPARITO     il prodotto non c'è più, o non è di questo negozio (DETAIL: prodotto:<id>);
--   RN_CAMBIATO    il campo non è più come l'ha letto l'«Approva» (DETAIL: prodotto:<id> o negozio, HINT: la colonna).
-- Il rifiuto di un grilletto o di un controllo esce col suo codice e il suo messaggio, e col prodotto
-- nel DETAIL (prodotto:<id>): il sito lo spiega a Nicola con le parole del database.

CREATE OR REPLACE FUNCTION public.applica_richiesta_negozio(
  p_richiesta uuid,
  p_prodotti jsonb,
  p_negozio jsonb,
  p_esito jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  ammesse constant text[] := ARRAY['name', 'description', 'price', 'unit', 'stock', 'category_id', 'tags', 'status'];
  negozio uuid;
  voce jsonb;
  pid uuid;
  cambi jsonb;
  attesi jsonb;
  riga jsonb;
  chiave text;
  letto jsonb;
  atteso jsonb;
  scritti integer := 0;
  negozio_scritto boolean := false;
  descrizione text;
  sets text[];
  e_stato text;
  e_messaggio text;
  e_dettaglio text;
  e_suggerimento text;
BEGIN
  IF p_esito IS NULL OR jsonb_typeof(p_esito) <> 'object' THEN
    RAISE EXCEPTION 'RN_FORMA' USING DETAIL = 'esito';
  END IF;
  IF p_prodotti IS NOT NULL AND jsonb_typeof(p_prodotti) NOT IN ('array', 'null') THEN
    RAISE EXCEPTION 'RN_FORMA' USING DETAIL = 'prodotti';
  END IF;

  -- La richiesta presa da questo «Approva», bloccata fino alla fine: un secondo clic aspetta e poi
  -- trova l'esito già scritto.
  SELECT r.seller_id INTO negozio
    FROM public.richieste_negozi r
   WHERE r.id = p_richiesta AND r.stato = 'approvata' AND r.esito IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RN_NON_PRESA';
  END IF;

  -- I prodotti in ordine di id: due «Approva» sugli stessi prodotti li bloccano nello stesso ordine.
  FOR voce IN
    SELECT e FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_prodotti) = 'array' THEN p_prodotti ELSE '[]'::jsonb END) AS e
     ORDER BY e ->> 'id'
  LOOP
    IF jsonb_typeof(voce) <> 'object' OR jsonb_typeof(voce -> 'cambi') <> 'object' OR jsonb_typeof(voce -> 'attesi') <> 'object' THEN
      RAISE EXCEPTION 'RN_FORMA' USING DETAIL = 'prodotto';
    END IF;
    pid := (voce ->> 'id')::uuid;
    cambi := voce -> 'cambi';
    attesi := voce -> 'attesi';

    FOR chiave IN SELECT jsonb_object_keys(cambi) UNION SELECT jsonb_object_keys(attesi) LOOP
      IF NOT chiave = ANY (ammesse) THEN
        RAISE EXCEPTION 'RN_COLONNA' USING DETAIL = 'prodotto:' || pid, HINT = chiave;
      END IF;
    END LOOP;
    FOR chiave IN SELECT jsonb_object_keys(cambi) LOOP
      IF NOT attesi ? chiave THEN
        RAISE EXCEPTION 'RN_SENZA_PRIMA' USING DETAIL = 'prodotto:' || pid, HINT = chiave;
      END IF;
    END LOOP;

    SELECT to_jsonb(p) INTO riga
      FROM public.products p
     WHERE p.id = pid AND p.seller_id = negozio
     FOR UPDATE;
    IF riga IS NULL THEN
      RAISE EXCEPTION 'RN_SPARITO' USING DETAIL = 'prodotto:' || pid;
    END IF;

    -- La guardia: ogni campo ancora com'era. I numeri si confrontano per valore (3.5 = 3.50); una
    -- lista vuota e nessun valore sono la stessa cosa.
    FOR chiave IN SELECT jsonb_object_keys(attesi) LOOP
      letto := riga -> chiave;
      atteso := attesi -> chiave;
      IF letto = 'null'::jsonb OR letto = '[]'::jsonb THEN letto := NULL; END IF;
      IF atteso = 'null'::jsonb OR atteso = '[]'::jsonb THEN atteso := NULL; END IF;
      IF letto IS DISTINCT FROM atteso THEN
        RAISE EXCEPTION 'RN_CAMBIATO' USING DETAIL = 'prodotto:' || pid, HINT = chiave;
      END IF;
    END LOOP;

    IF cambi <> '{}'::jsonb THEN
      -- Solo le colonne che cambiano entrano nell'UPDATE, come faceva la scrittura di prima: i
      -- grilletti «UPDATE OF» (per esempio quello che toglie «escluso dal recesso» fuori dagli
      -- alimenti, 999zb) scattano solo se la loro colonna è davvero fra quelle scritte. I pezzi sono
      -- fissi, il valore arriva da $1: niente testo del negozio dentro il comando.
      sets := ARRAY[]::text[];
      IF cambi ? 'name'        THEN sets := sets || 'name = $1 ->> ''name'''::text; END IF;
      IF cambi ? 'description' THEN sets := sets || 'description = $1 ->> ''description'''::text; END IF;
      IF cambi ? 'price'       THEN sets := sets || 'price = ($1 ->> ''price'')::numeric'::text; END IF;
      IF cambi ? 'unit'        THEN sets := sets || 'unit = $1 ->> ''unit'''::text; END IF;
      IF cambi ? 'stock'       THEN sets := sets || 'stock = ($1 ->> ''stock'')::integer'::text; END IF;
      IF cambi ? 'category_id' THEN sets := sets || 'category_id = ($1 ->> ''category_id'')::uuid'::text; END IF;
      IF cambi ? 'tags'        THEN
        sets := sets || 'tags = ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof($1 -> ''tags'') = ''array'' THEN $1 -> ''tags'' ELSE ''[]''::jsonb END))'::text;
      END IF;
      IF cambi ? 'status'      THEN sets := sets || 'status = $1 ->> ''status'''::text; END IF;
      BEGIN
        EXECUTE 'UPDATE public.products p SET ' || array_to_string(sets, ', ')
             || ' WHERE p.id = $2 AND p.seller_id = $3'
          USING cambi, pid, negozio;
      EXCEPTION WHEN OTHERS THEN
        -- Esce lo stesso errore, col suo codice e le sue parole, e col prodotto che l'ha causato.
        GET STACKED DIAGNOSTICS e_stato = RETURNED_SQLSTATE, e_messaggio = MESSAGE_TEXT, e_suggerimento = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = e_stato, MESSAGE = e_messaggio, DETAIL = 'prodotto:' || pid, HINT = coalesce(e_suggerimento, '');
      END;
      scritti := scritti + 1;
    END IF;
  END LOOP;

  -- La descrizione del negozio, con la stessa guardia.
  IF p_negozio IS NOT NULL AND p_negozio <> 'null'::jsonb THEN
    IF jsonb_typeof(p_negozio) <> 'object' OR jsonb_typeof(p_negozio -> 'cambi') <> 'object' OR jsonb_typeof(p_negozio -> 'attesi') <> 'object'
       OR NOT (p_negozio -> 'cambi') ? 'store_description' OR NOT (p_negozio -> 'attesi') ? 'store_description'
       OR (SELECT count(*) FROM jsonb_object_keys(p_negozio -> 'cambi')) <> 1 THEN
      RAISE EXCEPTION 'RN_FORMA' USING DETAIL = 'negozio';
    END IF;
    SELECT pr.store_description INTO descrizione
      FROM public.profiles pr
     WHERE pr.id = negozio
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'RN_SPARITO' USING DETAIL = 'negozio';
    END IF;
    IF descrizione IS DISTINCT FROM (p_negozio -> 'attesi' ->> 'store_description') THEN
      RAISE EXCEPTION 'RN_CAMBIATO' USING DETAIL = 'negozio', HINT = 'store_description';
    END IF;
    BEGIN
      UPDATE public.profiles SET store_description = p_negozio -> 'cambi' ->> 'store_description' WHERE id = negozio;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS e_stato = RETURNED_SQLSTATE, e_messaggio = MESSAGE_TEXT, e_suggerimento = PG_EXCEPTION_HINT;
      RAISE EXCEPTION USING ERRCODE = e_stato, MESSAGE = e_messaggio, DETAIL = 'negozio', HINT = coalesce(e_suggerimento, '');
    END;
    negozio_scritto := true;
  END IF;

  UPDATE public.richieste_negozi SET esito = p_esito WHERE id = p_richiesta;

  RETURN jsonb_build_object('prodotti', scritti, 'negozio', negozio_scritto);
END;
$fn$;

REVOKE ALL ON FUNCTION public.applica_richiesta_negozio(uuid, jsonb, jsonb, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.applica_richiesta_negozio(uuid, jsonb, jsonb, jsonb) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.applica_richiesta_negozio(uuid, jsonb, jsonb, jsonb) TO service_role;

COMMENT ON FUNCTION public.applica_richiesta_negozio(uuid, jsonb, jsonb, jsonb) IS
  'L''«Approva» delle richieste dei negozi, tutto o niente: scrive le modifiche ai prodotti e alla descrizione del negozio e l''esito in una transazione sola, solo dove i campi sono ancora come attesi. Solo service_role (migrazione 999zs).';

-- Il sito vede subito la tabella e la funzione nuove, senza aspettare che lo schema si ricarichi da solo.
NOTIFY pgrst, 'reload schema';

COMMIT;
