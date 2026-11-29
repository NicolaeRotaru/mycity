-- =============================================================================
-- onda 3 · cucitura C · CUC-R06-010 — LA CAMPANELLA DEL SOS SENZA FACCINA.
-- (nome provvisorio: la regia rinumera)
-- =============================================================================
-- Il difetto. Nella campanella metà degli avvisi cominciava con una faccina e metà
-- no. La regola è già scelta (migrazione 215 per le campanelle del database, R31-024
-- per le rotte d'ordine): niente faccine nei titoli. Le rotte e i gestori Stripe
-- sono sistemati nel codice; restava il grilletto del database `notify_admins_on_sos`
-- (migrazione 037, mai ridefinito, ancora vivo), che a ogni SOS scrive a ogni
-- amministratore «🆘 SOS RIDER» e «Un rider ha attivato il SOS».
--
-- La riparazione. Stessa funzione, stesso grilletto, stesso giro sugli
-- amministratori: cambiano solo le parole. Il titolo «SOS RIDER» come la push della
-- rotta (app/api/rider/sos/avvisa) e la pagina /admin/sos, il testo «Un fattorino ha
-- attivato il SOS» come il testo della stessa push.
--
-- Cosa NON cambia. I permessi della funzione (063/064 ne hanno tolto l'esecuzione
-- a PUBLIC): CREATE OR REPLACE li conserva. Il grilletto trg_rider_sos_notify resta
-- quello della 037.
--
-- Idempotente: CREATE OR REPLACE.
-- Prova: tests/unit/onda3-cucitura-r06-010-campanelle-senza-faccine.test.ts
-- =============================================================================

BEGIN;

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
        INSERT INTO public.notifications (user_id, title, body, link)
        VALUES (
            admin_row.id,
            'SOS RIDER',
            'Un fattorino ha attivato il SOS. Verifica subito.',
            '/admin/sos'
        );
    END LOOP;
    RETURN NEW;
END;
$$;

COMMIT;
