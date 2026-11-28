-- =============================================================================
-- CUC-R17-006 (onda 3, cucitura D) — Gli avvisi che non sono aggiornamenti d'ordine escono da 'order'
-- =============================================================================
--   tests/sql/harness/apply.sh mycity_test && psql -d mycity_test -f <questo file>
--
-- Chi spegne «Aggiornamenti ordini» non riceveva il traguardo sbloccato, il premio dell'invito e,
-- da amministratore, l'SOS di un fattorino: le tre funzioni scrivevano la campanella con la
-- categoria di serie, 'order' (migrazione 115). Adesso 'system', che non si spegne.
--  ① un SOS: la campanella di ogni amministratore è 'system', col titolo senza faccina;
--  ② un traguardo sbloccato: 'system';
--  ③ il premio dell'invito: la funzione in vigore scrive 'system' (i punti sono spenti al lancio:
--     qui si accendono per finta, dentro la transazione, per farla arrivare alla riga);
--  ④ con «Aggiornamenti ordini» spento il giro push le manda ancora (vuole_notifica);
--  ⑤ i permessi delle tre funzioni sono quelli di prima (nessuno le chiama dal browser).
-- Tutto con ROLLBACK.
-- =============================================================================

BEGIN;

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('cd170060-0000-4000-8000-00000000000a', 'admin-cd17@test.it', '{}'),
  ('cd170060-0000-4000-8000-00000000000b', 'cliente-cd17@test.it', '{}'),
  ('cd170060-0000-4000-8000-00000000000c', 'rider-cd17@test.it', '{}');

SET LOCAL mycity.allow_profile_write = '1';
UPDATE public.profiles SET role = 'admin', notif_order_updates = false WHERE id = 'cd170060-0000-4000-8000-00000000000a';
UPDATE public.profiles SET role = 'buyer', notif_order_updates = false WHERE id = 'cd170060-0000-4000-8000-00000000000b';
UPDATE public.profiles SET role = 'rider' WHERE id = 'cd170060-0000-4000-8000-00000000000c';
RESET mycity.allow_profile_write;

-- ① l'SOS del fattorino.
INSERT INTO public.rider_sos_events (rider_id) VALUES ('cd170060-0000-4000-8000-00000000000c');
INSERT INTO esiti
SELECT '① l SOS arriva all amministratore come avviso di servizio, senza faccina',
       count(*) = 1 AND bool_and(category = 'system' AND title = 'SOS RIDER'),
       coalesce(string_agg(category || ' «' || title || '»', ' | '), 'nessuna campanella')
  FROM public.notifications
 WHERE user_id = 'cd170060-0000-4000-8000-00000000000a' AND link = '/admin/sos';

-- ② il traguardo sbloccato.
DO $$ BEGIN
  PERFORM public.unlock_achievement('cd170060-0000-4000-8000-00000000000b', (SELECT id FROM public.achievements ORDER BY sort_order, id LIMIT 1));
END $$;
INSERT INTO esiti
SELECT '② il traguardo sbloccato è un avviso di servizio',
       count(*) = 1 AND bool_and(category = 'system'),
       coalesce(string_agg(category || ' «' || title || '»', ' | '), 'nessuna campanella')
  FROM public.notifications
 WHERE user_id = 'cd170060-0000-4000-8000-00000000000b' AND link = '/profile/achievements';

-- ③ il premio dell'invito: la riga che la funzione in vigore scrive.
INSERT INTO esiti
SELECT '③ il premio dell invito scrive la campanella con la categoria system',
       pg_get_functiondef('public.reward_referrer_on_delivery'::regproc) ~ 'INSERT INTO public\.notifications \(user_id, title, body, link, category\)'
       AND pg_get_functiondef('public.reward_referrer_on_delivery'::regproc) ~ '''/profile/referral'',\s+''system''',
       'la funzione in vigore';
INSERT INTO esiti
SELECT '③ e tiene il freno dei punti spenti e il guasto scritto',
       pg_get_functiondef('public.reward_referrer_on_delivery'::regproc) ~ 'IF NOT public\.punti_fedelta_accesi\(\) THEN'
       AND pg_get_functiondef('public.reward_referrer_on_delivery'::regproc) ~ 'RAISE WARNING',
       'freno e avviso';

-- ④ il giro push (vuole_notifica) le manda anche a chi ha spento gli aggiornamenti d'ordine.
INSERT INTO esiti
SELECT '④ con gli aggiornamenti d ordine spenti, gli avvisi di servizio partono e gli ordini no',
       public.vuole_notifica('cd170060-0000-4000-8000-00000000000b', 'system') = true
       AND public.vuole_notifica('cd170060-0000-4000-8000-00000000000b', 'order') = false,
       'system=' || public.vuole_notifica('cd170060-0000-4000-8000-00000000000b', 'system')::text
       || ' order=' || public.vuole_notifica('cd170060-0000-4000-8000-00000000000b', 'order')::text;

-- ⑤ i permessi restano quelli di prima.
INSERT INTO esiti
SELECT '⑤ nessuna delle tre funzioni si chiama dal browser',
       NOT has_function_privilege('authenticated', 'public.unlock_achievement(uuid,text)', 'EXECUTE')
       AND NOT has_function_privilege('authenticated', 'public.notify_admins_on_sos()', 'EXECUTE')
       AND NOT has_function_privilege('authenticated', 'public.reward_referrer_on_delivery()', 'EXECUTE'),
       'authenticated EXECUTE';

DO $$
DECLARE r record; rossi int;
BEGIN
  FOR r IN SELECT * FROM esiti ORDER BY nome LOOP
    RAISE INFO '%  %  — %', CASE WHEN r.ok THEN 'ok  ' ELSE 'ROTTO' END, r.nome, r.dettaglio;
  END LOOP;
  SELECT count(*) INTO rossi FROM esiti WHERE ok IS NOT TRUE;
  IF rossi > 0 THEN
    RAISE EXCEPTION '% controlli su % sono rossi', rossi, (SELECT count(*) FROM esiti);
  END IF;
  RAISE INFO 'tutti verdi: % controlli', (SELECT count(*) FROM esiti);
END $$;

ROLLBACK;
