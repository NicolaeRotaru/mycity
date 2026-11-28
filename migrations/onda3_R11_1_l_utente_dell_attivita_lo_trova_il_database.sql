-- onda3_R11_1 — L'utente di un'attività iscritta dal sito lo trova il database (28/11/2026, onda 3 · R11-006).
-- Nome provvisorio: il numero lo dà la regia.
--
-- IL DIFETTO. Prima di creare un negozio (modulo 12 di n8n, pulsante «Aggiungi attività» dell'agente),
-- lib/agenzia/nuova-attivita.ts cerca se l'utente di quell'attività c'è già: dall'email finta
-- (`<nome>-<10 cifre esadecimali>.preventivo@mycity-system.local`) o dal segno `app_metadata.email_di_sistema`
-- (999f). Lo cercava leggendo TUTTI gli utenti di Supabase Auth, a pagine da 1000, al massimo 10 pagine:
-- oltre i 10.000 utenti la ricerca non arriva in fondo, e per non creare un doppione alla cieca ogni nuova
-- iscrizione rispondeva «Riprova fra poco». Il pulsante la faceva due volte (fino a 20 letture in 60 secondi).
--
-- COSA FA. Una funzione sola, che risponde a una domanda sola: «quali utenti hanno questa email finta, o
-- portano questo segno?». La fa il database, in una lettura, qualunque sia il numero degli utenti.
--   public.utente_dell_attivita_di_sistema(p_email text)
--     → id, email, banned_until (NULL se la colonna non c'è), segno (app_metadata.email_di_sistema)
--   · accetta SOLO un'email della forma di sistema: con un'email vera risponde zero righe. Non è una ricerca
--     di persone, e non può diventarlo;
--   · al massimo 5 righe, prima chi porta il segno, poi dal più vecchio;
--   · SECURITY DEFINER con search_path vuoto (ogni nome è scritto per intero), come la 940;
--   · la chiama SOLO il server (service_role): tolta a PUBLIC, anon e authenticated. Nessun browser.
-- Nessuna tabella, nessun dato cambiato, nessun permesso su tabelle.
--
-- SENZA QUESTA MIGRAZIONE il codice riceve «funzione non trovata» (PGRST202) e cerca come prima, a pagine:
-- si può unire il codice prima e applicare questa dopo.
-- SI PUÒ RIESEGUIRE: CREATE OR REPLACE e permessi riscritti.
-- COME SI TORNA INDIETRO: DROP FUNCTION IF EXISTS public.utente_dell_attivita_di_sistema(text);
--   (il codice torna da solo alla ricerca a pagine).
-- LA PROVA: tests/sql/rls/onda3-r11-utente-dell-attivita.test.sql.
-- NON si applica a mano: lo decide Nicola. Attenzione: il rilascio dopo l'unione applica da solo le
-- migrazioni che mancano (scripts/applica-migrazioni-mancanti.sh), quindi unire questa vuol dire applicarla.

BEGIN;

CREATE OR REPLACE FUNCTION public.utente_dell_attivita_di_sistema(p_email text)
RETURNS TABLE (id uuid, email text, banned_until timestamptz, segno text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id,
         u.email::text,
         -- Letta dalla riga intera: un database senza la colonna (le prove) risponde NULL invece di non nascere.
         (to_jsonb(u) ->> 'banned_until')::timestamptz,
         u.raw_app_meta_data ->> 'email_di_sistema'
    FROM auth.users AS u
   WHERE lower(btrim(coalesce(p_email, ''))) ~ '^[a-z0-9-]+-[0-9a-f]{10}\.preventivo@mycity-system\.local$'
     AND (lower(u.email::text) = lower(btrim(p_email))
          OR u.raw_app_meta_data ->> 'email_di_sistema' = lower(btrim(p_email)))
   ORDER BY (u.raw_app_meta_data ->> 'email_di_sistema' = lower(btrim(p_email))) IS TRUE DESC, u.created_at
   LIMIT 5
$$;

REVOKE ALL ON FUNCTION public.utente_dell_attivita_di_sistema(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.utente_dell_attivita_di_sistema(text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.utente_dell_attivita_di_sistema(text) TO service_role;

COMMENT ON FUNCTION public.utente_dell_attivita_di_sistema(text) IS
  'Gli utenti con questa email finta di un''attività iscritta dal sito, o col suo segno app_metadata.email_di_sistema (lib/agenzia/nuova-attivita.ts). Solo email della forma di sistema; solo il server (onda 3 · R11-006).';

NOTIFY pgrst, 'reload schema';

COMMIT;
