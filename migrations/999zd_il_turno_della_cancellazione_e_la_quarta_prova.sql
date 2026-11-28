-- onda3 R17 — Il turno della cancellazione dell'account, e la quarta colonna delle prove di consegna.
-- (Nome provvisorio: la regia lo rinumera.)
--
-- ① IL TURNO DELLA CANCELLAZIONE (R17-002)
-- Il giro notturno leggeva una volta la lista degli account da cancellare e li lavorava uno alla volta;
-- l'annullo della persona azzerava `deletion_requested_at` senza nessun coordinamento. Chi annullava nei
-- secondi in cui il giro lavorava il suo account leggeva «Richiesta annullata.» e veniva cancellato lo
-- stesso: profilo anonimizzato, file tolti, accesso eliminato. Irreversibile.
-- Adesso il giro prende il turno dell'account prima dei passi irreversibili (lib/account/turno-della-
-- cancellazione.ts): `deletion_processing_at` = adesso, in una scrittura sola e condizionata. Finché il
-- turno è vivo (meno di 15 minuti: un giro dura al massimo 300 secondi) la richiesta non si può azzerare:
-- il guardiano qui sotto lo respinge con 55006, la rotta di annullo risponde 409 e lo dice. Se la
-- cancellazione non va a termine il giro lascia il turno. La colonna la scrive solo il server: dal browser
-- non passa (non è fra i campi consentiti di enforce_profile_update_rules).
--
-- ② LA QUARTA COLONNA DELLE PROVE DI CONSEGNA (R17-004)
-- La scadenza dei 90 giorni (`foto_consegna_da_cancellare`, migrazione 135) leggeva tre colonne di
-- orders su quattro: `delivery_signature_url` (024) oggi non la scrive nessuno, ma un file scritto lì
-- resterebbe in cod-proof oltre i 90 giorni. Il passo degli orfani (lib/privacy/potature-ritenzione.ts)
-- e la cancellazione dell'account (lib/account/cancellazione.ts) la guardano: adesso anche questa.
--
-- Si può rieseguire. NON si applica da sola: la applica Nicola, come ogni migrazione.
-- Senza questa migrazione il sito non si rompe: il giro torna alla rilettura di prima e la scadenza
-- legge tre colonne come prima.
-- REVERSIBILE:
--   DROP TRIGGER IF EXISTS la_cancellazione_in_corso_non_si_annulla ON public.profiles;
--   DROP FUNCTION IF EXISTS public.la_cancellazione_in_corso_non_si_annulla();
--   ALTER TABLE public.profiles DROP COLUMN IF EXISTS deletion_processing_at;
--   e per ② il corpo della 135 (tre colonne).
-- LA PROVA: tests/sql/rls/onda3-r17-il-turno-della-cancellazione.test.sql

BEGIN;

-- =========================================================
-- ① Il turno della cancellazione
-- =========================================================
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS deletion_processing_at timestamptz;

COMMENT ON COLUMN public.profiles.deletion_processing_at IS
  'Quando il giro notturno ha preso il turno della cancellazione di questo account (onda3 R17). Vivo per 15 minuti: intanto la richiesta non si annulla.';

CREATE OR REPLACE FUNCTION public.la_cancellazione_in_corso_non_si_annulla()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.deletion_requested_at IS NOT NULL
     AND NEW.deletion_requested_at IS NULL
     AND OLD.deletion_processing_at IS NOT NULL
     AND OLD.deletion_processing_at > now() - interval '15 minutes'
  THEN
    RAISE EXCEPTION 'profiles: cancellazione in corso, la richiesta non si annulla adesso'
      USING ERRCODE = '55006';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.la_cancellazione_in_corso_non_si_annulla() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS la_cancellazione_in_corso_non_si_annulla ON public.profiles;
CREATE TRIGGER la_cancellazione_in_corso_non_si_annulla
  BEFORE UPDATE OF deletion_requested_at ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.la_cancellazione_in_corso_non_si_annulla();

-- =========================================================
-- ② La scadenza dei 90 giorni guarda tutte e quattro le colonne
-- =========================================================
CREATE OR REPLACE FUNCTION public.foto_consegna_da_cancellare(p_giorni int DEFAULT 90)
RETURNS TABLE (order_id uuid, percorsi text[])
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT o.id AS ordine,
           array_remove(ARRAY[
             o.cash_photo_url, o.delivery_photo_url, o.cash_signature_url, o.delivery_signature_url
           ], NULL) AS file
      FROM public.orders o
     WHERE coalesce(o.delivered_at, o.cash_confirmed_at) IS NOT NULL
       AND coalesce(o.delivered_at, o.cash_confirmed_at)
             < now() - make_interval(days => greatest(p_giorni, 1))
       AND coalesce(o.cash_photo_url, o.delivery_photo_url, o.cash_signature_url, o.delivery_signature_url) IS NOT NULL
  LOOP
    UPDATE public.orders
       SET cash_photo_url         = NULL,
           delivery_photo_url     = NULL,
           cash_signature_url     = NULL,
           delivery_signature_url = NULL
     WHERE id = r.ordine;
    order_id := r.ordine;
    percorsi := r.file;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.foto_consegna_da_cancellare(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.foto_consegna_da_cancellare(int) TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
