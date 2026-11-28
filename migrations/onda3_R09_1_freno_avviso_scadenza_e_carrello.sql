-- onda3_R09_1_freno_avviso_scadenza_e_carrello.sql
--
-- 28/11/2026 (onda 3, sessione R09) — UNA MIGRAZIONE SOLA PER LE VOCI MINORI DI R09 CHE TOCCANO
-- IL DATABASE. Nome provvisorio: la regia la rinumera. Ogni parte porta il numero della sua voce,
-- si puo' rieseguire (IF NOT EXISTS, CREATE OR REPLACE) e non cambia nessun dato esistente.
-- NON si applica a mano: la applica Nicola, come ogni migrazione.

-- ─────────────────────────────────────────────────────────────────────────────────────────────
-- ① R09-003 — IL FRENO DI SEI ORE SUI PRODOTTI IMPORTATI IN ERRORE STA NEL DATABASE.
--
-- Un prodotto importato in errore si ritenta al massimo una volta ogni sei ore (la chiamata AI
-- costa). Il freno viveva solo nel contatore di rate-limit (lib/rate-limit.ts): senza Upstash
-- ogni copia accesa del sito contava per conto suo, e ognuna ripagava la chiamata.
-- Questa colonna e' il freno uguale per tutte le copie:
--   · la scrivono i due punti che segnano 'error' (giro a orario e «aggiorna ora»): ora dell'errore;
--   · ritentoDopoErroreConsentito (lib/products/externalSync.ts) prende il permesso con UNA
--     scrittura condizionata: UPDATE ... SET external_sync_error_at = now()
--     WHERE id = ... AND (external_sync_error_at IS NULL OR external_sync_error_at < now() - 6 ore).
--     Due copie insieme: una sola trova la riga, l'altra zero righe (niente lettura-poi-scrittura);
--   · se il tentativo si ferma per un motivo non del prodotto (budget AI, modello mancante) il
--     permesso torna: la colonna si svuota, solo se porta ancora l'ora scritta da quel tentativo.
-- Prima di questa migrazione il codice ripiega sul contatore di prima: mai un freno in meno.
-- Come le altre colonne della sincronizzazione (990, 996) la scrive solo il server: il negozio
-- non la cambia dal browser (svuotandola a ripetizione farebbe ripagare la chiamata AI).
-- Prova: tests/sql/rls/onda3-r09-freno-nel-database.test.sql.
-- ─────────────────────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS external_sync_error_at timestamptz;

COMMENT ON COLUMN public.products.external_sync_error_at IS
  'Freno di sei ore sui prodotti importati in errore, uguale per tutte le copie del sito: ora dell''ultimo errore dei dati esterni o dell''ultimo ritentativo concesso. La scrive solo il server.';

-- La funzione della 996, riga per riga, con la colonna nuova: all'INSERT di chi non e' server ne'
-- amministratore parte vuota; all'UPDATE non si cambia.
CREATE OR REPLACE FUNCTION public.products_campi_sincronizzazione_dal_server()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.external_sync_status := 'idle';
    NEW.external_sync_error_at := NULL;
    IF NEW.external_synced_at IS NOT NULL THEN
      NEW.external_synced_at := least(NEW.external_synced_at, now());
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.external_source_url    IS DISTINCT FROM OLD.external_source_url
  OR NEW.external_marketplace   IS DISTINCT FROM OLD.external_marketplace
  OR NEW.external_data          IS DISTINCT FROM OLD.external_data
  OR NEW.external_synced_at     IS DISTINCT FROM OLD.external_synced_at
  OR NEW.external_sync_status   IS DISTINCT FROM OLD.external_sync_status
  OR NEW.external_sync_error_at IS DISTINCT FROM OLD.external_sync_error_at THEN
    RAISE EXCEPTION 'products: campo di sincronizzazione riservato al server' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.products_campi_sincronizzazione_dal_server() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
