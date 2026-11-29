-- =============================================================================
-- onda3 R04-003 — CHI HA FATTO ANCHE UN SOLO ORDINE RIESCE A CANCELLARE L'ACCOUNT
-- =============================================================================
-- (Nome provvisorio: la regia lo rinumera.)
--
-- ── Il difetto, in parole semplici ───────────────────────────────────────────
-- L'account lo cancella il servizio di accesso di Supabase (deleteUser in
-- lib/account/cancellazione.ts). Sparita la riga in auth.users sparisce il
-- profilo, e il database stacca da solo tutto quello che puntava alla persona:
-- negli ordini `user_id`, `seller_id`, `rider_id` e `cash_collected_by`
-- diventano NULL (ON DELETE SET NULL, migrazioni 001, 011, 018). Quello stacco
-- e' un UPDATE su `orders`, e lo ferma il guardiano `enforce_order_update_rules`
-- (179): si fida solo del ruolo o del token service_role e della spia
-- `mycity.allow_order_write`. La cascata non porta nessuno dei tre, quindi
-- «orders: modifica di un campo protetto non consentita» e TUTTA la
-- cancellazione torna indietro. Per chiunque abbia un ordine: cliente, negozio
-- o fattorino. Ogni notte il giro riprova e rifallisce; il termine del GDPR
-- (art. 17, art. 12.3) passa.
--
-- La stessa costruzione c'e' sui profili: chi ha invitato un amico
-- (`profiles.referred_by`) o lo staff che ha approvato un negozio
-- (`profiles.approved_by`) non si cancellava, perche' lo stacco dell'altro
-- profilo lo ferma `enforce_profile_update_rules` (861): «profiles: campo
-- riservato non modificabile».
--
-- ── La cura ──────────────────────────────────────────────────────────────────
-- Prima del controllo delle colonne, ciascun guardiano lascia passare UNA sola
-- forma di scrittura: lo stacco della cascata. Si riconosce da tre cose, tutte
-- insieme:
--   · cambiano solo le colonne-legame (ordini: user_id, seller_id, rider_id,
--     cash_collected_by; profili: referred_by, approved_by);
--   · ognuna che cambia diventa NULL (mai un'altra persona);
--   · la persona a cui puntava NON ESISTE PIU'. Con una chiave esterna
--     immediata questo e' vero solo dentro la cascata stessa: prima la riga
--     c'e', dopo la colonna vale gia' NULL. Nessuno puo' «staccare» chi esiste
--     ancora.
-- Sugli ordini, in piu', chi scrive non e' il browser (`anon`/`authenticated`):
-- il guardiano e' SECURITY INVOKER e dal browser la RLS su `profiles`
-- nasconderebbe righe che esistono. La cascata gira come proprietario della
-- tabella (postgres), che la RLS non la subisce. Il guardiano dei profili e'
-- SECURITY DEFINER: legge come il proprietario comunque.
--
-- Tutto il resto dei due corpi e' IDENTICO alla versione in vigore (179 per gli
-- ordini, 861 per i profili): cambia solo il blocco «lo stacco».
--
-- ── Rischio ──────────────────────────────────────────────────────────────────
-- Nessun dato toccato: riscrive due funzioni. Un ordine o un profilo possono
-- perdere un legame solo verso una persona gia' cancellata, che e' quello che la
-- chiave esterna chiede da sempre.
--
-- ── Per tornare indietro ─────────────────────────────────────────────────────
-- Rieseguire il CREATE OR REPLACE di migrations/179 (riga 51) e di
-- migrations/861 (riga 29).
--
-- LA PROVA: tests/sql/rls/onda3-r04-chi-ha-un-ordine-si-cancella.test.sql
-- (cancella come supabase_auth_admin e senza token, come in produzione).
-- =============================================================================

BEGIN;

