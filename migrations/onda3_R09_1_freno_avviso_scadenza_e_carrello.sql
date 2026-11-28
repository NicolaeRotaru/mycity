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

-- ─────────────────────────────────────────────────────────────────────────────────────────────
-- ② R09-009 — LA RISPOSTA DEL NEGOZIO SVUOTATA E RISCRITTA NON RIAVVISA IL CLIENTE.
--
-- risposta_avvisa_chi_ha_chiesto (822, poi 900 e 993) riconosce la PRIMA risposta solo da
-- OLD.answer vuota: un negozio che dall'API svuota la risposta e la riscrive (la 995 lo permette:
-- togliere la risposta e' legittimo) metteva una voce nuova nella campanella di chi aveva chiesto
-- a ogni giro, e una push a ognuna.
-- Qui la funzione e' quella della 993 riga per riga (gli stessi due controlli: chi risponde a una
-- domanda sua non si avvisa, guardando auth.uid(); il negozio del prodotto che ha fatto la domanda
-- non si avvisa, chiunque risponda), con UNA differenza: la voce ha un id fisso per domanda,
-- md5('mycity:risposta-alla-domanda:' || id della domanda), e ON CONFLICT (id) DO NOTHING. Una
-- domanda avvisa chi l'ha fatta una volta sola, comunque si riscriva la risposta; due domande dello
-- stesso cliente avvisano una volta ciascuna. (La 930 di R14 aveva questa cura ripartendo dalla
-- 822: unita alla 900 perdeva il controllo sul negozio. Qui le correzioni sono tutte insieme.)
-- Le domande risposte prima di questa migrazione, svuotate e riscritte, avvisano al piu' una volta
-- ancora: la voce di allora aveva un id a caso.
-- ORDINE: dopo la 993 e la 995 (questa ridefinisce solo l'avviso; il guardiano resta quello della
-- 995). REVERSIBILE: rieseguire migrations/993_risposta_avvisa_chi_ha_chiesto.sql e poi la 995.
-- Prova: tests/sql/rls/onda3-r09-risposta-riscritta-non-riavvisa.test.sql.
-- ─────────────────────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.risposta_avvisa_chi_ha_chiesto()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prodotto text;
  v_negozio uuid;
