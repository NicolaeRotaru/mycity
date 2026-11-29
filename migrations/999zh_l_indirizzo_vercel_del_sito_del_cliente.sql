-- ═══════════════════════════════════════════════════════════════════════════
-- 999zh — L'INDIRIZZO nome.vercel.app DEL SITO DEL CLIENTE (29/11/2026)
-- ═══════════════════════════════════════════════════════════════════════════
--
-- PERCHÉ
-- Nicola, 29/11: «deve essere indirizzo nome.vercel.app per ogni cliente». Il sito del cliente è servito dal
-- marketplace (dal 28/11, mycity#379) all'indirizzo provvisorio /sito/<nome>-<8 cifre>. Adesso, quando il sito è
-- pronto, il marketplace aggiunge al suo progetto Vercel un indirizzo tutto del cliente (raquel-cafe.vercel.app) e
-- lo scrive qui: il portiere (middleware.ts) e la rotta app/sito-del-dominio lo leggono per sapere quale sito
-- mostrare a chi apre quell'indirizzo. Codice: lib/agenzia/sito-finito/dominio.ts e indirizzo-vercel.ts.
--
-- COSA FA
-- Una colonna `sito_dominio` su ordini_sdg: vuota finché il sito non ha il suo indirizzo. Un indirizzo vale per un
-- ordine solo (indice unico). La forma è un nome solo davanti a «.vercel.app», in minuscolo.
--
-- PRIMA E DOPO
-- Prima di questa migrazione il codice regge: il lavoro a orario risponde «manca la migrazione 999zh» e il sito
-- resta all'indirizzo provvisorio. Nessun dato esistente cambia.
--
-- RISCHIO / REVERSIBILITÀ
-- Basso: una colonna nuova vuota e un indice. Si riesegue senza danni (IF NOT EXISTS). Per tornare indietro:
--   ALTER TABLE public.ordini_sdg DROP CONSTRAINT IF EXISTS ordini_sdg_sito_dominio_forma;
--   DROP INDEX IF EXISTS public.ordini_sdg_sito_dominio_unico;
--   ALTER TABLE public.ordini_sdg DROP COLUMN IF EXISTS sito_dominio;
-- (Gli indirizzi già aggiunti al progetto su Vercel restano lì: si tolgono da Vercel, Settings → Domains.)
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.ordini_sdg ADD COLUMN IF NOT EXISTS sito_dominio text;

COMMENT ON COLUMN public.ordini_sdg.sito_dominio IS
  'L''indirizzo tutto suo del sito del cliente (es. raquel-cafe.vercel.app), aggiunto al progetto Vercel del marketplace. Vuoto finché non c''è. Migrazione 999zh.';

CREATE UNIQUE INDEX IF NOT EXISTS ordini_sdg_sito_dominio_unico
  ON public.ordini_sdg (sito_dominio) WHERE sito_dominio IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ordini_sdg_sito_dominio_forma') THEN
    ALTER TABLE public.ordini_sdg ADD CONSTRAINT ordini_sdg_sito_dominio_forma
      CHECK (sito_dominio IS NULL OR sito_dominio ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$');
  END IF;
END $$;

-- Il lavoro a orario nuovo (app/api/cron/siti-dei-clienti) ha la sua riga di battito, come gli altri (migrazione
-- 250): senza, il semaforo lo direbbe «mai visto» dal primo minuto.
INSERT INTO public.cron_heartbeats (name, last_run_at) VALUES
  ('siti-dei-clienti', now())
ON CONFLICT (name) DO NOTHING;
