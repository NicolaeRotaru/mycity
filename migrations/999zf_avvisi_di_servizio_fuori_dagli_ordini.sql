-- Onda 3, cucitura D (CUC-R17-006) — GLI AVVISI CHE NON SONO AGGIORNAMENTI D'ORDINE ESCONO DA 'order'.
--
-- Il difetto: chi spegne «Aggiornamenti ordini» (profiles.notif_order_updates) non riceveva nemmeno il
-- premio dell'invito, il traguardo sbloccato e, se amministratore, l'SOS di un fattorino. Le tre
-- funzioni del database qui sotto scrivevano la campanella senza categoria, e la colonna vale 'order'
-- di serie (migrazione 115): il giro delle notifiche push (`vuole_notifica`) le tratta come
-- aggiornamenti d'ordine. 'system' è la categoria degli avvisi di servizio, che non si spengono
-- (come gli avvisi dell'abbonamento, lib/stripe/webhook/abbonamenti.ts, e la sponsorizzazione).
--
-- Ogni funzione è quella in vigore, riscritta uguale tranne la categoria (e, per l'SOS, la faccina in
-- testa al titolo, che la regola del sito toglie dai titoli: migrazione 215, CUC-R06-010):
--   · reward_referrer_on_delivery — l'ultima stesura è in 215 (⑭);
--   · unlock_achievement           — 030, con la faccina tolta dalla 215 (㉛, pg_get_functiondef);
--   · notify_admins_on_sos         — 037.
-- CREATE OR REPLACE conserva proprietario e permessi (le revoche di 059, 064, 106 e 425 restano).
-- Idempotente: si può applicare due volte. Nomi provvisori: il direttore la rinumera.

BEGIN;

-- ① IL PREMIO DELL'INVITO (215) ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reward_referrer_on_delivery()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_ref public.referrals%ROWTYPE; v_cents int;
BEGIN
  IF NEW.delivery_status = 'DELIVERED' AND OLD.delivery_status IS DISTINCT FROM 'DELIVERED' THEN
    BEGIN
      IF NOT public.punti_fedelta_accesi() THEN
        RETURN NEW;
      END IF;
      -- Il premio è per il PRIMO ordine consegnato dell'invitato: chi aveva già
      -- ricevuto un ordine prima non è un cliente nuovo portato dall'invito.
      IF EXISTS (SELECT 1 FROM public.orders o
                  WHERE o.user_id = NEW.user_id AND o.id <> NEW.id
                    AND o.delivery_status = 'DELIVERED') THEN
        RETURN NEW;
      END IF;
      SELECT * INTO v_ref FROM public.referrals
        WHERE referred_id = NEW.user_id AND rewarded = false
        FOR UPDATE;
      IF FOUND THEN
        v_cents := GREATEST(0, COALESCE(round(v_ref.reward_amount * 100)::int, 500));
        UPDATE public.referrals
          SET rewarded = true, rewarded_at = now(), status = 'rewarded', converted_at = now()
          WHERE id = v_ref.id;
        IF v_cents > 0 THEN
          PERFORM public.wallet_credit(v_ref.referrer_id, v_cents, 'referral_reward', NEW.id::text);
          -- CUC-R17-006: 'system', non la 'order' di serie.
          INSERT INTO public.notifications (user_id, title, body, link, category)
          VALUES (
            v_ref.referrer_id,
            'Premio invito ricevuto',
            'Un amico che hai invitato ha completato il primo ordine: hai ricevuto €'
              || replace(to_char(v_cents / 100.0, 'FM999990.00'), '.', ',') || ' di credito.',
            '/profile/referral',
            'system'
          );
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- La consegna non deve mai fallire per il premio invito, ma il guasto si scrive.
      RAISE WARNING 'reward_referrer_on_delivery: premio invito non dato per l''ordine %: %', NEW.id, SQLERRM;
    END;
  END IF;
  RETURN NEW;
END; $function$;

-- ② IL TRAGUARDO SBLOCCATO (030, titolo senza faccina dalla 215) ------------------------------
CREATE OR REPLACE FUNCTION public.unlock_achievement(p_user uuid, p_achievement text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_reward int;
    v_title text;
BEGIN
    -- Skip se già sbloccato
    IF EXISTS (SELECT 1 FROM public.user_achievements WHERE user_id = p_user AND achievement_id = p_achievement) THEN
        RETURN false;
    END IF;
    SELECT points_reward, title INTO v_reward, v_title FROM public.achievements WHERE id = p_achievement;
    IF NOT FOUND THEN RETURN false; END IF;

    INSERT INTO public.user_achievements (user_id, achievement_id) VALUES (p_user, p_achievement);

    IF v_reward > 0 THEN
        PERFORM public.award_loyalty_points(p_user, v_reward, 'achievement_' || p_achievement, NULL);
    END IF;

    -- CUC-R17-006: 'system', non la 'order' di serie.
    INSERT INTO public.notifications (user_id, title, body, link, category)
    VALUES (p_user, 'Achievement sbloccato!', 'Hai sbloccato "' || v_title || '" — vedi tutti i tuoi badge.', '/profile/achievements', 'system');
    RETURN true;
END;
$$;

-- ③ L'SOS DEL FATTORINO AGLI AMMINISTRATORI (037) ---------------------------------------------
-- Il push diretto parte già da app/api/rider/sos/avvisa a prescindere dalle preferenze; questa è la
-- sua copia nella campanella (e nel giro delle notifiche push), che con 'order' spariva a chi aveva
-- spento gli aggiornamenti d'ordine. Il titolo è quello del push diretto, senza faccina; il testo dice
-- «fattorino» come la 999ze (R10-004), che questa sostituisce.
CREATE OR REPLACE FUNCTION public.notify_admins_on_sos()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    admin_row record;
BEGIN
    FOR admin_row IN SELECT id FROM public.profiles WHERE role = 'admin' LOOP
        INSERT INTO public.notifications (user_id, title, body, link, category)
        VALUES (
            admin_row.id,
            'SOS RIDER',
            'Un fattorino ha attivato il SOS. Verifica subito.',
            '/admin/sos',
            'system'
        );
    END LOOP;
    RETURN NEW;
END;
$$;

COMMIT;

NOTIFY pgrst, 'reload schema';
