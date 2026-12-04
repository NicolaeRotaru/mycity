-- 999zq — Le fondamenta delle undici voci europee che MyCity può ospitare (04/12/2026).
--
-- Nicola, 04/12/2026: «Noi possiamo inserire dentro mycity tutte e 12» (le dodici voci con cui
-- l'Unione europea misura quanto è digitale un'attività), poi «ok costruisci adesso le base… di
-- tutte e undici… le fondamenta in verità». Qui ci sono i posti dove scrivere che le undici voci
-- nostre chiedono. Ogni pezzo si mostra al negoziante quando il suo interruttore si accende
-- (lib/funzioni-al-lancio.ts): le fondamenta ci sono tutte, le stanze si aprono una alla volta.
--
-- ① `public.note_sui_clienti` — una nota del negozio su un suo cliente («vuole il pane ben cotto»),
--    accanto alla lista dei clienti che adesso si può anche scaricare. È la voce «gestione dei
--    clienti». Una riga per coppia negozio-cliente. Il negozio legge e scrive solo le sue, e solo su
--    chi ha comprato da lui almeno una volta: la nota non è uno schedario di persone qualsiasi.
--    Nessuno la cancella dal browser (la regola di Nicola: non si cancella, si archivia); svuotarla
--    vuol dire scriverla vuota.
--
-- ② `public.numeri_del_negozio_dichiarati` — quanto incassa il negozio in un anno, quanto va la sua
--    linea internet e quante persone ci lavorano, scritti da lui se vuole. Servono a tre conti: le
--    vendite online sopra l'1% dell'incasso, la linea da almeno 30 megabit al secondo, e più di metà
--    di chi lavora che usa internet per il lavoro. Li legge e li scrive solo il negozio: l'incasso è
--    un dato suo, non lo vede nemmeno l'amministratore dal browser.
--
-- ③ `public.collaboratori_del_negozio` — le persone che il titolare invita nel pannello (la voce
--    «più di metà di chi lavora usa internet»). Il negozio scrive solo l'indirizzo email: l'invito
--    nasce «invitato» e senza persona collegata. A collegare la persona, quando entra con quella
--    email, sarà il server (chiave di servizio), mai il browser: così nessuno si aggancia da solo
--    al pannello di un altro. Il negozio può solo archiviare un invito o rinnovarlo. Al massimo 20
--    righe per negozio, archiviate comprese: siccome non si cancella niente, sono 20 per sempre (un
--    tetto contro l'abuso; si alza qui se servirà). Il tetto lo tiene un grilletto, non la politica:
--    vale anche per un inserimento di 25 righe in un colpo solo e per due richieste in contemporanea.
--    Chi costruirà l'invito: dal browser `.insert()`, non `.upsert()` (l'upsert prova a riscrivere
--    seller_id ed email, che il browser non può toccare, e fallisce sempre).
--    La persona invitata vede la sua riga, e basta. Per ora l'invito non apre nessuna porta: i
--    permessi del collaboratore arrivano col loro pezzo, a interruttore acceso.
--
-- ④ `public.vendite_al_banco` — quanto ha incassato il negozio al banco in un giorno. È la base del
--    gestionale (la voce 8): oggi il negozio lo può scrivere a mano, domani lo porterà la cassa
--    telematica (origine «cassa», scritta solo dal server). Niente date nel futuro.
--
-- ⑤ `public.strumenti_usati_dal_negozio` — quante volte il negozio ha usato la scheda del prodotto
--    scritta dalla foto (la voce 9 conta quando la si usa, non quando c'è). La scrive solo il server,
--    con la funzione `segna_strumento_usato`; il negozio la legge.
--
-- ⑥ `public.vendite_online_dell_anno()` — quanto ha venduto il negozio su MyCity nell'ultimo anno,
--    in centesimi, contato per difetto (le voci 4 e 6: «vendite online sopra l'1% dell'incasso»).
--    Non è una tabella: è una somma sugli ordini che il negozio vede già.
--
-- Il codice funziona anche prima di questa migrazione: senza le tabelle la lista dei clienti si
-- scarica lo stesso (senza note), i campi dei numeri non compaiono e le voci restano come oggi.
--
-- Quando una persona chiede di essere cancellata: le sue righe spariscono con lei (ON DELETE
-- CASCADE su auth.users), in tutte e cinque le tabelle. Due casi in più li fa il codice
-- (lib/account/cancellazione.ts): la nota su un cliente si svuota prima, perché è testo libero su una
-- persona; e un invito mai accettato non ha ancora la persona collegata, quindi la cascata non lo
-- trova: lo si cerca per email e lo si toglie.
--
-- Permessi: per ogni tabella prima REVOKE ALL, poi solo quello che serve. Supabase dà da solo tutti i
-- permessi su ogni tabella e funzione nuova; senza il REVOKE ALL resterebbero DELETE, TRUNCATE (che
-- ignora le regole di accesso), REFERENCES e TRIGGER. Le date di aggiornamento le mette il database
-- (grilletto `fondamenta_aggiornato_adesso`), non il browser.
--
-- NUMERO. «999zq» viene dopo «999zp_» nell'ordine di byte (LC_ALL=C sort): la 999zp è «chi ha mandato il negozio», già applicata.
-- SI PUÒ RIESEGUIRE: IF NOT EXISTS su tabelle, colonne e indici; politiche e funzione si ricreano.
-- NON si applica a mano: la applica Nicola dopo «ok migrazioni».
-- COME SI TORNA INDIETRO (solo se le tabelle sono vuote; altrimenti si archiviano, non si cancellano):
--   DROP FUNCTION IF EXISTS public.vendite_online_dell_anno();
--   DROP FUNCTION IF EXISTS public.segna_strumento_usato(uuid, text);
--   DROP FUNCTION IF EXISTS public.collaboratori_tetto_degli_inviti();
--   DROP FUNCTION IF EXISTS public.fondamenta_aggiornato_adesso();
--   DROP TABLE IF EXISTS public.strumenti_usati_dal_negozio;
--   DROP TABLE IF EXISTS public.vendite_al_banco;
--   DROP TABLE IF EXISTS public.collaboratori_del_negozio;
--   DROP TABLE IF EXISTS public.note_sui_clienti;
--   DROP TABLE IF EXISTS public.numeri_del_negozio_dichiarati;

BEGIN;

-- La data di aggiornamento la scrive il database, a ogni inserimento e modifica: dal browser
-- arriverebbe qualunque data.
CREATE OR REPLACE FUNCTION public.fondamenta_aggiornato_adesso()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  NEW.aggiornato_il := now();
  RETURN NEW;
END
$fn$;

REVOKE ALL ON FUNCTION public.fondamenta_aggiornato_adesso() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fondamenta_aggiornato_adesso() FROM anon, authenticated;

-- ① Le note sui clienti ------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.note_sui_clienti (
  seller_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  cliente_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  nota text NOT NULL DEFAULT '' CHECK (char_length(nota) <= 500),
  aggiornato_il timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (seller_id, cliente_id),
  CONSTRAINT note_sui_clienti_non_su_se_stesso CHECK (seller_id <> cliente_id)
);

CREATE INDEX IF NOT EXISTS note_sui_clienti_cliente_idx ON public.note_sui_clienti (cliente_id);

DROP TRIGGER IF EXISTS note_sui_clienti_aggiornato ON public.note_sui_clienti;
CREATE TRIGGER note_sui_clienti_aggiornato BEFORE INSERT OR UPDATE ON public.note_sui_clienti
  FOR EACH ROW EXECUTE FUNCTION public.fondamenta_aggiornato_adesso();

ALTER TABLE public.note_sui_clienti ENABLE ROW LEVEL SECURITY;

-- Leggere: il negozio le sue. Scrivere e cambiare: il negozio le sue, e solo su un cliente che ha
-- un ordine con lui. Cancellare: nessuna politica e nessun permesso.
DROP POLICY IF EXISTS note_sui_clienti_lettura ON public.note_sui_clienti;
CREATE POLICY note_sui_clienti_lettura ON public.note_sui_clienti
  FOR SELECT TO authenticated
  USING (seller_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS note_sui_clienti_scrittura ON public.note_sui_clienti;
CREATE POLICY note_sui_clienti_scrittura ON public.note_sui_clienti
  FOR INSERT TO authenticated
  WITH CHECK (
    seller_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.orders o
       WHERE o.seller_id = (SELECT auth.uid())
         AND o.user_id = note_sui_clienti.cliente_id
    )
  );

DROP POLICY IF EXISTS note_sui_clienti_modifica ON public.note_sui_clienti;
CREATE POLICY note_sui_clienti_modifica ON public.note_sui_clienti
  FOR UPDATE TO authenticated
  USING (seller_id = (SELECT auth.uid()))
  WITH CHECK (
    seller_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.orders o
       WHERE o.seller_id = (SELECT auth.uid())
         AND o.user_id = note_sui_clienti.cliente_id
    )
  );

