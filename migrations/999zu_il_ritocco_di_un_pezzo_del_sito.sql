-- =============================================================================
-- 999zu — «RIFAI» SU UN PEZZO SOLO DEL SITO, CON UNA CHAT SUL COMPITO (11/12/2026)
-- =============================================================================
-- Il negozio col sito del pulsante online (999zt) sceglie un pezzo (la copertina, i tre momenti,
-- «Perché venire», «Il locale», «Cosa offriamo», «In città»; nel Premium anche le novità e le
-- domande) e scrive cosa vuole cambiare. Il messaggio va all'AD sulla strada di sempre (flusso n8n 14
-- → «90 · Chiedi all'AD»): l'AD riscrive solo quel pezzo, fa UNA domanda se non capisce, o dice di no
-- con gentilezza se la richiesta non riguarda il pezzo (lib/agenzia/ritocco-del-sito.ts).
--
-- SOLO AGGIUNTE: due tabelle nuove e sette funzioni nuove. Le tabelle e le funzioni della 999zt non si
-- toccano: le funzioni nuove le chiamano.
--
-- IL CONTO È QUELLO DELLA 999zt. Un ritocco è una pressione: prende la corsa con
-- `sito_dal_pulsante_prendi` (gli stessi tetti: 10 al mese gratis, nessun tetto del mese con
-- l'abbonamento, 3 al giorno per negozio, 10 al giorno in tutto; lo stesso lucchetto) e scrive la sua
-- richiesta in `richieste_sito_dal_pulsante`. La riga del negozio in `siti_dal_pulsante` va «in_corso»
-- come per il sito intero: un ritocco e un sito intero non vanno mai insieme. La domanda dell'AD e la
-- risposta del negozio sono la STESSA pressione: la risposta cambia solo il codice del lavoro mandato
-- all'AD (`lavoro_ad`), non scrive una richiesta nuova. Ogni fine senza modifica (fuori tema, seconda
-- domanda, pezzo che non regge i controlli, 45 minuti) passa da `sito_dal_pulsante_senza_sito` della
-- 999zt, che restituisce la pressione del mese e tiene il posto del giorno.
--
-- ① `public.ritocchi_sito_dal_pulsante` — un ritocco per riga:
--      lavoro     il codice della corsa: lo stesso di `siti_dal_pulsante.lavoro_sito` e della
--                 richiesta (chiave esterna su `richieste_sito_dal_pulsante.lavoro`)
--      lavoro_ad  il codice del lavoro mandato adesso all'AD (la domanda e la risposta ne hanno
--                 uno a testa, perché la memoria di «90 · Chiedi all'AD» riconosce le richieste uguali)
--      pezzo      quale pezzo; stato in_corso · domanda · fatto · chiuso; domande 0 o 1 (la seconda
--                 domanda il database la rifiuta: vincolo e funzione)
--    Dal browser non la legge nessuno: porta i codici dei lavori. La legge il server.
--
-- ② `public.messaggi_ritocco_sito` — la chat: chi scrive (la pagina, il negozio, l'AD), il testo,
--    quando. La legge SOLO il negozio entrato, e solo la sua (policy su auth.uid()); anon niente.
--    La scrivono solo le funzioni qui sotto (security definer, search_path vuoto): nessuno, nemmeno
--    il server, la scrive o la cancella a mano.
--
-- ③ Le funzioni (le chiama solo il server, service_role):
--    `chiedi_ritocco_sito_dal_pulsante(negozio, abbonato, lavoro, nome, fascia, pezzo, domanda, messaggio)`
--      in UNA transazione: il lucchetto della 999zt, il sito online che deve esserci, la corsa coi
--      tetti (`sito_dal_pulsante_prendi`), il ritocco e i due primi messaggi (la domanda della pagina e
--      la risposta del negozio). Risponde come la 999zt (presa · in_corso · tetto_*), più senza_sito.
--    `ritocco_sito_domanda(lavoro_ad, domanda)` — l'AD fa la sua domanda: solo se il ritocco è in corso
--      e non ne ha già fatta una. Falso altrimenti (il server chiude senza modifica).
--    `ritocco_sito_risposta(negozio, lavoro_ad_nuovo, testo)` — il negozio risponde: il ritocco torna in
--      corso col codice nuovo, nessuna richiesta nuova. Il negozio lo dice il server dalla sessione.
--    `ritocco_sito_fatto(lavoro, lavoro_ad, sito, frase)` — il pezzo riscritto (il server ha già
--      controllato il sito intero): il sito nuovo va online; quello di prima entra in archivio dal
--      grilletto della 999zt, non si cancella.
--    `ritocco_sito_senza_modifica(lavoro, motivo, messaggio)` — fine senza modifica: la pressione torna
--      (`sito_dal_pulsante_senza_sito`), il ritocco si chiude, l'AD lascia la sua frase nella chat.
--
-- Il codice funziona anche prima di questa migrazione: la rotta del ritocco dice che la funzione si
-- accende a breve, e il pulsante «Rifai il sito» rifà tutto il sito come prima.
--
-- NUMERO. «999zu» viene dopo «999zt_» nell'ordine di byte (LC_ALL=C sort). DIPENDE DALLA 999zt (ne usa
-- tabelle e funzioni): va applicata dopo.
-- SI PUÒ RIESEGUIRE: IF NOT EXISTS su tabelle e indici; vincoli, politiche e funzioni si ricreano.
-- Niente DELETE. NON si applica da sola: la applica Nicola.
-- COME SI TORNA INDIETRO (solo se le tabelle sono vuote; altrimenti si archiviano, non si cancellano):
--   DROP FUNCTION IF EXISTS public.chiedi_ritocco_sito_dal_pulsante(uuid, boolean, uuid, text, text, text, text, text);
--   DROP FUNCTION IF EXISTS public.ritocco_sito_domanda(uuid, text);
--   DROP FUNCTION IF EXISTS public.ritocco_sito_risposta(uuid, uuid, text);
--   DROP FUNCTION IF EXISTS public.ritocco_sito_fatto(uuid, uuid, jsonb, text);
--   DROP FUNCTION IF EXISTS public.ritocco_sito_senza_modifica(uuid, text, text);
--   DROP FUNCTION IF EXISTS public.ritocco_sito_non_partito(uuid, text, text);
--   DROP FUNCTION IF EXISTS public.ritocco_sito_scrivi(bigint, uuid, text, text);
--   DROP TABLE IF EXISTS public.messaggi_ritocco_sito;
--   DROP TABLE IF EXISTS public.ritocchi_sito_dal_pulsante;
-- =============================================================================

