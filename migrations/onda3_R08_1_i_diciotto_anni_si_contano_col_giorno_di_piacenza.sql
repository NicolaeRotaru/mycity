-- =============================================================================
-- onda 3 · R08-010 — I DICIOTTO ANNI SI CONTANO COL GIORNO DI PIACENZA, ANCHE NEL DATABASE.
-- (nome provvisorio: la regia rinumera)
-- =============================================================================
-- Il difetto. La regola «per consegnare o vendere servono 18 anni compiuti, il
-- giorno del compleanno conta» ha due copie: lib/maggiore-eta.ts conta col
-- giorno di Piacenza (giornoPiacenza), il vincolo `profiles_maggiore_eta`
-- (migrazione 156) con CURRENT_DATE, cioè col giorno della SESSIONE del
-- database, che su Supabase è in UTC. Fra mezzanotte e l'una d'inverno (le due
-- d'estate) del diciottesimo compleanno il modulo del fattorino dice sì e il
-- database rifiuta il salvataggio: Marco, nato il 6/11/2008, alle 00:30 del
-- 6/11/2026 legge «Non è stato possibile salvare i dati», senza un perché.
-- (E con una sessione in un fuso più avanti di Roma il vincolo farebbe il
-- contrario: accetterebbe un diciassettenne la sera prima del compleanno.)
--
-- La riparazione. Il vincolo conta il giorno di Europe/Rome, qualunque sia il
-- fuso della sessione: `(now() AT TIME ZONE 'Europe/Rome')::date`. È lo stesso
-- giorno di giornoPiacenza(), quindi modulo, rotte e database dicono la stessa
-- cosa a ogni ora. Il 29 febbraio resta come prima: nato il 29/2/2008, i 18
-- anni scattano il 1/3/2026 (2026-02-28 − 18 anni = 2008-02-28), come conta
-- anniCompiuti in TypeScript.
--
-- Le righe di oggi. Il giorno di Roma non è mai indietro rispetto a quello UTC
-- (Roma è UTC+1 o +2), quindi ogni riga valida per il vincolo di prima lo è anche
-- per questo: la convalida non trova niente da rifiutare. Si aggiunge NOT VALID
-- e si convalida subito dopo, così il blocco esclusivo sulla tabella dura il
-- meno possibile.
--
-- Idempotente: si toglie e si rimette sempre lo stesso vincolo.
-- Prova: tests/sql/rls/onda3-r08-i-diciotto-anni-col-giorno-di-piacenza.test.sql
-- =============================================================================

BEGIN;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_maggiore_eta;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_maggiore_eta
  CHECK (
    legal_birth_date IS NULL
    OR legal_birth_date <= (((now() AT TIME ZONE 'Europe/Rome')::date) - INTERVAL '18 years')
  ) NOT VALID;

ALTER TABLE public.profiles
  VALIDATE CONSTRAINT profiles_maggiore_eta;

COMMENT ON CONSTRAINT profiles_maggiore_eta ON public.profiles IS
  'Condizioni d''uso punto 3: per consegnare o vendere servono 18 anni compiuti. Il giorno del compleanno conta, col giorno di Piacenza (Europe/Rome), non col fuso della sessione. La copia in TypeScript di questa regola è lib/maggiore-eta.ts; se cambia la soglia, cambiano tutte e due.';

COMMIT;
