-- 999zi — L'attività che non diventa cliente si archivia, non si cancella (29/11/2026).
--
-- Nicola, 29/11 verso le 15:35: «un'attività che non diventa cliente, o che smette, si archivia, non si
-- cancella. Il lavoro fatto si tiene per riusarlo e per imparare. Dopo 6 mesi di archivio si tolgono da soli
-- i dati personali del titolare: il lavoro resta, senza la persona.»
--
-- IL DIFETTO DI PRIMA: «Elimina» (app/api/admin/users/[id]/delete) chiude l'account con deleteUser, e
-- `profiles` si porta via in cascata 40 tabelle, fra cui il lavoro fatto per il negozio: bozze_sito,
-- schede_clienti, analisi_negozi, ordini_sdg, preventivi_con_codice, abbonamenti_servizi. Il 29/11 alle 14:47
-- sei venditori cancellati hanno perso così tutto il loro lavoro.
--
-- COSA C'È QUI:
--   ① la tabella `attivita_archiviate`: una riga per ogni archiviazione, con chi e perché, e quando è stata
--     riaperta. È la storia: riaprire non cancella la riga, la chiude (`riaperta_il`). Una sola aperta per
--     attività alla volta (indice unico parziale);
--   ② `attivita_archiviata(id)`: vero se l'attività ha un'archiviazione aperta;
--   ③ `negozio_in_vetrina` (la regola unica della 709) risponde falso per un'attività archiviata: prodotti,
--     recensioni, ricerca, liste e pagina del negozio smettono di vederla, senza toccare le regole una a una.
--
-- La riga la scrive solo il server (chiave di servizio, rotte admin «archivia» e «riapri»): nessun permesso
-- di scrittura a chi usa il sito. Gli amministratori la leggono (pagina Admin → Archivio).
--
-- `id_attivita` punta a `profiles` con ON DELETE CASCADE: se un giorno la persona chiede la cancellazione per
-- legge («Cancella per legge», la vecchia cancellazione), la storia dell'archivio se ne va con lei.
--
-- `accesso_bloccato_prima` serve a «Riapri rimette tutto com'era»: un'attività iscritta dall'agente nasce con
-- l'accesso chiuso finché il titolare non accetta il preventivo (lib/agenzia/nuova-attivita.ts). Riaprendola,
-- l'accesso torna chiuso, non aperto per sbaglio.
--
-- `contanti_fermati`: archiviare ferma l'abbonamento in contanti (fermaInContanti, come «Cancella»); qui si
-- tengono gli id e lo stato di prima, perché riaprire lo rimetta com'era invece di lasciarlo fermo.
--
-- `persona_tolta_il`: il giro notturno dei 6 mesi (app/api/cron/archivio-sei-mesi) segna qui quando ha tolto
-- i dati del titolare. Una riga segnata non si riapre più dal pannello: la persona non c'è più.
--
-- Si può rieseguire. NON si applica a mano: lo decide Nicola, col pulsante «Migrazioni a mano».
-- REVERSIBILE:
--   CREATE OR REPLACE FUNCTION public.negozio_in_vetrina(...) come nella 709 (senza la riga sull'archivio);
--   DROP FUNCTION public.togli_la_persona_dall_accesso(uuid);
--   DROP FUNCTION public.attivita_archiviata(uuid);
--   DROP TABLE public.attivita_archiviate;

BEGIN;

-- ① La tabella -----------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attivita_archiviate (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_attivita             uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  archiviata_il           timestamptz NOT NULL DEFAULT now(),
  archiviata_da           uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  motivo                  text NOT NULL,
  nota                    text,
  accesso_bloccato_prima  boolean NOT NULL DEFAULT false,
  -- Gli abbonamenti in contanti fermati archiviando, col loro stato di prima: riaprendo tornano come erano.
  contanti_fermati        jsonb NOT NULL DEFAULT '[]'::jsonb,
  riaperta_il             timestamptz,
  riaperta_da             uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  persona_tolta_il        timestamptz,
  CONSTRAINT attivita_archiviate_motivo_valido
    CHECK (motivo IN ('prezzo', 'non_interessato', 'tempi', 'altro')),
  CONSTRAINT attivita_archiviate_nota_corta
    CHECK (nota IS NULL OR char_length(nota) <= 500),
  CONSTRAINT attivita_archiviate_riaperta_dopo
    CHECK (riaperta_il IS NULL OR riaperta_il >= archiviata_il),
  -- Chi ha perso i dati della persona non si riapre: non c'è più nessuno a cui ridare l'accesso.
  CONSTRAINT attivita_archiviate_tolta_non_riaperta
    CHECK (persona_tolta_il IS NULL OR riaperta_il IS NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS attivita_archiviate_una_aperta
  ON public.attivita_archiviate (id_attivita)
  WHERE riaperta_il IS NULL;

-- Ogni chiave esterna ha il suo indice (la regola della prova 14): chi archivia e chi riapre.
CREATE INDEX IF NOT EXISTS attivita_archiviate_archiviata_da ON public.attivita_archiviate (archiviata_da);
CREATE INDEX IF NOT EXISTS attivita_archiviate_riaperta_da ON public.attivita_archiviate (riaperta_da);

-- Il giro dei 6 mesi cerca le aperte, vecchie, non ancora ripulite.
CREATE INDEX IF NOT EXISTS attivita_archiviate_da_ripulire
  ON public.attivita_archiviate (archiviata_il)
  WHERE riaperta_il IS NULL AND persona_tolta_il IS NULL;

COMMENT ON TABLE public.attivita_archiviate IS
  'Le attività archiviate invece che cancellate (Nicola, 29/11/2026): una riga per archiviazione, riaprire la chiude. La scrive solo il server. Migrazione 999zi.';

ALTER TABLE public.attivita_archiviate ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS attivita_archiviate_legge_admin ON public.attivita_archiviate;
CREATE POLICY attivita_archiviate_legge_admin ON public.attivita_archiviate
  FOR SELECT TO authenticated
  USING (public.is_admin());

REVOKE ALL ON public.attivita_archiviate FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.attivita_archiviate TO authenticated;
GRANT ALL ON public.attivita_archiviate TO service_role;

-- ② La domanda, in un posto solo ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.attivita_archiviata(p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.attivita_archiviate a
     WHERE a.id_attivita = p_id AND a.riaperta_il IS NULL
  );
$$;

-- Solo il server la chiama (il sito del cliente, lib/agenzia/sito-finito/leggi.ts). negozio_in_vetrina la usa
-- coi permessi del suo proprietario (SECURITY DEFINER), quindi a chi legge il catalogo non serve: chi non ha
-- l'account non deve poter chiedere, id per id, quali attività sono state archiviate.
REVOKE ALL ON FUNCTION public.attivita_archiviata(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.attivita_archiviata(uuid) TO service_role;

COMMENT ON FUNCTION public.attivita_archiviata(uuid) IS
  'Vero se l''attività ha un''archiviazione aperta (non riaperta). Migrazione 999zi.';

-- ②bis Il telefono e i dati personali dentro l'accesso, per il giro dei 6 mesi --------------------------
-- L'email di accesso la sostituisce il server col servizio di accesso (updateUserById), ma quel servizio
-- non sa togliere un telefono (una stringa vuota la ignora) e non tocca i dati personali salvati alla
-- registrazione (raw_user_meta_data, e le identità dei fornitori di accesso). Li toglie questa funzione,
-- solo con la chiave di servizio, e SOLO per un'attività archiviata da più di 6 mesi e mai riaperta: non è
-- una porta per svuotare l'accesso di chiunque.
CREATE OR REPLACE FUNCTION public.togli_la_persona_dall_accesso(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.attivita_archiviate a
     WHERE a.id_attivita = p_id
       AND a.riaperta_il IS NULL
       AND a.archiviata_il < now() - interval '6 months'
  ) THEN
    RAISE EXCEPTION 'attività non archiviata da più di 6 mesi: non si tocca' USING ERRCODE = 'check_violation';
  END IF;
  -- Collaudo del 29/11: un'archiviata promossa nel frattempo ad amministratore non si svuota.
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_id AND p.role NOT IN ('seller', 'pending_approval')) THEN
    RAISE EXCEPTION 'non è più un''attività (ruolo cambiato): non si tocca' USING ERRCODE = 'check_violation';
  END IF;

  UPDATE auth.users
     SET phone = NULL,
         raw_user_meta_data = '{}'::jsonb
   WHERE id = p_id;

  IF to_regclass('auth.identities') IS NOT NULL THEN
    EXECUTE $q$
      UPDATE auth.identities
         SET identity_data = jsonb_build_object('sub', user_id::text)
       WHERE user_id = $1
    $q$ USING p_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.togli_la_persona_dall_accesso(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.togli_la_persona_dall_accesso(uuid) TO service_role;

COMMENT ON FUNCTION public.togli_la_persona_dall_accesso(uuid) IS
  'Giro dei 6 mesi dell''archivio: toglie telefono e dati personali dall''accesso di un''attività archiviata da più di 6 mesi. Solo service_role. Migrazione 999zi.';

-- ③ La vetrina: la regola della 709, più «non archiviata» ----------------------------------------------
CREATE OR REPLACE FUNCTION public.negozio_in_vetrina(p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = p_id
       AND p.role = 'seller'
       AND p.is_approved = true
       AND NOT public.attivita_archiviata(p.id)
       AND (
         p.visibile_senza_abbonamento
         OR EXISTS (
           SELECT 1 FROM public.abbonamenti_servizi a
            WHERE a.seller_id = p.id AND a.stato IN ('active', 'past_due')
         )
       )
  );
$$;

COMMENT ON FUNCTION public.negozio_in_vetrina(uuid) IS
  'Il negozio si vede sul marketplace: venditore approvato, non archiviato (999zi), E (già online prima del 24/11/2026 O abbonamento ai servizi active/past_due). Modalità demo, migrazione 709.';

-- ④ Il battito iniziale del giro dei 6 mesi: il sorvegliante dei lavori lo vede da subito (come la 250).
INSERT INTO public.cron_heartbeats (name, last_run_at) VALUES
  ('archivio-sei-mesi', now())
ON CONFLICT (name) DO NOTHING;

COMMIT;