BEGIN;

-- ① I ritocchi -----------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.ritocchi_sito_dal_pulsante (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  seller_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  lavoro uuid NOT NULL REFERENCES public.richieste_sito_dal_pulsante (lavoro) ON DELETE CASCADE,
  lavoro_ad uuid NOT NULL,
  pezzo text NOT NULL,
  stato text NOT NULL DEFAULT 'in_corso',
  domande smallint NOT NULL DEFAULT 0,
  creato_il timestamptz NOT NULL DEFAULT now(),
  aggiornato_il timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ritocchi_sito_dal_pulsante DROP CONSTRAINT IF EXISTS ritocchi_sito_pezzo_ammesso;
ALTER TABLE public.ritocchi_sito_dal_pulsante ADD CONSTRAINT ritocchi_sito_pezzo_ammesso
  CHECK (pezzo IN ('copertina', 'momenti', 'perche', 'locale', 'offerta', 'citta', 'novita', 'domande'));

ALTER TABLE public.ritocchi_sito_dal_pulsante DROP CONSTRAINT IF EXISTS ritocchi_sito_stato_ammesso;
ALTER TABLE public.ritocchi_sito_dal_pulsante ADD CONSTRAINT ritocchi_sito_stato_ammesso
  CHECK (stato IN ('in_corso', 'domanda', 'fatto', 'chiuso'));

-- Una domanda sola per ritocco: la seconda il database non la scrive.
ALTER TABLE public.ritocchi_sito_dal_pulsante DROP CONSTRAINT IF EXISTS ritocchi_sito_una_domanda;
ALTER TABLE public.ritocchi_sito_dal_pulsante ADD CONSTRAINT ritocchi_sito_una_domanda
  CHECK (domande BETWEEN 0 AND 1);

CREATE UNIQUE INDEX IF NOT EXISTS ritocchi_sito_un_lavoro ON public.ritocchi_sito_dal_pulsante (lavoro);
CREATE UNIQUE INDEX IF NOT EXISTS ritocchi_sito_un_lavoro_ad ON public.ritocchi_sito_dal_pulsante (lavoro_ad);
-- Per la chiave esterna dei messaggi: il messaggio porta lo stesso negozio del suo ritocco.
CREATE UNIQUE INDEX IF NOT EXISTS ritocchi_sito_id_e_negozio ON public.ritocchi_sito_dal_pulsante (id, seller_id);
-- La pagina legge l'ultimo ritocco del negozio.
CREATE INDEX IF NOT EXISTS ritocchi_sito_per_negozio ON public.ritocchi_sito_dal_pulsante (seller_id, id DESC);

COMMENT ON TABLE public.ritocchi_sito_dal_pulsante IS
  'I ritocchi di un pezzo solo del sito del pulsante (999zu, 11/12/2026). Li legge e li scrive solo il server, dalle funzioni.';

-- ② La chat --------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.messaggi_ritocco_sito (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ritocco_id bigint NOT NULL,
  seller_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  chi text NOT NULL,
  testo text NOT NULL,
  scritto_il timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT messaggi_ritocco_del_suo_negozio FOREIGN KEY (ritocco_id, seller_id)
    REFERENCES public.ritocchi_sito_dal_pulsante (id, seller_id) ON DELETE CASCADE
);

ALTER TABLE public.messaggi_ritocco_sito DROP CONSTRAINT IF EXISTS messaggi_ritocco_chi_ammesso;
ALTER TABLE public.messaggi_ritocco_sito ADD CONSTRAINT messaggi_ritocco_chi_ammesso
  CHECK (chi IN ('pagina', 'negozio', 'ad'));

ALTER TABLE public.messaggi_ritocco_sito DROP CONSTRAINT IF EXISTS messaggi_ritocco_testo_giusto;
ALTER TABLE public.messaggi_ritocco_sito ADD CONSTRAINT messaggi_ritocco_testo_giusto
  CHECK (char_length(btrim(testo)) BETWEEN 1 AND 1000);

CREATE INDEX IF NOT EXISTS messaggi_ritocco_per_ritocco ON public.messaggi_ritocco_sito (ritocco_id, id);
CREATE INDEX IF NOT EXISTS messaggi_ritocco_per_negozio ON public.messaggi_ritocco_sito (seller_id);

COMMENT ON TABLE public.messaggi_ritocco_sito IS
  'La chat di un ritocco del sito (999zu). La legge solo il negozio entrato, la sua; la scrivono solo le funzioni.';

-- ③ Le funzioni ----------------------------------------------------------------------------------

-- Un messaggio nella chat: il testo pulito e tagliato a 1000 lettere. Interna: la chiamano le altre.
CREATE OR REPLACE FUNCTION public.ritocco_sito_scrivi(p_ritocco bigint, p_seller uuid, p_chi text, p_testo text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_testo text := left(btrim(coalesce(p_testo, '')), 1000);
BEGIN
  IF v_testo = '' THEN
    RETURN;
  END IF;
  INSERT INTO public.messaggi_ritocco_sito (ritocco_id, seller_id, chi, testo)
  VALUES (p_ritocco, p_seller, p_chi, v_testo);
END
$fn$;

CREATE OR REPLACE FUNCTION public.chiedi_ritocco_sito_dal_pulsante(
  p_seller uuid, p_abbonato boolean, p_lavoro uuid, p_nome text, p_fascia text,
  p_pezzo text, p_domanda text, p_messaggio text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_conto jsonb;
  v_ritocco bigint;
BEGIN
  IF p_seller IS NULL OR p_lavoro IS NULL OR p_abbonato IS NULL THEN
    RAISE EXCEPTION 'negozio, lavoro e abbonamento servono tutti' USING ERRCODE = '22023';
  END IF;
  IF p_pezzo IS NULL OR p_pezzo NOT IN ('copertina', 'momenti', 'perche', 'locale', 'offerta', 'citta', 'novita', 'domande') THEN
    RAISE EXCEPTION 'pezzo sconosciuto' USING ERRCODE = '22023';
  END IF;
  IF btrim(coalesce(p_messaggio, '')) = '' OR char_length(p_messaggio) > 1000 THEN
    RAISE EXCEPTION 'il messaggio del negozio è vuoto o troppo lungo' USING ERRCODE = '22023';
  END IF;

  -- Lo stesso lucchetto della 999zt, preso prima di guardare il sito: `sito_dal_pulsante_prendi` lo
  -- riprende nella stessa transazione (i lucchetti di sessione si sommano, non si bloccano da soli).
  PERFORM pg_advisory_xact_lock(hashtextextended('siti_dal_pulsante', 0));

  -- Un pezzo si ritocca solo su un sito online.
  IF NOT EXISTS (SELECT 1 FROM public.siti_dal_pulsante WHERE seller_id = p_seller AND sito IS NOT NULL) THEN
    RETURN jsonb_build_object('esito', 'senza_sito');
  END IF;

  v_conto := public.sito_dal_pulsante_prendi(p_seller, p_abbonato, p_lavoro, p_nome, p_fascia, now());
  IF v_conto->>'esito' IS DISTINCT FROM 'presa' THEN
    RETURN v_conto;
  END IF;

  INSERT INTO public.ritocchi_sito_dal_pulsante (seller_id, lavoro, lavoro_ad, pezzo)
  VALUES (p_seller, p_lavoro, p_lavoro, p_pezzo)
  RETURNING id INTO v_ritocco;
  PERFORM public.ritocco_sito_scrivi(v_ritocco, p_seller, 'pagina', p_domanda);
  PERFORM public.ritocco_sito_scrivi(v_ritocco, p_seller, 'negozio', p_messaggio);
  RETURN v_conto;
END
$fn$;

-- L'AD fa la sua domanda. Solo un ritocco in corso con la sua corsa in corso, e solo la prima volta.
-- Il sito si «tocca» (sito_errore resta NULL) perché il grilletto della 999zt rimetta l'ora: il negozio
-- ha 45 minuti da adesso per rispondere.
CREATE OR REPLACE FUNCTION public.ritocco_sito_domanda(p_lavoro_ad uuid, p_domanda text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_rit record;
BEGIN
  IF btrim(coalesce(p_domanda, '')) = '' THEN
    RETURN false;
  END IF;
  SELECT r.id, r.seller_id, r.domande INTO v_rit
    FROM public.ritocchi_sito_dal_pulsante r
    JOIN public.siti_dal_pulsante s ON s.seller_id = r.seller_id AND s.lavoro_sito = r.lavoro AND s.sito_stato = 'in_corso'
   WHERE r.lavoro_ad = p_lavoro_ad AND r.stato = 'in_corso'
     FOR UPDATE OF r, s;
  IF NOT FOUND OR v_rit.domande >= 1 THEN
    RETURN false;
  END IF;
  UPDATE public.ritocchi_sito_dal_pulsante
     SET stato = 'domanda', domande = domande + 1, aggiornato_il = now()
   WHERE id = v_rit.id;
  PERFORM public.ritocco_sito_scrivi(v_rit.id, v_rit.seller_id, 'ad', p_domanda);
  UPDATE public.siti_dal_pulsante SET sito_errore = NULL WHERE seller_id = v_rit.seller_id;
  RETURN true;
END
$fn$;

-- Il negozio risponde alla domanda: il ritocco torna in corso col codice nuovo del lavoro. Nessuna
-- richiesta nuova: la domanda e la risposta sono la stessa pressione.
CREATE OR REPLACE FUNCTION public.ritocco_sito_risposta(p_seller uuid, p_lavoro_ad uuid, p_testo text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_rit record;
BEGIN
  IF p_seller IS NULL OR p_lavoro_ad IS NULL OR btrim(coalesce(p_testo, '')) = '' OR char_length(p_testo) > 1000 THEN
    RAISE EXCEPTION 'negozio, lavoro e risposta servono tutti' USING ERRCODE = '22023';
  END IF;
  SELECT r.id, r.lavoro, r.pezzo INTO v_rit
    FROM public.ritocchi_sito_dal_pulsante r
    JOIN public.siti_dal_pulsante s ON s.seller_id = r.seller_id AND s.lavoro_sito = r.lavoro AND s.sito_stato = 'in_corso'
   WHERE r.seller_id = p_seller AND r.stato = 'domanda'
   ORDER BY r.id DESC
   LIMIT 1
     FOR UPDATE OF r, s;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('esito', 'nessuna_domanda');
  END IF;
  UPDATE public.ritocchi_sito_dal_pulsante
     SET stato = 'in_corso', lavoro_ad = p_lavoro_ad, aggiornato_il = now()
   WHERE id = v_rit.id;
  PERFORM public.ritocco_sito_scrivi(v_rit.id, p_seller, 'negozio', p_testo);
  UPDATE public.siti_dal_pulsante SET sito_errore = NULL WHERE seller_id = p_seller;
  RETURN jsonb_build_object('esito', 'ripresa', 'lavoro', v_rit.lavoro, 'pezzo', v_rit.pezzo, 'ritocco', v_rit.id);
END
$fn$;

-- Il pezzo riscritto va online. Solo la corsa in corso con QUEL lavoro dell'AD: una risposta vecchia
-- (prima della domanda) non entra. Il sito di prima va in archivio dal grilletto della 999zt.
CREATE OR REPLACE FUNCTION public.ritocco_sito_fatto(p_lavoro uuid, p_lavoro_ad uuid, p_sito jsonb, p_frase text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_rit record;
BEGIN
  IF p_sito IS NULL OR jsonb_typeof(p_sito) <> 'object' THEN
    RAISE EXCEPTION 'il sito ritoccato deve essere un oggetto' USING ERRCODE = '22023';
  END IF;
  SELECT r.id, r.seller_id INTO v_rit
    FROM public.ritocchi_sito_dal_pulsante r
    JOIN public.siti_dal_pulsante s ON s.seller_id = r.seller_id AND s.lavoro_sito = r.lavoro AND s.sito_stato = 'in_corso'
   WHERE r.lavoro = p_lavoro AND r.lavoro_ad = p_lavoro_ad AND r.stato = 'in_corso'
     FOR UPDATE OF r, s;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE public.siti_dal_pulsante
     SET sito = p_sito, sito_stato = 'pronto', sito_errore = NULL, nome_richiesto = NULL, sito_il = now()
   WHERE seller_id = v_rit.seller_id;
  UPDATE public.ritocchi_sito_dal_pulsante SET stato = 'fatto', aggiornato_il = now() WHERE id = v_rit.id;
  PERFORM public.ritocco_sito_scrivi(v_rit.id, v_rit.seller_id, 'ad', p_frase);
  RETURN true;
END
$fn$;

-- Fine senza modifica: la pressione torna con la funzione della 999zt, il ritocco si chiude e l'AD
-- lascia la sua frase. Chiudere due volte restituisce una volta sola e scrive la frase una volta sola.
CREATE OR REPLACE FUNCTION public.ritocco_sito_senza_modifica(p_lavoro uuid, p_motivo text, p_messaggio text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_chiusa boolean;
  v_rit record;
BEGIN
  v_chiusa := public.sito_dal_pulsante_senza_sito(p_lavoro, p_motivo);
  SELECT id, seller_id INTO v_rit
    FROM public.ritocchi_sito_dal_pulsante
   WHERE lavoro = p_lavoro AND stato IN ('in_corso', 'domanda')
     FOR UPDATE;
  IF FOUND THEN
    UPDATE public.ritocchi_sito_dal_pulsante SET stato = 'chiuso', aggiornato_il = now() WHERE id = v_rit.id;
    IF v_chiusa THEN
      PERFORM public.ritocco_sito_scrivi(v_rit.id, v_rit.seller_id, 'ad', p_messaggio);
    END IF;
  END IF;
  RETURN v_chiusa;
END
$fn$;

-- Collaudo dell'11/12 (D2): n8n di sicuro non ha preso il ritocco. La corsa si rimette con la
-- funzione della 999zt (la richiesta non conta da nessuna parte), il ritocco si chiude e l'AD lascia
-- la sua frase, nella stessa transazione. Chiamarla due volte rimette una volta sola e scrive una volta.
CREATE OR REPLACE FUNCTION public.ritocco_sito_non_partito(p_lavoro uuid, p_motivo text, p_messaggio text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_rimessa boolean;
  v_rit record;
BEGIN
  v_rimessa := public.sito_dal_pulsante_non_partito(p_lavoro, p_motivo);
  SELECT id, seller_id INTO v_rit
    FROM public.ritocchi_sito_dal_pulsante
   WHERE lavoro = p_lavoro AND stato IN ('in_corso', 'domanda')
     FOR UPDATE;
  IF FOUND THEN
    UPDATE public.ritocchi_sito_dal_pulsante SET stato = 'chiuso', aggiornato_il = now() WHERE id = v_rit.id;
    IF v_rimessa THEN
      PERFORM public.ritocco_sito_scrivi(v_rit.id, v_rit.seller_id, 'ad', p_messaggio);
    END IF;
  END IF;
  RETURN v_rimessa;
END
$fn$;

-- Permessi delle funzioni: le chiama solo il server. Quella che scrive un messaggio non la chiama
-- nemmeno lui: la usano le altre, coi permessi del proprietario.
REVOKE ALL ON FUNCTION public.ritocco_sito_scrivi(bigint, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ritocco_sito_scrivi(bigint, uuid, text, text) FROM anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.chiedi_ritocco_sito_dal_pulsante(uuid, boolean, uuid, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.chiedi_ritocco_sito_dal_pulsante(uuid, boolean, uuid, text, text, text, text, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chiedi_ritocco_sito_dal_pulsante(uuid, boolean, uuid, text, text, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.ritocco_sito_domanda(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ritocco_sito_domanda(uuid, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ritocco_sito_domanda(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.ritocco_sito_risposta(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ritocco_sito_risposta(uuid, uuid, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ritocco_sito_risposta(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.ritocco_sito_fatto(uuid, uuid, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ritocco_sito_fatto(uuid, uuid, jsonb, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ritocco_sito_fatto(uuid, uuid, jsonb, text) TO service_role;

REVOKE ALL ON FUNCTION public.ritocco_sito_non_partito(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ritocco_sito_non_partito(uuid, text, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ritocco_sito_non_partito(uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.ritocco_sito_senza_modifica(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ritocco_sito_senza_modifica(uuid, text, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ritocco_sito_senza_modifica(uuid, text, text) TO service_role;

-- ④ Regole di accesso e permessi delle tabelle ---------------------------------------------------
-- Prima REVOKE ALL (Supabase dà da solo tutti i permessi su ogni tabella nuova, DELETE e TRUNCATE
-- compresi), poi solo quello che serve.

ALTER TABLE public.ritocchi_sito_dal_pulsante ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messaggi_ritocco_sito ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.ritocchi_sito_dal_pulsante FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ritocchi_sito_dal_pulsante TO service_role;

REVOKE ALL ON TABLE public.messaggi_ritocco_sito FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.messaggi_ritocco_sito TO service_role;
-- Il negozio entrato legge la sua chat, e solo la sua: il negozio è quello dell'accesso (auth.uid()),
-- mai un id che arriva dalla richiesta. Niente scrittura: la chat la scrivono solo le funzioni.
GRANT SELECT ON TABLE public.messaggi_ritocco_sito TO authenticated;
DROP POLICY IF EXISTS messaggi_ritocco_il_negozio_legge_la_sua ON public.messaggi_ritocco_sito;
CREATE POLICY messaggi_ritocco_il_negozio_legge_la_sua ON public.messaggi_ritocco_sito
  FOR SELECT TO authenticated
  USING (seller_id = (SELECT auth.uid()));
-- Il server (service_role) passa sopra le regole per riga di suo: legge per mandare la chat all'AD.

REVOKE USAGE, SELECT, UPDATE ON SEQUENCE public.ritocchi_sito_dal_pulsante_id_seq FROM PUBLIC, anon, authenticated;
REVOKE USAGE, SELECT, UPDATE ON SEQUENCE public.messaggi_ritocco_sito_id_seq FROM PUBLIC, anon, authenticated;

COMMIT;