REVOKE ALL ON TABLE public.note_sui_clienti FROM PUBLIC;
REVOKE ALL ON TABLE public.note_sui_clienti FROM anon;
REVOKE ALL ON TABLE public.note_sui_clienti FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.note_sui_clienti TO authenticated;
GRANT ALL ON TABLE public.note_sui_clienti TO service_role;

COMMENT ON TABLE public.note_sui_clienti IS
  'Note del negozio sui suoi clienti (04/12/2026, le dodici voci europee: la gestione dei clienti). Una riga per negozio e cliente; il negozio legge e scrive solo le sue, solo su chi ha un ordine con lui; nessuno le cancella dal browser. Spariscono con l''account di una delle due persone.';

-- ② I numeri che dichiara il negozio -----------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.numeri_del_negozio_dichiarati (
  seller_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  incasso_annuo_euro integer NULL CHECK (incasso_annuo_euro IS NULL OR incasso_annuo_euro BETWEEN 1 AND 100000000),
  linea_mbps integer NULL CHECK (linea_mbps IS NULL OR linea_mbps BETWEEN 1 AND 100000),
  persone_che_lavorano integer NULL CHECK (persone_che_lavorano IS NULL OR persone_che_lavorano BETWEEN 1 AND 10000),
  aggiornato_il timestamptz NOT NULL DEFAULT now()
);