BEGIN
  IF NEW.is_public IS NOT TRUE
     OR coalesce(btrim(NEW.answer), '') = ''
     OR coalesce(btrim(OLD.answer), '') <> ''
     OR NEW.author_id IS NOT DISTINCT FROM (SELECT auth.uid()) THEN
    RETURN NULL;
  END IF;
  BEGIN
    SELECT p.name, p.seller_id INTO v_prodotto, v_negozio FROM public.products p WHERE p.id = NEW.product_id;
    -- Chi ha chiesto e' il negozio del prodotto: risponde a se stesso, anche senza answered_by.
    IF NEW.author_id IS NOT DISTINCT FROM v_negozio THEN
      RETURN NULL;
    END IF;
    -- Una voce sola per domanda: l'id e' fisso, una risposta svuotata e riscritta non ne aggiunge.
    INSERT INTO public.notifications (id, user_id, category, title, body, link)
    VALUES (
      md5('mycity:risposta-alla-domanda:' || NEW.id::text)::uuid,
      NEW.author_id,
      'system',
      'Il negozio ha risposto alla tua domanda',
      'Su «' || left(coalesce(nullif(btrim(v_prodotto), ''), 'un prodotto'), 80)
        || '»: la risposta la trovi sotto il prodotto.',
      '/product/' || NEW.product_id::text
    )
    ON CONFLICT (id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    NULL; -- best-effort: la risposta resta scritta anche se la campanella non parte
  END;
  RETURN NULL;
END;
$$;

-- La fa scattare il trigger (trg_risposta_avvisa_chi_ha_chiesto, 993): nessuno la chiama a mano.
REVOKE EXECUTE ON FUNCTION public.risposta_avvisa_chi_ha_chiesto() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ─────────────────────────────────────────────────────────────────────────────────────────────
-- ③ R09-010 — LA SCADENZA DEL DOCUMENTO D'IDENTITA' HA LA SUA COLONNA.
--
-- Patente, polizza e attestato HACCP hanno la loro data di scadenza (rider_*_expires_on); il
-- documento d'identita' (kyc_id_doc_front_url / kyc_id_doc_back_url) no: nella scheda dello staff
-- fronte e retro escono senza scadenza, e nessuna regola puo' guardarla.
-- Qui solo il posto per la data, vuoto per tutti: nessun dato esistente cambia e nessuna regola
-- nuova parte. Fuori dall'elenco dei campi che ognuno cambia di se' (enforce_profile_update_rules,
-- 861): la scrive solo il server (rotta di caricamento o staff), come i dati del titolare.
-- Restano fuori da qui, e sono di altri file: chiederla nel caricamento del documento, mostrarla
-- nella scheda dello staff (app/api/kyc/documenti-rider), e la regola di Nicola su cosa succede a
-- documento scaduto.
-- Prova: tests/sql/rls/onda3-r09-scadenza-documento-identita.test.sql.
-- ─────────────────────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS kyc_id_doc_expires_on date;

COMMENT ON COLUMN public.profiles.kyc_id_doc_expires_on IS
  'Data di scadenza del documento d''identita'' caricato (fronte e retro), come rider_license_expires_on per la patente. La scrive solo il server.';

NOTIFY pgrst, 'reload schema';

-- ─────────────────────────────────────────────────────────────────────────────────────────────
-- ④ R09-007 — LA BACHECA DEL FATTORINO SA QUALI ORDINI SONO DELLO STESSO CARRELLO.
--
-- Dalla 999r prendi_ordine prende insieme gli ordini PRONTI dello stesso carrello, ma la bacheca
-- (ordini_disponibili_rider) non portava nessuna chiave del carrello: mostrava gli ordini del forno e
-- del fruttivendolo di Maria come due consegne qualunque, ognuna col suo «Accetta» e il suo compenso
-- (3 euro e 1 euro). Qui la vista e' quella della 161, colonna per colonna, con UNA colonna in fondo:
--   carrello = md5('mycity:carrello:' || cliente || ':' || chiave del carrello), oppure NULL.
-- La chiave e' la stessa che usa prendi_ordine (999r): con la carta stripe_transfer_group o la
-- sessione di pagamento; in contanti cod_cart_key (999p) o, per gli ordini nati prima, la chiave
-- del tentativo di cassa che li elenca (cod_checkout_attempts). Sempre insieme al cliente: due
-- clienti non finiscono mai nello stesso giro. Al fattorino arriva solo l'impronta: ne' l'id del
-- pagamento ne' chi e' il cliente.
-- La pagina (app/rider/page.tsx) raggruppa per questa colonna; prima che la migrazione sia
-- applicata la rilegge senza e mostra un ordine per scheda, come prima.
-- Gli ordini del carrello ancora in preparazione restano liberi (regola di Nicola da decidere,
-- 999r): la scheda del giro dice solo che ci sono.
-- Prova: tests/sql/rls/onda3-r09-carrello-nella-bacheca.test.sql.
-- ─────────────────────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE VIEW public.ordini_disponibili_rider
  WITH (security_invoker = off, security_barrier = true) AS
SELECT o.id,
    o.seller_id,
    s.store_name,
    s.store_address,
    s.store_lat,
    s.store_lng,
    o.delivery_city,
    o.delivery_zip,
    o.delivery_status,
    o.payment_method,
    o.total_price,
    o.shipping_cost,
    o.rider_fee_cents,
    o.delivery_slot,
    o.created_at,
    ( SELECT count(*) AS count
           FROM order_items oi
          WHERE (oi.order_id = o.id)) AS articoli,
    ( SELECT md5('mycity:carrello:' || o.user_id::text || ':' || k.chiave)
        FROM (SELECT coalesce(
                       o.stripe_transfer_group,
                       o.stripe_session_id,
                       o.cod_cart_key,
                       ( SELECT a.chiave
                           FROM cod_checkout_attempts a
                          WHERE a.user_id = o.user_id
                            AND a.order_ids @> jsonb_build_array(jsonb_build_object('id', o.id::text))
                          ORDER BY a.created_at DESC
                          LIMIT 1)
                     ) AS chiave) k
       WHERE k.chiave IS NOT NULL AND o.user_id IS NOT NULL) AS carrello
   FROM (orders o
     LEFT JOIN profiles s ON ((s.id = o.seller_id)))
  WHERE ((o.rider_id IS NULL) AND (o.delivery_status = ANY (ARRAY['ACCEPTED'::text, 'READY'::text])) AND (COALESCE(o.pickup_in_store, false) = false) AND is_rider_approvato());

NOTIFY pgrst, 'reload schema';