-- =========================================================
-- ① IL GUARDIANO DEGLI ORDINI (corpo della 179 + lo stacco)
-- =========================================================
CREATE OR REPLACE FUNCTION public.enforce_order_update_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := (SELECT auth.uid());
  -- Chi esegue la scrittura. I ruoli del browser non si fidano delle spie di sessione.
  dal_browser boolean := current_user IN ('anon', 'authenticated');
  is_priv boolean := public.is_admin()
    OR (NOT dal_browser AND (
          current_user = 'service_role'
       OR coalesce((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
       OR coalesce(current_setting('mycity.allow_order_write', true), '') = '1'));
  consentiti text[] := ARRAY[
    'delivery_status',
    'rider_id',
    'accepted_at',
    'ready_at',
    'rider_lat',
    'rider_lng',
    'rider_position_updated_at',
    'updated_at'
  ];
  -- onda3 R04-003 — Le colonne che la cancellazione di un account stacca da sola.
  legami constant text[] := ARRAY['user_id', 'seller_id', 'rider_id', 'cash_collected_by'];
  e_rider_approvato boolean;
BEGIN
  IF is_priv THEN
    RETURN NEW;
  END IF;

  -- onda3 R04-003 — LO STACCO DELLA CANCELLAZIONE. Cancellato un account, il
  -- database mette a NULL le colonne che puntavano alla persona (ON DELETE SET
  -- NULL). Passa solo se: non scrive il browser, cambiano solo quei legami,
  -- ognuno diventa NULL, e la persona a cui puntava non esiste piu'.
  IF NOT dal_browser
     AND (to_jsonb(NEW) - legami) = (to_jsonb(OLD) - legami)
     AND (NEW.user_id IS NOT DISTINCT FROM OLD.user_id
          OR (NEW.user_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.user_id)))
     AND (NEW.seller_id IS NOT DISTINCT FROM OLD.seller_id
          OR (NEW.seller_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.seller_id)))
     AND (NEW.rider_id IS NOT DISTINCT FROM OLD.rider_id
          OR (NEW.rider_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.rider_id)))
     AND (NEW.cash_collected_by IS NOT DISTINCT FROM OLD.cash_collected_by
          OR (NEW.cash_collected_by IS NULL
              AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.cash_collected_by)))
  THEN
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - consentiti) IS DISTINCT FROM (to_jsonb(OLD) - consentiti) THEN
    RAISE EXCEPTION 'orders: modifica di un campo protetto non consentita'
      USING ERRCODE = '42501';
  END IF;

  e_rider_approvato := public.is_rider_approvato();

  -- 22/8/2026 — LA POSIZIONE LA SCRIVE CHI CONSEGNA, NON CHI VENDE.
  IF NEW.rider_lat IS DISTINCT FROM OLD.rider_lat
     OR NEW.rider_lng IS DISTINCT FROM OLD.rider_lng
     OR NEW.rider_position_updated_at IS DISTINCT FROM OLD.rider_position_updated_at THEN
    IF OLD.rider_id IS NULL OR OLD.rider_id <> uid THEN
      RAISE EXCEPTION 'orders: la posizione la scrive solo il fattorino assegnato'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- 22/8/2026 — GLI ORARI DEL NEGOZIO LI SCRIVE IL NEGOZIO.
  IF NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
     OR NEW.ready_at IS DISTINCT FROM OLD.ready_at THEN
    IF OLD.seller_id IS NULL OR OLD.seller_id <> uid THEN
      RAISE EXCEPTION 'orders: accettazione e pronto li scrive solo il negozio dell''ordine'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.rider_id IS DISTINCT FROM OLD.rider_id THEN
    IF NOT (OLD.rider_id IS NULL AND NEW.rider_id = uid
            AND OLD.delivery_status = 'READY' AND NEW.delivery_status = 'ASSIGNED'
            AND e_rider_approvato) THEN
      RAISE EXCEPTION 'orders: riassegnazione rider non consentita'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.delivery_status IS DISTINCT FROM OLD.delivery_status THEN
    IF OLD.seller_id = uid AND (
         (OLD.delivery_status = 'NEW'      AND NEW.delivery_status = 'ACCEPTED')
      OR (OLD.delivery_status = 'ACCEPTED' AND NEW.delivery_status = 'READY')
    ) THEN
      NULL; -- negoziante: accetta / pronto
    ELSIF OLD.delivery_status = 'READY' AND OLD.rider_id IS NULL
          AND NEW.delivery_status = 'ASSIGNED' AND NEW.rider_id = uid
          AND e_rider_approvato THEN
      NULL; -- fattorino approvato: presa in carico
    ELSIF OLD.rider_id = uid AND e_rider_approvato
          AND OLD.delivery_status = 'PICKED_UP' AND NEW.delivery_status = 'OUT_FOR_DELIVERY' THEN
      NULL; -- fattorino: in consegna
    ELSE
      RAISE EXCEPTION 'orders: transizione % -> % non consentita',
        OLD.delivery_status, NEW.delivery_status USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- =========================================================