-- Se la tabella c'era già senza la terza colonna.
ALTER TABLE public.numeri_del_negozio_dichiarati
  ADD COLUMN IF NOT EXISTS persone_che_lavorano integer NULL
  CHECK (persone_che_lavorano IS NULL OR persone_che_lavorano BETWEEN 1 AND 10000);

ALTER TABLE public.numeri_del_negozio_dichiarati ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS numeri_del_negozio_dichiarati_aggiornato ON public.numeri_del_negozio_dichiarati;
CREATE TRIGGER numeri_del_negozio_dichiarati_aggiornato BEFORE INSERT OR UPDATE ON public.numeri_del_negozio_dichiarati
  FOR EACH ROW EXECUTE FUNCTION public.fondamenta_aggiornato_adesso();

-- Solo il negozio, e solo se è un negozio: un cliente non ha niente da dichiarare qui.
DROP POLICY IF EXISTS numeri_del_negozio_dichiarati_lettura ON public.numeri_del_negozio_dichiarati;
CREATE POLICY numeri_del_negozio_dichiarati_lettura ON public.numeri_del_negozio_dichiarati
  FOR SELECT TO authenticated
  USING (seller_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS numeri_del_negozio_dichiarati_scrittura ON public.numeri_del_negozio_dichiarati;
CREATE POLICY numeri_del_negozio_dichiarati_scrittura ON public.numeri_del_negozio_dichiarati
  FOR INSERT TO authenticated
  WITH CHECK (
    seller_id = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.role = 'seller')
  );

DROP POLICY IF EXISTS numeri_del_negozio_dichiarati_modifica ON public.numeri_del_negozio_dichiarati;
CREATE POLICY numeri_del_negozio_dichiarati_modifica ON public.numeri_del_negozio_dichiarati
  FOR UPDATE TO authenticated
  USING (seller_id = (SELECT auth.uid()))
  WITH CHECK (
    seller_id = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.role = 'seller')
  );

REVOKE ALL ON TABLE public.numeri_del_negozio_dichiarati FROM PUBLIC;
REVOKE ALL ON TABLE public.numeri_del_negozio_dichiarati FROM anon;
REVOKE ALL ON TABLE public.numeri_del_negozio_dichiarati FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.numeri_del_negozio_dichiarati TO authenticated;
GRANT ALL ON TABLE public.numeri_del_negozio_dichiarati TO service_role;

