-- =============================================================================
-- 999zt — IL SITO DAL PULSANTE DEL NEGOZIO (09/12/2026)
-- =============================================================================
-- Nicola, 9/12/2026 verso le 23:10: «se il venditore preme il pulsante genera sito web,
-- l'informazione passa prima da n8n che attiva AD e poi AD genera il sito e lo mette nella
-- [pagina «Sito web»] del venditore». Scelte firmate alle 23:15:
--  · un negozio genera il sito al massimo 10 volte al mese con la versione gratis; con
--    l'abbonamento, attivo o col pagamento in ritardo, il mese non ha tetto (Nicola, 10/12/2026:
--    «tieni 10 modifiche al mese gratis e nell'abbonamento invece sono illimitate»; prima erano
--    20 al mese). Il mese e il giorno si contano a Piacenza (fuso Europe/Rome);
--  · in tutto il pulsante fa partire al massimo 10 siti al giorno, sommando tutti i negozi;
--  · (10/12 alle 13:14) un negozio preme al massimo 3 volte al giorno, contando anche le pressioni
--    restituite: un negozio col sito sempre scartato non riempie da solo i 10 posti di tutti;
--  · il sito va online subito appena l'AD lo scrive, senza anteprima da approvare (la
--    regola del 28/11 per i siti dei clienti).
--
-- Oggi il sito automatico nasce solo con un ordine di SDG (colonne `sito*` di ordini_sdg,
-- migrazione 999h). Qui c'è il posto per il sito di un negozio SENZA ordine, sullo stesso
-- stampo, e il conto delle richieste. La strada verso l'AD è quella di sempre: il flusso n8n
-- 14 così com'è e la routine «90 · Chiedi all'AD» (lib/agenzia/sito-dal-pulsante.ts).
--
-- ① `public.siti_dal_pulsante` — una riga per negozio:
--      sito           il sito ONLINE (jsonb). Resta online mentre l'AD scrive quello nuovo e
--                     resta online se il nuovo va storto: si sostituisce solo con uno «pronto».
--      sito_stato     com'è andata l'ultima richiesta: da_collegare · in_corso · pronto · errore
--      lavoro_sito    il codice del lavoro mandato all'AD, mentre è in corso
--      sito_errore    perché l'ultima richiesta non è arrivata (per il team: al negozio la
--                     pagina lo dice in parole semplici)
--      sito_il        quando è arrivato il sito online
--      fascia         la fascia dell'ultima richiesta: «business» (5 pagine) per la versione
--                     gratis, «premium» (7 pagine) per l'abbonamento. La fascia del sito
--                     online sta dentro il sito stesso (sito->>'fascia').
--      nome_attivita  il nome del sito ONLINE: fa il suo indirizzo e il titolo. Cambia solo
--                     quando arriva un sito nuovo «pronto» (o se online non c'è ancora niente).
--      nome_richiesto il nome mandato all'AD con la corsa in corso. Se il negozio ha cambiato
--                     nome, il sito di prima resta al suo indirizzo finché il nuovo non è pronto.
--    Dal browser non la legge nessuno, nemmeno il negozio: la pagina «Sito web» passa dalla rotta
--    del server, che gli manda solo quello che gli serve (mai il codice del lavoro, il motivo
--    tecnico o le note per il team). Scrive solo il server: le righe nascono dalla funzione qui
--    sotto; il server (service_role) può solo aggiornarle, mai cancellarle.
--    `sito_errore` porta un motivo in parole semplici, lo stesso che legge il negozio: il testo
--    tecnico resta nei log del server. Così non esce nemmeno con «scarica i miei dati».
--
-- ② `public.siti_dal_pulsante_archivio` — la regola di casa: non si cancella niente, si
--    archivia. Quando il sito online cambia (o si spegne), quello di prima entra qui da solo,
--    col grilletto `siti_dal_pulsante_archivia_il_vecchio`: non lo può dimenticare nessuno.
--    Il server la legge e basta: niente UPDATE, DELETE o TRUNCATE, nemmeno per lui.
--
-- ③ `public.richieste_sito_dal_pulsante` — il registro, una riga per richiesta partita.
--    `giorno` è il giorno a Piacenza della richiesta, calcolato dal database. Una corsa che non
--    parte (n8n di sicuro non l'ha presa) passa a «non_partita»: resta scritta e non conta.
--    REGOLA DEL 10/12 ALLE 11:57 (Nicola): UNA PRESSIONE CONTA SOLO SE IL SITO ARRIVA. Una corsa
--    che finisce senza sito (l'AD dice errore, il sito non regge i controlli, 45 minuti senza
--    risposta) passa a «restituita»: non conta più nel mese del negozio, ma il suo posto nei 10 al
--    giorno resta usato, perché quel tetto protegge l'AD. La restituisce il database, nella stessa
--    transazione che chiude la corsa (`sito_dal_pulsante_senza_sito`); chiudere due volte non
--    restituisce due volte. Il grilletto della tabella ① rifiuta una corsa chiusa senza sito per
--    un'altra strada, con la richiesta ancora contata: dimenticare la restituzione non si può.
--
-- ④ Le funzioni (solo il server le chiama):
--    `chiedi_sito_dal_pulsante(negozio, abbonato, lavoro, nome, fascia)` — in UNA transazione:
--      prende un lucchetto unico per tutti i negozi, guarda se c'è già una corsa in corso,
--      conta i quattro tetti e, se c'è posto, scrive la richiesta e mette la riga «in_corso».
--      Risponde con l'esito: presa · in_corso · tetto_mese · tetto_negozio_giorno · tetto_giorno,
--      e il conto. I 3 al giorno del negozio contano le partite e le restituite, come i 10 di
--      tutti; le «non_partite» (n8n di sicuro non ha avuto niente, l'AD non ha lavorato) no.
--      Due pressioni insieme: la seconda aspetta il lucchetto e trova «in_corso». Due negozi
--      insieme sull'ultimo posto del giorno: il secondo trova il tetto pieno.
--      `abbonato` lo decide il server (abbonamento attivo o con il pagamento in ritardo, e SDG
--      che ha il Premium incluso): la funzione non la può chiamare il browser.
--    `conto_sito_dal_pulsante(negozio, abbonato)` — il conto di adesso, per la pagina.
--    `sito_dal_pulsante_non_partito(lavoro, motivo)` — n8n di sicuro non ha preso il lavoro: la
--      richiesta non conta più (né nel mese né nel giorno) e la riga torna «da_collegare» col
--      motivo, nella stessa transazione. Quindi non conta nemmeno nei 3 al giorno del negozio:
--      lo ha deciso Nicola il 10/12/2026 alle 22:10 (una pressione che n8n non ha preso non è
--      una prova del negozio).
--    `sito_dal_pulsante_senza_sito(lavoro, motivo)` — la corsa è finita senza sito: la pressione
--      del mese torna al negozio, il posto del giorno resta usato, la riga va in «errore» col
--      motivo. Solo una corsa ancora in corso: la seconda chiamata risponde false e non tocca niente.
--    `sito_dal_pulsante_prendi(…, adesso)` — il corpo della prima, con l'ora come argomento.
--      Esiste perché le prove contano i mesi e i giorni su date fisse; non la chiama nessuno
--      tranne il proprietario del database (niente permessi a server, negozi o visitatori).
--
-- I tetti stanno in un posto solo, `sito_dal_pulsante_tetti`: 10 al mese gratis, nessun tetto del
-- mese con l'abbonamento (`mese` è NULL: Nicola, 10/12/2026), 10 al giorno in tutto, 3 al giorno per
-- negozio. I due tetti del giorno valgono anche per gli abbonati.
-- Si cambiano qui, con una migrazione nuova. Il codice ha la copia per la frase quando il conto non
-- si legge (`TETTO_DEL_MESE` in lib/agenzia/sito-dal-pulsante-pagina.ts): una prova le tiene uguali.
--
-- Il sito funziona anche prima di questa migrazione: la rotta /api/seller/sito-generato
-- risponde che la funzione non è accesa e la pagina «Sito web» non mostra il pulsante.
--
-- Quando una persona chiede di essere cancellata le sue righe vanno con lei (ON DELETE CASCADE
-- sul profilo): è l'unico caso in cui qualcosa sparisce, ed è la legge a chiederlo.
--
-- NUMERO. «999zt» viene dopo «999zs_» nell'ordine di byte (LC_ALL=C sort). Il nome 999zs è di
-- un'altra richiesta aperta (migrations/999zs_le_richieste_dei_negozi.sql, «Scrivi all'AD»):
-- QUESTA VA APPLICATA DOPO LA 999zs. Non dipende da lei (non ne usa tabelle né funzioni), ma
-- l'ordine dei file è l'ordine del registro: applicarla prima lascerebbe un buco nella serie.
-- SI PUÒ RIESEGUIRE: IF NOT EXISTS su tabelle e indici; vincoli, politiche, grilletto e
-- funzioni si ricreano. Niente DELETE.
-- NON si applica da sola: la applica Nicola.
-- COME SI TORNA INDIETRO (solo se le tabelle sono vuote; altrimenti si archiviano, non si
-- cancellano):
--   DROP FUNCTION IF EXISTS public.chiedi_sito_dal_pulsante(uuid, boolean, uuid, text, text);
--   DROP FUNCTION IF EXISTS public.conto_sito_dal_pulsante(uuid, boolean);
--   DROP FUNCTION IF EXISTS public.sito_dal_pulsante_non_partito(uuid, text);
--   DROP FUNCTION IF EXISTS public.sito_dal_pulsante_senza_sito(uuid, text);
--   DROP FUNCTION IF EXISTS public.sito_dal_pulsante_prendi(uuid, boolean, uuid, text, text, timestamptz);
--   DROP FUNCTION IF EXISTS public.sito_dal_pulsante_conto_al(uuid, boolean, timestamptz);
--   DROP FUNCTION IF EXISTS public.sito_dal_pulsante_tetti(boolean);  -- e le sequenze vanno con le tabelle
--   DROP TABLE IF EXISTS public.richieste_sito_dal_pulsante;
--   DROP TABLE IF EXISTS public.siti_dal_pulsante;            -- porta via anche il grilletto
--   DROP FUNCTION IF EXISTS public.siti_dal_pulsante_archivia_il_vecchio();
--   DROP TABLE IF EXISTS public.siti_dal_pulsante_archivio;
-- =============================================================================

BEGIN;

-- ① Il posto del sito ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.siti_dal_pulsante (
  seller_id uuid PRIMARY KEY REFERENCES public.profiles (id) ON DELETE CASCADE,
  nome_attivita text NOT NULL,
  nome_richiesto text,
  fascia text NOT NULL,
  sito jsonb,
  sito_stato text NOT NULL DEFAULT 'da_collegare',
  lavoro_sito uuid,
  sito_errore text,
  sito_il timestamptz,
  creato_il timestamptz NOT NULL DEFAULT now(),
  aggiornato_il timestamptz NOT NULL DEFAULT now()
);

-- Sesto collaudo (A-m2): sopra la prima versione di prova (senza `nome_richiesto`) la tabella c'era
-- già, il CREATE qui sopra non faceva niente e il vincolo sotto cadeva. La colonna si aggiunge se manca.
ALTER TABLE public.siti_dal_pulsante ADD COLUMN IF NOT EXISTS nome_richiesto text;

ALTER TABLE public.siti_dal_pulsante DROP CONSTRAINT IF EXISTS siti_dal_pulsante_stato_ammesso;
ALTER TABLE public.siti_dal_pulsante ADD CONSTRAINT siti_dal_pulsante_stato_ammesso
  CHECK (sito_stato IN ('da_collegare', 'in_corso', 'pronto', 'errore'));

-- Le due fasce del pulsante: la versione gratis fa il sito del Business (5 pagine), l'abbonamento
-- quello del Premium (7). Il Base (1 pagina) qui non c'è.
ALTER TABLE public.siti_dal_pulsante DROP CONSTRAINT IF EXISTS siti_dal_pulsante_fascia_ammessa;
ALTER TABLE public.siti_dal_pulsante ADD CONSTRAINT siti_dal_pulsante_fascia_ammessa
  CHECK (fascia IN ('business', 'premium'));

ALTER TABLE public.siti_dal_pulsante DROP CONSTRAINT IF EXISTS siti_dal_pulsante_nome_giusto;
ALTER TABLE public.siti_dal_pulsante ADD CONSTRAINT siti_dal_pulsante_nome_giusto
  CHECK (char_length(btrim(nome_attivita)) BETWEEN 1 AND 120);

ALTER TABLE public.siti_dal_pulsante DROP CONSTRAINT IF EXISTS siti_dal_pulsante_nome_richiesto_giusto;
ALTER TABLE public.siti_dal_pulsante ADD CONSTRAINT siti_dal_pulsante_nome_richiesto_giusto
  CHECK (nome_richiesto IS NULL OR char_length(btrim(nome_richiesto)) BETWEEN 1 AND 120);

ALTER TABLE public.siti_dal_pulsante DROP CONSTRAINT IF EXISTS siti_dal_pulsante_errore_corto;
ALTER TABLE public.siti_dal_pulsante ADD CONSTRAINT siti_dal_pulsante_errore_corto
  CHECK (sito_errore IS NULL OR char_length(sito_errore) <= 400);

-- «In corso» vuol dire un lavoro mandato all'AD: senza il suo codice non si saprebbe cosa aspettare.
ALTER TABLE public.siti_dal_pulsante DROP CONSTRAINT IF EXISTS siti_dal_pulsante_in_corso_col_lavoro;
ALTER TABLE public.siti_dal_pulsante ADD CONSTRAINT siti_dal_pulsante_in_corso_col_lavoro
  CHECK (sito_stato <> 'in_corso' OR lavoro_sito IS NOT NULL);

-- «Pronto» vuol dire un sito online. Al contrario no: il sito di prima resta online anche mentre
-- l'AD scrive il nuovo (in_corso) e quando il nuovo va storto (errore, da_collegare).
ALTER TABLE public.siti_dal_pulsante DROP CONSTRAINT IF EXISTS siti_dal_pulsante_pronto_col_sito;
ALTER TABLE public.siti_dal_pulsante ADD CONSTRAINT siti_dal_pulsante_pronto_col_sito
  CHECK (sito_stato <> 'pronto' OR sito IS NOT NULL);

-- Un sito online è un oggetto, sa quando è arrivato, e non è più grande di quello che l'AD scrive
-- davvero (la richiesta al flusso 14 sta sotto i 60 KB; la risposta è dello stesso ordine).
ALTER TABLE public.siti_dal_pulsante DROP CONSTRAINT IF EXISTS siti_dal_pulsante_sito_giusto;
ALTER TABLE public.siti_dal_pulsante ADD CONSTRAINT siti_dal_pulsante_sito_giusto
  CHECK (sito IS NULL OR (jsonb_typeof(sito) = 'object' AND sito_il IS NOT NULL AND octet_length(sito::text) <= 200000));

-- Un codice di lavoro vale per una corsa sola.
CREATE UNIQUE INDEX IF NOT EXISTS siti_dal_pulsante_un_lavoro_una_riga
  ON public.siti_dal_pulsante (lavoro_sito) WHERE lavoro_sito IS NOT NULL;

-- Il lavoro a orario dei siti (app/api/cron/siti-dei-clienti, ogni dieci minuti) cerca le corse in
-- corso, dalla più vecchia: così un sito pronto va online anche se il negozio non riapre la pagina.
CREATE INDEX IF NOT EXISTS siti_dal_pulsante_le_corse_in_corso
  ON public.siti_dal_pulsante (aggiornato_il) WHERE sito_stato = 'in_corso';

COMMENT ON TABLE public.siti_dal_pulsante IS
  'Il sito di un negozio senza ordine di SDG, nato dal pulsante «Genera il mio sito» (999zt, 09/12/2026). La legge e la scrive solo il server.';

-- ② L'archivio dei siti di prima ----------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.siti_dal_pulsante_archivio (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  seller_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  nome_attivita text NOT NULL,
  sito jsonb NOT NULL,
  online_dal timestamptz,
  archiviato_il timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS siti_dal_pulsante_archivio_per_negozio
  ON public.siti_dal_pulsante_archivio (seller_id, archiviato_il DESC);

COMMENT ON TABLE public.siti_dal_pulsante_archivio IS
  'I siti del pulsante che sono stati sostituiti: entrano da soli (grilletto), non si cancellano (999zt).';

-- Il sito online cambia → quello di prima va in archivio, nella stessa scrittura. Vale per ogni
-- strada, anche una scrittura a mano: è il database a non perdere niente, non la memoria di chi scrive.
-- La data di aggiornamento la mette il database (serve ad accorgersi di una corsa ferma da 45 minuti).
-- La guardia (10/12): una corsa in corso che finisce senza sito («errore» o «da_collegare») con la
-- richiesta ancora contata è una pressione non restituita. Le due funzioni che chiudono la corsa
-- sistemano prima la richiesta; una scrittura che salta la restituzione si ferma qui.
CREATE OR REPLACE FUNCTION public.siti_dal_pulsante_archivia_il_vecchio()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  IF OLD.sito_stato = 'in_corso' AND NEW.sito_stato IN ('errore', 'da_collegare')
     AND EXISTS (SELECT 1 FROM public.richieste_sito_dal_pulsante
                  WHERE lavoro = OLD.lavoro_sito AND stato = 'partita') THEN
    RAISE EXCEPTION 'una corsa finita senza sito si chiude con sito_dal_pulsante_senza_sito o sito_dal_pulsante_non_partito'
      USING ERRCODE = '23514';
  END IF;
  IF OLD.sito IS NOT NULL AND NEW.sito IS DISTINCT FROM OLD.sito THEN
    INSERT INTO public.siti_dal_pulsante_archivio (seller_id, nome_attivita, sito, online_dal)
    VALUES (OLD.seller_id, OLD.nome_attivita, OLD.sito, OLD.sito_il);
  END IF;
  NEW.aggiornato_il := now();
  RETURN NEW;
END
$fn$;

REVOKE ALL ON FUNCTION public.siti_dal_pulsante_archivia_il_vecchio() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.siti_dal_pulsante_archivia_il_vecchio() FROM anon, authenticated, service_role;

DROP TRIGGER IF EXISTS siti_dal_pulsante_archivia ON public.siti_dal_pulsante;
CREATE TRIGGER siti_dal_pulsante_archivia
  BEFORE UPDATE ON public.siti_dal_pulsante
  FOR EACH ROW EXECUTE FUNCTION public.siti_dal_pulsante_archivia_il_vecchio();

-- ③ Il registro delle richieste -----------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.richieste_sito_dal_pulsante (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  seller_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  lavoro uuid NOT NULL,
  abbonato boolean NOT NULL,
  chiesta_il timestamptz NOT NULL DEFAULT now(),
  -- Il giorno a Piacenza: una richiesta delle 00:30 del 1° dicembre (23:30 del 30 novembre in UTC)
  -- conta in dicembre. `timezone(text, timestamptz)` non dipende dalle impostazioni della sessione.
  giorno date GENERATED ALWAYS AS ((chiesta_il AT TIME ZONE 'Europe/Rome')::date) STORED,
  stato text NOT NULL DEFAULT 'partita',
  motivo text
);

ALTER TABLE public.richieste_sito_dal_pulsante DROP CONSTRAINT IF EXISTS richieste_sito_dal_pulsante_stato_ammesso;
ALTER TABLE public.richieste_sito_dal_pulsante ADD CONSTRAINT richieste_sito_dal_pulsante_stato_ammesso
  CHECK (stato IN ('partita', 'non_partita', 'restituita'));

ALTER TABLE public.richieste_sito_dal_pulsante DROP CONSTRAINT IF EXISTS richieste_sito_dal_pulsante_motivo_corto;
ALTER TABLE public.richieste_sito_dal_pulsante ADD CONSTRAINT richieste_sito_dal_pulsante_motivo_corto
  CHECK (motivo IS NULL OR char_length(motivo) <= 400);

CREATE UNIQUE INDEX IF NOT EXISTS richieste_sito_dal_pulsante_un_lavoro
  ON public.richieste_sito_dal_pulsante (lavoro);

-- I due conti: quello del giorno per tutti i negozi (le restituite tengono il posto), quello del
-- mese per un negozio (solo le partite). L'indice del giorno di una versione di prova contava solo
-- le partite: se c'era, lascia il posto a quello nuovo (è un indice, nessun dato si perde).
DROP INDEX IF EXISTS public.richieste_sito_dal_pulsante_per_giorno;
CREATE INDEX IF NOT EXISTS richieste_sito_dal_pulsante_del_giorno
  ON public.richieste_sito_dal_pulsante (giorno) WHERE stato IN ('partita', 'restituita');
-- Quello del negozio serve al mese (solo le partite) e ai 3 al giorno (partite e restituite): il
-- filtro largo vale per tutti e due. Quello di una versione di prova, se c'era, lascia il posto.
DROP INDEX IF EXISTS public.richieste_sito_dal_pulsante_per_negozio;
CREATE INDEX IF NOT EXISTS richieste_sito_dal_pulsante_del_negozio
  ON public.richieste_sito_dal_pulsante (seller_id, giorno) WHERE stato IN ('partita', 'restituita');

COMMENT ON TABLE public.richieste_sito_dal_pulsante IS
  'Le richieste del pulsante «Genera il mio sito», per i tetti: 10 al mese gratis, nessun tetto del mese con l''abbonamento, 10 al giorno in tutto, 3 al giorno per negozio anche per gli abbonati (999zt; tetto del mese deciso da Nicola il 10/12/2026).';

-- ④ Le funzioni ---------------------------------------------------------------------------------

-- I tetti, in un posto solo. Una versione di prova aveva due tetti invece di tre: cambiare le
-- colonne di una funzione chiede di ricrearla (nessun dato dentro, le altre la chiamano per nome).
-- Il mese: 10 con la versione gratis; con l'abbonamento `mese` è NULL, cioè nessun tetto del mese
-- (Nicola, 10/12/2026: «tieni 10 modifiche al mese gratis e nell'abbonamento invece sono
-- illimitate»; erano 20). Rilanciare il file su un database che ha la versione con 20 la sostituisce.
DROP FUNCTION IF EXISTS public.sito_dal_pulsante_tetti(boolean);
CREATE FUNCTION public.sito_dal_pulsante_tetti(p_abbonato boolean, OUT mese integer, OUT giorno integer, OUT negozio_giorno integer)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $fn$
  SELECT CASE WHEN p_abbonato THEN NULL ELSE 10 END, 10, 3;
$fn$;

-- Il conto a un'ora data: quante richieste partite ha il negozio nel mese di Piacenza, quante ce
-- ne sono in tutto nel giorno di Piacenza, e i tetti.
CREATE OR REPLACE FUNCTION public.sito_dal_pulsante_conto_al(p_seller uuid, p_abbonato boolean, p_adesso timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_oggi date := (p_adesso AT TIME ZONE 'Europe/Rome')::date;
  v_mese date := date_trunc('month', (p_adesso AT TIME ZONE 'Europe/Rome'))::date;
  v_tetti record;
  v_usati integer;
  v_oggi_tutti integer;
  v_oggi_negozio integer;
BEGIN
  SELECT * INTO v_tetti FROM public.sito_dal_pulsante_tetti(coalesce(p_abbonato, false));
  SELECT count(*) INTO v_usati
    FROM public.richieste_sito_dal_pulsante
   WHERE seller_id = p_seller AND stato = 'partita'
     AND giorno >= v_mese AND giorno < (v_mese + interval '1 month')::date;
  -- Il giorno conta anche le restituite: il sito non è arrivato, ma l'AD ci ha lavorato (o poteva).
  SELECT count(*) INTO v_oggi_tutti
    FROM public.richieste_sito_dal_pulsante
   WHERE stato IN ('partita', 'restituita') AND giorno = v_oggi;
  -- I 3 al giorno del negozio (10/12 alle 13:14): anche qui le restituite tengono il posto.
  SELECT count(*) INTO v_oggi_negozio
    FROM public.richieste_sito_dal_pulsante
   WHERE seller_id = p_seller AND stato IN ('partita', 'restituita') AND giorno = v_oggi;
  RETURN jsonb_build_object(
    'usati', v_usati, 'tetto', v_tetti.mese,
    'oggi', v_oggi_tutti, 'tetto_giorno', v_tetti.giorno,
    'oggi_negozio', v_oggi_negozio, 'tetto_negozio_giorno', v_tetti.negozio_giorno);
END
$fn$;

-- Il corpo della richiesta, con l'ora come argomento (le prove la fissano). Vedi l'intestazione.
CREATE OR REPLACE FUNCTION public.sito_dal_pulsante_prendi(
  p_seller uuid, p_abbonato boolean, p_lavoro uuid, p_nome text, p_fascia text, p_adesso timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_stato text;
  v_conto jsonb;
BEGIN
  IF p_seller IS NULL OR p_lavoro IS NULL OR p_abbonato IS NULL OR p_adesso IS NULL THEN
    RAISE EXCEPTION 'negozio, lavoro, abbonamento e ora servono tutti' USING ERRCODE = '22023';
  END IF;
  IF p_fascia IS DISTINCT FROM (CASE WHEN p_abbonato THEN 'premium' ELSE 'business' END) THEN
    RAISE EXCEPTION 'la fascia non va con l''abbonamento' USING ERRCODE = '22023';
  END IF;

  -- Un lucchetto solo per tutti i negozi, fino alla fine della transazione. Il tetto del giorno è
  -- di tutti: con un lucchetto per negozio, due negozi sull'ultimo posto passerebbero insieme. Le
  -- richieste sono al massimo dieci al giorno: mettersi in fila non costa niente.
  PERFORM pg_advisory_xact_lock(hashtextextended('siti_dal_pulsante', 0));

  INSERT INTO public.siti_dal_pulsante (seller_id, nome_attivita, fascia)
  VALUES (p_seller, p_nome, p_fascia)
  ON CONFLICT (seller_id) DO NOTHING;
  SELECT sito_stato INTO v_stato FROM public.siti_dal_pulsante WHERE seller_id = p_seller FOR UPDATE;

  v_conto := public.sito_dal_pulsante_conto_al(p_seller, p_abbonato, p_adesso);

  -- Una corsa alla volta per negozio: il secondo clic trova quella del primo.
  IF v_stato = 'in_corso' THEN
    RETURN v_conto || jsonb_build_object('esito', 'in_corso');
  END IF;
  -- Il tetto del mese c'è solo per la versione gratis: per l'abbonato `tetto` è null e si passa
  -- dritti ai due tetti del giorno, che valgono per tutti (Nicola, 10/12/2026).
  IF (v_conto->>'tetto') IS NOT NULL AND (v_conto->>'usati')::int >= (v_conto->>'tetto')::int THEN
    RETURN v_conto || jsonb_build_object('esito', 'tetto_mese');
  END IF;
  -- Prima i 3 del negozio, poi i 10 di tutti: a chi ha già provato 3 volte si dice la cosa sua.
  -- Stessa transazione e stesso lucchetto degli altri tetti: due clic insieme non fanno la 4ª.
  IF (v_conto->>'oggi_negozio')::int >= (v_conto->>'tetto_negozio_giorno')::int THEN
    RETURN v_conto || jsonb_build_object('esito', 'tetto_negozio_giorno');
  END IF;
  IF (v_conto->>'oggi')::int >= (v_conto->>'tetto_giorno')::int THEN
    RETURN v_conto || jsonb_build_object('esito', 'tetto_giorno');
  END IF;

  INSERT INTO public.richieste_sito_dal_pulsante (seller_id, lavoro, abbonato, chiesta_il)
  VALUES (p_seller, p_lavoro, p_abbonato, p_adesso);
  -- Il sito online, se c'è, non si tocca: resta online finché il nuovo non è pronto. Anche il suo
  -- nome: se il negozio l'ha cambiato, il nome nuovo aspetta in `nome_richiesto` e passa al sito
  -- solo col sito nuovo. Altrimenti il sito di prima finirebbe sotto l'indirizzo nuovo, col nome
  -- vecchio scritto dentro, e ci resterebbe se il nuovo va storto.
  UPDATE public.siti_dal_pulsante
     SET sito_stato = 'in_corso', lavoro_sito = p_lavoro, sito_errore = NULL,
         nome_richiesto = p_nome, fascia = p_fascia,
         nome_attivita = CASE WHEN sito IS NULL THEN p_nome ELSE nome_attivita END
   WHERE seller_id = p_seller;

  RETURN jsonb_build_object(
    'esito', 'presa',
    'usati', (v_conto->>'usati')::int + 1, 'tetto', (v_conto->>'tetto')::int,
    'oggi', (v_conto->>'oggi')::int + 1, 'tetto_giorno', (v_conto->>'tetto_giorno')::int,
    'oggi_negozio', (v_conto->>'oggi_negozio')::int + 1, 'tetto_negozio_giorno', (v_conto->>'tetto_negozio_giorno')::int);
END
$fn$;

-- La porta del server: la stessa cosa, con l'ora del database.
CREATE OR REPLACE FUNCTION public.chiedi_sito_dal_pulsante(
  p_seller uuid, p_abbonato boolean, p_lavoro uuid, p_nome text, p_fascia text)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT public.sito_dal_pulsante_prendi(p_seller, p_abbonato, p_lavoro, p_nome, p_fascia, now());
$fn$;

CREATE OR REPLACE FUNCTION public.conto_sito_dal_pulsante(p_seller uuid, p_abbonato boolean)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT public.sito_dal_pulsante_conto_al(p_seller, p_abbonato, now());
$fn$;

-- n8n di sicuro non ha preso il lavoro: la richiesta resta scritta ma non conta (né nel mese, né nei
-- 3 al giorno del negozio, né nei 10 di tutti: deciso da Nicola il 10/12/2026 alle 22:10), e la riga
-- torna «da_collegare» col motivo. Tocca solo la corsa di quel codice, e solo se è ancora in corso: la
-- riga si blocca per prima (FOR UPDATE), così due chiamate insieme non passano tutte e due.
CREATE OR REPLACE FUNCTION public.sito_dal_pulsante_non_partito(p_lavoro uuid, p_motivo text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_motivo text := left(coalesce(nullif(btrim(p_motivo), ''), 'Il sito non è partito.'), 400);
  v_seller uuid;
BEGIN
  SELECT seller_id INTO v_seller FROM public.siti_dal_pulsante
   WHERE lavoro_sito = p_lavoro AND sito_stato = 'in_corso' FOR UPDATE;
  IF v_seller IS NULL THEN
    RETURN false;
  END IF;
  UPDATE public.richieste_sito_dal_pulsante
     SET stato = 'non_partita', motivo = v_motivo
   WHERE lavoro = p_lavoro AND stato = 'partita';
  UPDATE public.siti_dal_pulsante
     SET sito_stato = 'da_collegare', lavoro_sito = NULL, sito_errore = v_motivo, nome_richiesto = NULL
   WHERE seller_id = v_seller;
  RETURN true;
END
$fn$;

-- La corsa è finita senza sito (regola del 10/12 alle 11:57): la pressione del mese torna al
-- negozio («restituita»), il posto del giorno resta usato, la riga va in «errore» col motivo e il
-- sito di prima, se c'è, resta online. Solo una corsa ancora in corso, bloccata per prima: chiudere
-- due volte (la pagina e il lavoro a orario insieme) restituisce una volta sola. Il codice del
-- lavoro resta sulla riga: un esito che arriva dopo non trova più la corsa in corso e non entra.
CREATE OR REPLACE FUNCTION public.sito_dal_pulsante_senza_sito(p_lavoro uuid, p_motivo text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_motivo text := left(coalesce(nullif(btrim(p_motivo), ''), 'Il sito nuovo non è arrivato.'), 400);
  v_seller uuid;
BEGIN
  SELECT seller_id INTO v_seller FROM public.siti_dal_pulsante
   WHERE lavoro_sito = p_lavoro AND sito_stato = 'in_corso' FOR UPDATE;
  IF v_seller IS NULL THEN
    RETURN false;
  END IF;
  UPDATE public.richieste_sito_dal_pulsante
     SET stato = 'restituita', motivo = v_motivo
   WHERE lavoro = p_lavoro AND stato = 'partita';
  UPDATE public.siti_dal_pulsante
     SET sito_stato = 'errore', sito_errore = v_motivo, nome_richiesto = NULL
   WHERE seller_id = v_seller;
  RETURN true;
END
$fn$;

-- Permessi delle funzioni: le chiama solo il server. Il corpo con l'ora (`prendi`) e il conto a
-- un'ora data non li chiama nemmeno lui: li usano le altre funzioni, coi permessi del proprietario.
REVOKE ALL ON FUNCTION public.sito_dal_pulsante_tetti(boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sito_dal_pulsante_tetti(boolean) FROM anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.sito_dal_pulsante_conto_al(uuid, boolean, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sito_dal_pulsante_conto_al(uuid, boolean, timestamptz) FROM anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.sito_dal_pulsante_prendi(uuid, boolean, uuid, text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sito_dal_pulsante_prendi(uuid, boolean, uuid, text, text, timestamptz) FROM anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.chiedi_sito_dal_pulsante(uuid, boolean, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.chiedi_sito_dal_pulsante(uuid, boolean, uuid, text, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chiedi_sito_dal_pulsante(uuid, boolean, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.conto_sito_dal_pulsante(uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.conto_sito_dal_pulsante(uuid, boolean) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.conto_sito_dal_pulsante(uuid, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.sito_dal_pulsante_non_partito(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sito_dal_pulsante_non_partito(uuid, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sito_dal_pulsante_non_partito(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.sito_dal_pulsante_senza_sito(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sito_dal_pulsante_senza_sito(uuid, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sito_dal_pulsante_senza_sito(uuid, text) TO service_role;

-- ⑤ Regole di accesso e permessi delle tabelle --------------------------------------------------
-- Prima REVOKE ALL (Supabase dà da solo tutti i permessi su ogni tabella nuova, DELETE e
-- TRUNCATE compresi), poi solo quello che serve.

ALTER TABLE public.siti_dal_pulsante ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.siti_dal_pulsante_archivio ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.richieste_sito_dal_pulsante ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.siti_dal_pulsante FROM PUBLIC, anon, authenticated, service_role;
-- Il server chiude le corse col sito («pronto»): aggiorna e basta. Le righe nascono dalla funzione;
-- le corse senza sito le chiudono le due funzioni qui sopra (il grilletto rifiuta l'altra strada).
GRANT SELECT, UPDATE ON TABLE public.siti_dal_pulsante TO service_role;

-- Nessuna lettura dal browser (collaudo del 10/12): la riga porta il codice del lavoro, il motivo
-- e le note dell'AD per il team. La pagina passa dal server. La policy di lettura di una versione
-- di prova, se c'era, se ne va: senza permessi e senza policy la tabella la tocca solo il server.
DROP POLICY IF EXISTS siti_dal_pulsante_il_negozio_legge_il_suo ON public.siti_dal_pulsante;

REVOKE ALL ON TABLE public.siti_dal_pulsante_archivio FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.siti_dal_pulsante_archivio TO service_role;

REVOKE ALL ON TABLE public.richieste_sito_dal_pulsante FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.richieste_sito_dal_pulsante TO service_role;

-- Le sequenze dei numeri delle righe (le due colonne «identity»): Supabase dà da solo a anon e
-- authenticated anche USAGE e UPDATE sulle sequenze nuove. Qui non le usa nessuno da fuori.
REVOKE USAGE, SELECT, UPDATE ON SEQUENCE public.richieste_sito_dal_pulsante_id_seq FROM PUBLIC, anon, authenticated;
REVOKE USAGE, SELECT, UPDATE ON SEQUENCE public.siti_dal_pulsante_archivio_id_seq FROM PUBLIC, anon, authenticated;

COMMIT;