-- ② IL GUARDIANO DEI PROFILI (corpo della 861 + lo stacco)
-- =========================================================
CREATE OR REPLACE FUNCTION public.enforce_profile_update_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  is_priv boolean := public.is_admin()
    OR coalesce((SELECT auth.jwt() ->> 'role'), '') = 'service_role'
    OR coalesce(current_setting('mycity.allow_profile_write', true), '') = '1';
  consentiti constant text[] := ARRAY[
    'full_name','phone','address','city','zip',
    'public_avatar_url','public_bio','public_handle','public_profile_enabled',
    'email_marketing','notif_promos','notif_groups','notif_newsletter','notif_order_updates',
    'store_name','store_lat','store_lng','store_phone','store_address','store_description',
    'store_logo','store_hours','store_media','store_site','store_customization','offers_express',
    'rider_is_online','rider_zones','rider_schedule',
    'tos_accepted_at','privacy_accepted_at','data_accuracy_confirmed_at',
    'deletion_requested_at',
    'rider_vehicle_type','rider_vehicle_plate','rider_license_expires_on','rider_insurance_expires_on',
    'billing_card_last',
    'is_approved',
    'updated_at'
  ];
  -- onda3 R04-003 — I legami verso un altro profilo che la sua cancellazione stacca da sola.
  legami constant text[] := ARRAY['referred_by', 'approved_by'];
BEGIN
  IF is_priv THEN
    RETURN NEW;
  END IF;

  -- onda3 R04-003 — LO STACCO DELLA CANCELLAZIONE. Chi ha invitato questa
  -- persona, o lo staff che ha approvato il negozio, cancella il proprio account:
  -- il database mette a NULL il legame. Passa solo se cambiano solo quei legami,
  -- ognuno diventa NULL e il profilo a cui puntava non esiste piu'. Il guardiano
  -- e' SECURITY DEFINER: legge come il proprietario, la RLS non nasconde niente.
  IF (to_jsonb(NEW) - legami) = (to_jsonb(OLD) - legami)
     AND (NEW.referred_by IS NOT DISTINCT FROM OLD.referred_by
          OR (NEW.referred_by IS NULL
              AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.referred_by)))
     AND (NEW.approved_by IS NOT DISTINCT FROM OLD.approved_by
          OR (NEW.approved_by IS NULL
              AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.approved_by)))
  THEN
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - consentiti) IS DISTINCT FROM (to_jsonb(OLD) - consentiti) THEN
    RAISE EXCEPTION 'profiles: campo riservato non modificabile' USING ERRCODE = '42501';
  END IF;

  IF NEW.is_approved = true AND OLD.is_approved IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'profiles: approvazione riservata allo staff' USING ERRCODE = '42501';
  END IF;

  -- 400 — Un negozio sospeso non cambia il proprio stato: né «in attesa» né vuoto.
  IF OLD.approval_status = 'suspended'
     AND NEW.approval_status IS DISTINCT FROM OLD.approval_status THEN
    RAISE EXCEPTION 'profiles: la sospensione la toglie solo lo staff' USING ERRCODE = '42501';
  END IF;

  IF NEW.approval_status IS DISTINCT FROM OLD.approval_status
     AND coalesce(NEW.approval_status, '') NOT IN ('pending', '') THEN
    RAISE EXCEPTION 'profiles: stato approvazione riservato allo staff' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

COMMIT;

NOTIFY pgrst, 'reload schema';