COMMENT ON TABLE public.numeri_del_negozio_dichiarati IS
  'Incasso dell''anno, velocità della linea internet e persone che lavorano, dichiarati dal negozio se vuole (04/12/2026, le dodici voci europee: vendite online sopra l''1% dell''incasso, linea da almeno 30 megabit, più di metà di chi lavora su internet). Li legge e scrive solo il negozio.';

-- ③ I collaboratori del negozio ----------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.collaboratori_del_negozio (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254 AND email = lower(btrim(email)) AND position('@' IN email) > 1),
  collaboratore_id uuid NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  stato text NOT NULL DEFAULT 'invitato' CHECK (stato IN ('invitato', 'attivo', 'archiviato')),
  invitato_il timestamptz NOT NULL DEFAULT now(),
  accettato_il timestamptz NULL,
  -- Un invito ancora aperto non ha una persona; uno attivo ce l'ha sempre.
  CONSTRAINT collaboratori_invito_senza_persona CHECK (stato <> 'invitato' OR collaboratore_id IS NULL),
  CONSTRAINT collaboratori_attivo_con_persona CHECK (stato <> 'attivo' OR (collaboratore_id IS NOT NULL AND accettato_il IS NOT NULL)),
  CONSTRAINT collaboratori_non_se_stesso CHECK (collaboratore_id IS NULL OR collaboratore_id <> seller_id),
  CONSTRAINT collaboratori_una_email_per_negozio UNIQUE (seller_id, email)
);

CREATE INDEX IF NOT EXISTS collaboratori_del_negozio_persona_idx ON public.collaboratori_del_negozio (collaboratore_id) WHERE collaboratore_id IS NOT NULL;

ALTER TABLE public.collaboratori_del_negozio ENABLE ROW LEVEL SECURITY;

-- Il tetto dei 20 inviti. Non sta nella politica: una politica che legge la sua stessa tabella fa
-- fermare Postgres («infinite recursion detected in policy»), e una funzione chiamata dalla politica
-- vede il database com'era all'inizio dell'istruzione, quindi un inserimento di 25 righe in un colpo
-- solo passerebbe intero. Un grilletto riga per riga conta davvero, e il lucchetto per negozio mette
-- in fila due richieste arrivate insieme: la seconda conta dopo che la prima ha finito.
CREATE OR REPLACE FUNCTION public.collaboratori_tetto_degli_inviti()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('collaboratori_del_negozio:' || NEW.seller_id::text, 0));
  IF (SELECT count(*) FROM public.collaboratori_del_negozio WHERE seller_id = NEW.seller_id) >= 20 THEN
    RAISE EXCEPTION 'al massimo 20 inviti per negozio' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$fn$;

REVOKE ALL ON FUNCTION public.collaboratori_tetto_degli_inviti() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.collaboratori_tetto_degli_inviti() FROM anon, authenticated;

DROP TRIGGER IF EXISTS collaboratori_tetto ON public.collaboratori_del_negozio;
CREATE TRIGGER collaboratori_tetto BEFORE INSERT ON public.collaboratori_del_negozio
  FOR EACH ROW EXECUTE FUNCTION public.collaboratori_tetto_degli_inviti();

DROP POLICY IF EXISTS collaboratori_lettura ON public.collaboratori_del_negozio;
CREATE POLICY collaboratori_lettura ON public.collaboratori_del_negozio
  FOR SELECT TO authenticated
  USING (seller_id = (SELECT auth.uid()) OR collaboratore_id = (SELECT auth.uid()));

-- Invitare: solo un negozio, solo per sé (il tetto dei 20 lo tiene il grilletto qui sopra). Le
-- colonne che il browser può scrivere sono solo seller_id ed email (permessi per colonna, sotto):
-- stato, persona e date le mette il database o il server.
DROP POLICY IF EXISTS collaboratori_invito ON public.collaboratori_del_negozio;
CREATE POLICY collaboratori_invito ON public.collaboratori_del_negozio
  FOR INSERT TO authenticated
  WITH CHECK (
    seller_id = (SELECT auth.uid())
    AND stato = 'invitato'
    AND collaboratore_id IS NULL
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.role = 'seller')
  );

