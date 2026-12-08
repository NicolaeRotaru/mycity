-- =============================================================================
-- 07/12/2026 — Il negozio iscritto con le sole spunte prepara, ma non si vede e non vende finché non è approvato
-- =============================================================================
-- Nicola, 07/12 alle 12:40: «il venditore può iscriversi solo con email e password… ed è già attivo».
-- Da quel giorno /api/seller/apply accetta la richiesta senza partita IVA, nome, posizione e telefono, e
-- scrive: ruolo negozio, «in attesa», la data della richiesta, `is_approved` falso e il «sì su MyCity».
-- Il 06/12 Nicola ha firmato che un negozio si vede ai clienti appena lui lo approva: quella regola resta.
-- Qui, sul database ricostruito dalle migrazioni, si prova che un profilo esattamente così:
--  · prepara i suoi prodotti (è «attivo» nel pannello);
--  · NON si vede: niente vetrina, niente prodotti per un visitatore né per un cliente (la cassa li legge
--    con i permessi del cliente, quindi non li vende), niente scheda negozio pubblica;
--  · non si approva da solo;
--  · si vede appena lo staff lo approva (la prova non è vuota: è l'approvazione che accende la vetrina).
-- Il database non cambia il 07/12: questa prova è una guardia, verde anche prima. Tutto in transazione con ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO anon, authenticated;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('e0712001-0000-0000-0000-000000000001', 'senza-nome-0712@test.it', '{"role":"seller"}'),
  ('e0712002-0000-0000-0000-000000000002', 'col-nome-0712@test.it', '{"role":"seller"}'),
  ('e0712003-0000-0000-0000-000000000003', 'cliente-0712@test.it', '{"role":"buyer"}');

-- Esattamente quello che scrive la rotta il 07/12: niente partita IVA, niente posizione; il secondo ha già scritto il nome.
UPDATE public.profiles SET is_approved = false, approval_status = 'pending', approval_requested_at = now(),
       tos_accepted_at = now(), privacy_accepted_at = now(), data_accuracy_confirmed_at = now(),
       su_mycity = true, business_vat_number = NULL, store_name = NULL
 WHERE id = 'e0712001-0000-0000-0000-000000000001';
UPDATE public.profiles SET is_approved = false, approval_status = 'pending', approval_requested_at = now(),
       tos_accepted_at = now(), privacy_accepted_at = now(), data_accuracy_confirmed_at = now(),
       su_mycity = true, business_vat_number = NULL, store_name = 'Bar delle spunte 0712'
 WHERE id = 'e0712002-0000-0000-0000-000000000002';

RESET mycity.allow_profile_write;

CREATE OR REPLACE FUNCTION pg_temp.come(chi uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', chi, 'role', 'authenticated')::text, true);
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.come(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION pg_temp.crea(per uuid, id_prodotto uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.products (id, seller_id, name, description, price, stock, status)
  VALUES (id_prodotto, per, 'Cappuccino 0712', 'prova', 1.50, 5, 'available');
  RETURN 'creato';
EXCEPTION WHEN insufficient_privilege OR check_violation THEN RETURN 'negato';
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.crea(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION pg_temp.si_approva_da_solo() RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.profiles SET is_approved = true, approval_status = 'approved' WHERE id = (SELECT auth.uid());
  RETURN 'provato';
EXCEPTION WHEN OTHERS THEN RETURN 'negato';
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.si_approva_da_solo() TO authenticated;

-- ① Il negozio iscritto con le sole spunte prepara i suoi prodotti.
SET LOCAL ROLE authenticated;
SELECT pg_temp.come('e0712001-0000-0000-0000-000000000001');
INSERT INTO esiti SELECT 'senza nome né partita IVA: crea il suo prodotto', r = 'creato', r
  FROM pg_temp.crea('e0712001-0000-0000-0000-000000000001', 'e071aaaa-0000-0000-0000-000000000001') r;
INSERT INTO esiti SELECT 'senza nome né partita IVA: vede il suo prodotto', count(*) = 1, count(*) || ' righe'
  FROM public.products WHERE id = 'e071aaaa-0000-0000-0000-000000000001';
SELECT pg_temp.si_approva_da_solo();
SELECT pg_temp.come('e0712002-0000-0000-0000-000000000002');
INSERT INTO esiti SELECT 'col nome, non approvato: crea il suo prodotto', r = 'creato', r
  FROM pg_temp.crea('e0712002-0000-0000-0000-000000000002', 'e071aaaa-0000-0000-0000-000000000002') r;
SELECT pg_temp.si_approva_da_solo();
RESET ROLE;

INSERT INTO esiti SELECT 'non si approva da solo', count(*) = 0, count(*) || ' approvati'
  FROM public.profiles WHERE id IN ('e0712001-0000-0000-0000-000000000001', 'e0712002-0000-0000-0000-000000000002') AND is_approved;

-- ② Non si vede: la regola unica della vetrina, poi quello che leggono un visitatore e un cliente.
INSERT INTO esiti SELECT 'vetrina: senza nome né partita IVA, fuori', NOT public.negozio_in_vetrina('e0712001-0000-0000-0000-000000000001'), '';
INSERT INTO esiti SELECT 'vetrina: col nome ma non approvato, fuori', NOT public.negozio_in_vetrina('e0712002-0000-0000-0000-000000000002'), '';

-- Il visitatore non ha nessuno dietro: si tolgono le credenziali dell'ultimo «come» (sennò sarebbe il negozio stesso).
SELECT set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
SET LOCAL ROLE anon;
INSERT INTO esiti SELECT 'visitatore: nessun prodotto dei due negozi', count(*) = 0, count(*) || ' righe'
  FROM public.products WHERE seller_id IN ('e0712001-0000-0000-0000-000000000001', 'e0712002-0000-0000-0000-000000000002');
INSERT INTO esiti SELECT 'visitatore: nessuna scheda negozio pubblica', count(*) = 0, count(*) || ' righe'
  FROM public.seller_public_profiles WHERE id IN ('e0712001-0000-0000-0000-000000000001', 'e0712002-0000-0000-0000-000000000002');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT pg_temp.come('e0712003-0000-0000-0000-000000000003');
-- La cassa (/api/stripe/checkout, /api/orders/cod) legge i prodotti con i permessi del cliente: zero righe, niente vendita.
INSERT INTO esiti SELECT 'cliente: nessun prodotto dei due negozi, quindi niente in cassa', count(*) = 0, count(*) || ' righe'
  FROM public.products WHERE seller_id IN ('e0712001-0000-0000-0000-000000000001', 'e0712002-0000-0000-0000-000000000002');
INSERT INTO esiti SELECT 'cliente: nessuna scheda negozio', count(*) = 0, count(*) || ' righe'
  FROM public.seller_public_profiles WHERE id IN ('e0712001-0000-0000-0000-000000000001', 'e0712002-0000-0000-0000-000000000002');
RESET ROLE;

-- ③ La prova non è vuota: è l'approvazione dello staff che accende la vetrina.
SET LOCAL mycity.allow_profile_write = '1';
UPDATE public.profiles SET is_approved = true, approval_status = 'approved', business_vat_number = '01234567897'
 WHERE id = 'e0712002-0000-0000-0000-000000000002';
RESET mycity.allow_profile_write;
INSERT INTO esiti SELECT 'approvato dallo staff: si vede', public.negozio_in_vetrina('e0712002-0000-0000-0000-000000000002'), '';
SELECT set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
SET LOCAL ROLE anon;
INSERT INTO esiti SELECT 'approvato dallo staff: il visitatore vede il prodotto', count(*) = 1, count(*) || ' righe'
  FROM public.products WHERE id = 'e071aaaa-0000-0000-0000-000000000002';
RESET ROLE;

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
