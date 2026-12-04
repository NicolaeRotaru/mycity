-- =============================================================================
-- 999zp — CHI HA MANDATO IL NEGOZIO: LA COLONNA «PORTATORE» (04/12/2026)
-- =============================================================================
-- Nicola vuole far entrare i negozi tramite altri: associazioni di commercianti, un
-- fornitore che rifornisce i bar, agenti. Chi li manda scrive ai soci un link
-- /entra?da=<portatore>; il negozio si iscrive da /sell e /api/seller/apply salva qui
-- lo slug del portatore, così lo staff vede «Portato da: …» quando approva.
--
-- Una colonna sola, facoltativa: i profili che ci sono già restano con NULL.
-- Il formato è lo stesso di lib/portatori.ts (FORMATO_PORTATORE): minuscole, cifre e
-- trattini, comincia con una lettera o una cifra, al massimo 40 caratteri.
--
-- Il sito funziona anche prima di questa migrazione: senza la colonna l'iscrizione va a
-- buon fine lo stesso e il portatore non viene salvato (il log lo dice).
-- Niente DELETE, niente colonne tolte. Si può rifare due volte senza danni.

ALTER TABLE IF EXISTS public.profiles ADD COLUMN IF NOT EXISTS portatore text;

DO $$
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_constraint
       WHERE conname = 'profiles_portatore_formato'
         AND conrelid = 'public.profiles'::regclass
     ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_portatore_formato
      CHECK (portatore IS NULL OR portatore ~ '^[a-z0-9][a-z0-9-]{0,39}$');
  END IF;
END $$;

COMMENT ON COLUMN public.profiles.portatore IS
  'Chi ha consigliato questo negozio (slug di lib/portatori.ts). Si scrive solo la prima volta, dal server.';