-- Cambiare: solo lo stato, e solo verso «archiviato» o di nuovo «invitato» (un invito rinnovato).
-- «attivo» lo scrive solo il server, quando la persona entra: i vincoli sopra impediscono anche di
-- rimettere «invitato» su una riga che ha già una persona.
DROP POLICY IF EXISTS collaboratori_modifica ON public.collaboratori_del_negozio;
CREATE POLICY collaboratori_modifica ON public.collaboratori_del_negozio
  FOR UPDATE TO authenticated
  USING (seller_id = (SELECT auth.uid()))
  WITH CHECK (seller_id = (SELECT auth.uid()) AND stato IN ('invitato', 'archiviato'));

REVOKE ALL ON TABLE public.collaboratori_del_negozio FROM PUBLIC;
REVOKE ALL ON TABLE public.collaboratori_del_negozio FROM anon;
REVOKE ALL ON TABLE public.collaboratori_del_negozio FROM authenticated;
GRANT SELECT ON TABLE public.collaboratori_del_negozio TO authenticated;
GRANT INSERT (seller_id, email) ON TABLE public.collaboratori_del_negozio TO authenticated;
GRANT UPDATE (stato) ON TABLE public.collaboratori_del_negozio TO authenticated;
GRANT ALL ON TABLE public.collaboratori_del_negozio TO service_role;

COMMENT ON TABLE public.collaboratori_del_negozio IS
  'Le persone che il titolare invita nel pannello (04/12/2026, le dodici voci europee: più di metà di chi lavora usa internet). Il browser scrive solo email e stato verso archiviato/invitato; la persona la collega il server. Nessuno cancella dal browser.';

-- ④ Le vendite al banco ------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.vendite_al_banco (
  seller_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  giorno date NOT NULL CHECK (giorno >= DATE '2020-01-01'),
  origine text NOT NULL DEFAULT 'a_mano' CHECK (origine IN ('a_mano', 'cassa')),
  totale_cents bigint NOT NULL CHECK (totale_cents BETWEEN 0 AND 10000000000),
  scontrini integer NULL CHECK (scontrini IS NULL OR scontrini BETWEEN 0 AND 100000),
  aggiornato_il timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (seller_id, giorno, origine)
);

ALTER TABLE public.vendite_al_banco ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS vendite_al_banco_aggiornato ON public.vendite_al_banco;
CREATE TRIGGER vendite_al_banco_aggiornato BEFORE INSERT OR UPDATE ON public.vendite_al_banco
  FOR EACH ROW EXECUTE FUNCTION public.fondamenta_aggiornato_adesso();

DROP POLICY IF EXISTS vendite_al_banco_lettura ON public.vendite_al_banco;
CREATE POLICY vendite_al_banco_lettura ON public.vendite_al_banco
  FOR SELECT TO authenticated
  USING (seller_id = (SELECT auth.uid()));

-- Il negozio scrive solo le sue righe a mano, e non per un giorno che deve ancora venire (ora di
-- Piacenza). Quelle della cassa le scrive il server.
DROP POLICY IF EXISTS vendite_al_banco_scrittura ON public.vendite_al_banco;
CREATE POLICY vendite_al_banco_scrittura ON public.vendite_al_banco
  FOR INSERT TO authenticated
  WITH CHECK (
    seller_id = (SELECT auth.uid())
    AND origine = 'a_mano'
    AND giorno <= (now() AT TIME ZONE 'Europe/Rome')::date
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.role = 'seller')
  );

DROP POLICY IF EXISTS vendite_al_banco_modifica ON public.vendite_al_banco;
CREATE POLICY vendite_al_banco_modifica ON public.vendite_al_banco
  FOR UPDATE TO authenticated
  USING (seller_id = (SELECT auth.uid()) AND origine = 'a_mano')
  WITH CHECK (
    seller_id = (SELECT auth.uid())
    AND origine = 'a_mano'
    AND giorno <= (now() AT TIME ZONE 'Europe/Rome')::date
  );

REVOKE ALL ON TABLE public.vendite_al_banco FROM PUBLIC;
REVOKE ALL ON TABLE public.vendite_al_banco FROM anon;
REVOKE ALL ON TABLE public.vendite_al_banco FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.vendite_al_banco TO authenticated;
GRANT ALL ON TABLE public.vendite_al_banco TO service_role;

COMMENT ON TABLE public.vendite_al_banco IS
  'Incasso al banco di un giorno (04/12/2026, le dodici voci europee: la base del gestionale). A mano dal negozio, o dalla cassa telematica scritto dal server. Lo legge solo il negozio; nessuno cancella dal browser.';

