-- =============================================================================
-- onda 3 · R15-010 — IL CAMBIO DI RUOLO DI UN UTENTE RESTA NEL REGISTRO DELLE AZIONI.
-- (nome provvisorio: la regia rinumera)
-- =============================================================================
-- Il difetto. Dal pannello Utenti un amministratore cambia il ruolo di una
-- persona (anche la promozione ad amministratore) con un UPDATE diretto di
-- `profiles` dal browser: nessuna riga in `audit_logs`, e la pagina «Audit log»
-- non ne sa niente. La traccia restava solo fra gli eventi generici di
-- `activity_events`. Chi indaga su una promozione non la trova dove si guardano
-- le azioni sensibili.
--
-- La riparazione. La riga la scrive il database, nella STESSA scrittura del
-- cambio: un trigger AFTER UPDATE OF role su `profiles`, solo quando il ruolo
-- cambia davvero. Chi l'ha fatto (auth.uid()), ruolo di prima e ruolo di dopo.
-- Se la riga del registro non si scrive, non si scrive nemmeno il ruolo: niente
-- promozioni senza traccia. Vale per ogni strada, non solo per la pagina: anche
-- un cambio fatto dalla console del browser con la sessione di un amministratore.
--
-- Cosa NON scrive. Le scritture senza una persona dietro (auth.uid() vuoto: il
-- client di servizio delle rotte del server, la console SQL). Le rotte che
-- cambiano il ruolo col client di servizio sono la candidatura del negozio (la
-- persona stessa), l'attività creata dallo staff e la cancellazione dell'account
-- (il ruolo torna «buyer» un attimo prima che il profilo sparisca): scrivono già
-- il loro registro, o non sono un'azione amministrativa. Il ruolo è un campo
-- riservato (enforce_profile_update_rules): con un account lo cambia solo un
-- amministratore.
--
-- Il ruolo di partenza. La pagina scrive solo se il ruolo è ancora quello che
-- l'amministratore aveva davanti (`.eq('role', …)` nella stessa UPDATE): con due
-- amministratori sullo stesso utente il secondo non riscrive sopra il primo.
--
-- L'etichetta «Ruolo cambiato» per 'user.role_change' va nel catalogo
-- (lib/audit-azioni.ts): finché non c'è, la pagina mostra il codice com'è.
--
-- Idempotente: CREATE OR REPLACE e DROP TRIGGER IF EXISTS.
-- Prova: tests/sql/rls/onda3-r15-il-cambio-di-ruolo-nel-registro.test.sql
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.registra_cambio_di_ruolo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  chi uuid := auth.uid();
BEGIN
  IF chi IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.audit_logs (actor_id, action, target_table, target_id, metadata)
  VALUES (
    -- actor_id punta a profiles: un account senza profilo non blocca il cambio, resta senza nome.
    (SELECT p.id FROM public.profiles p WHERE p.id = chi),
    'user.role_change',
    'profiles',
    NEW.id::text,
    jsonb_build_object('ruolo_prima', OLD.role, 'ruolo_dopo', NEW.role)
  );
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.registra_cambio_di_ruolo() IS
  'onda3 R15-010: ogni cambio di ruolo fatto con un account (un amministratore) scrive una riga in audit_logs, nella stessa transazione.';

REVOKE ALL ON FUNCTION public.registra_cambio_di_ruolo() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profiles_cambio_di_ruolo_nel_registro ON public.profiles;
CREATE TRIGGER profiles_cambio_di_ruolo_nel_registro
  AFTER UPDATE OF role ON public.profiles
  FOR EACH ROW
  WHEN (OLD.role IS DISTINCT FROM NEW.role)
  EXECUTE FUNCTION public.registra_cambio_di_ruolo();

COMMIT;