-- ⑤ Gli strumenti usati dal negozio --------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.strumenti_usati_dal_negozio (
  seller_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  strumento text NOT NULL CHECK (strumento IN ('scheda_dalla_foto')),
  usi integer NOT NULL DEFAULT 1 CHECK (usi >= 1),
  primo_uso timestamptz NOT NULL DEFAULT now(),
  ultimo_uso timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (seller_id, strumento)
);

ALTER TABLE public.strumenti_usati_dal_negozio ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS strumenti_usati_lettura ON public.strumenti_usati_dal_negozio;
CREATE POLICY strumenti_usati_lettura ON public.strumenti_usati_dal_negozio
  FOR SELECT TO authenticated
  USING (seller_id = (SELECT auth.uid()));

REVOKE ALL ON TABLE public.strumenti_usati_dal_negozio FROM PUBLIC;
REVOKE ALL ON TABLE public.strumenti_usati_dal_negozio FROM anon;
REVOKE ALL ON TABLE public.strumenti_usati_dal_negozio FROM authenticated;
GRANT SELECT ON TABLE public.strumenti_usati_dal_negozio TO authenticated;
GRANT ALL ON TABLE public.strumenti_usati_dal_negozio TO service_role;

COMMENT ON TABLE public.strumenti_usati_dal_negozio IS
  'Quante volte il negozio ha usato uno strumento (04/12/2026, le dodici voci europee: la scheda del prodotto scritta dalla foto conta quando la si usa). La scrive solo il server con segna_strumento_usato; il negozio la legge.';

-- Una chiamata, un uso in più: tutto in una riga sola, senza leggere prima.
CREATE OR REPLACE FUNCTION public.segna_strumento_usato(p_seller uuid, p_strumento text)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $fn$
  INSERT INTO public.strumenti_usati_dal_negozio AS s (seller_id, strumento)
  VALUES (p_seller, p_strumento)
  ON CONFLICT (seller_id, strumento)
  DO UPDATE SET usi = LEAST(s.usi, 2000000000) + 1, ultimo_uso = now();
$fn$;

REVOKE ALL ON FUNCTION public.segna_strumento_usato(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.segna_strumento_usato(uuid, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.segna_strumento_usato(uuid, text) TO service_role;

-- ⑥ Le vendite online dell'anno -----------------------------------------------------------------
-- La funzione del cruscotto (`numeri_del_negozio`, migrazione 126) somma il totale intero degli ordini
-- pagati O rimborsati in parte, e non toglie i rimborsi: un ordine da 1.000 euro rimborsato per 900
-- entrerebbe per 1.000, e un negozio da 50.000 euro l'anno passerebbe l'1% con 100 euro venduti
-- davvero. Qui si conta per difetto, perché il numero può finire allegato a una domanda di contributo:
--  · solo gli ordini pagati per intero (non quelli rimborsati in parte: lì finisce anche una
--    contestazione persa) e senza nessuna contestazione aperta o chiusa;
--  · non annullati, degli ultimi 365 giorni;
--  · il totale meno quello che è tornato al cliente, meno spedizione e quota di consegna, che non
--    sono soldi del negozio. Il credito MyCity usato dal cliente non si aggiunge.
-- Il negozio legge solo i suoi ordini: niente parametro, l'id viene dall'accesso, e la regola di
-- accesso degli ordini vale lo stesso (SECURITY INVOKER).
CREATE OR REPLACE FUNCTION public.vendite_online_dell_anno()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $fn$
  SELECT coalesce(sum(greatest(0::bigint,
           round(o.total_price * 100)::bigint
           - coalesce(o.refunded_amount_cents, 0)::bigint
           - round(coalesce(o.shipping_cost, 0) * 100)::bigint
           - coalesce(o.delivery_fee_cents, 0)::bigint)), 0)::bigint
    FROM public.orders o
   WHERE o.seller_id = (SELECT auth.uid())
     AND o.payment_status = 'PAID'
     AND o.delivery_status IS DISTINCT FROM 'CANCELED'
     AND o.dispute_status IS NULL
     AND o.created_at >= now() - interval '365 days';
$fn$;

REVOKE ALL ON FUNCTION public.vendite_online_dell_anno() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vendite_online_dell_anno() FROM anon;
GRANT EXECUTE ON FUNCTION public.vendite_online_dell_anno() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
