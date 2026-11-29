-- =============================================================================
-- L'attività archiviata esce dalla vetrina e il lavoro resta (migrazione 999zh)
-- =============================================================================
-- Nicola, 29/11/2026: un'attività che non diventa cliente si archivia, non si cancella.
-- Controlla, sul database vero ricostruito dalle migrazioni:
--   · un negozio in vetrina, archiviato, non è più in vetrina (negozio_in_vetrina) e non si
--     vede nella vista pubblica seller_public_profiles; riaperto, torna com'era;
--   · il lavoro (bozza del sito, scheda, analisi, ordine di SDG) resta, e la storia
--     dell'archivio pure (riaprire chiude la riga, non la cancella);
--   · un'archiviazione aperta sola per attività; un motivo sconosciuto è rifiutato;
--     una riga con la persona già tolta non si riapre;
--   · dal browser nessuno scrive l'archivio, e chi non è amministratore non lo legge.
-- Su un database senza la 999zh la tabella non c'è: i controlli diventano rossi, non saltano.
-- Tutto in transazione con ROLLBACK: non lascia dati.
-- =============================================================================

BEGIN;

SET LOCAL mycity.allow_profile_write = '1';

CREATE TEMP TABLE esiti (nome text, ok boolean, dettaglio text) ON COMMIT DROP;
GRANT ALL ON esiti TO authenticated;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('a7c11111-1111-4111-8111-111111111111', 'luna-rossa-zh@test.it', '{"role":"seller"}'),
  ('a7c13333-3333-4333-8333-333333333333', 'cliente-zh@test.it', '{"role":"buyer"}');

UPDATE public.profiles
   SET is_approved = true, approval_status = 'approved', store_name = 'Luna Rossa zh',
       visibile_senza_abbonamento = true
 WHERE id = 'a7c11111-1111-4111-8111-111111111111';

-- Il lavoro fatto per il negozio.
INSERT INTO public.bozze_sito (id_attivita, bozza, origine)
VALUES ('a7c11111-1111-4111-8111-111111111111', '{"pagine":[]}', 'ad');
INSERT INTO public.schede_clienti (id_attivita, scheda, origine)
VALUES ('a7c11111-1111-4111-8111-111111111111', '{"punti":[]}', 'ad');
INSERT INTO public.analisi_negozi (id_attivita, sito)
VALUES ('a7c11111-1111-4111-8111-111111111111', '{"voto":7}');

DO $$
DECLARE prima boolean; dopo boolean; vista int; n int; esito text;
BEGIN
  prima := public.negozio_in_vetrina('a7c11111-1111-4111-8111-111111111111');
  INSERT INTO esiti VALUES ('prima di archiviare il negozio è in vetrina', prima, prima::text);

  BEGIN
    EXECUTE $q$
      INSERT INTO public.attivita_archiviate (id_attivita, motivo, nota)
      VALUES ('a7c11111-1111-4111-8111-111111111111', 'prezzo', 'troppo caro per ora')
    $q$;
    esito := 'archiviata';
  EXCEPTION WHEN OTHERS THEN esito := 'errore: ' || SQLERRM;
  END;
  INSERT INTO esiti VALUES ('l''archiviazione si scrive col motivo', esito = 'archiviata', esito);

  dopo := public.negozio_in_vetrina('a7c11111-1111-4111-8111-111111111111');
  INSERT INTO esiti VALUES ('archiviato, il negozio non è più in vetrina', dopo IS FALSE, dopo::text);

  SELECT count(*) INTO vista FROM public.seller_public_profiles WHERE id = 'a7c11111-1111-4111-8111-111111111111';
  INSERT INTO esiti VALUES ('archiviato, la vista pubblica non lo mostra', vista = 0, vista || ' righe');

  SELECT (SELECT count(*) FROM public.bozze_sito WHERE id_attivita = 'a7c11111-1111-4111-8111-111111111111')
       + (SELECT count(*) FROM public.schede_clienti WHERE id_attivita = 'a7c11111-1111-4111-8111-111111111111')
       + (SELECT count(*) FROM public.analisi_negozi WHERE id_attivita = 'a7c11111-1111-4111-8111-111111111111')
    INTO n;
  INSERT INTO esiti VALUES ('archiviato, bozza, scheda e analisi restano', n = 3, n || ' su 3');

  -- Una seconda archiviazione aperta per la stessa attività è rifiutata.
  BEGIN
    EXECUTE $q$
      INSERT INTO public.attivita_archiviate (id_attivita, motivo)
      VALUES ('a7c11111-1111-4111-8111-111111111111', 'tempi')
    $q$;
    esito := 'passata';
  EXCEPTION WHEN unique_violation THEN esito := 'rifiutata';
            WHEN OTHERS THEN esito := 'errore: ' || SQLERRM;
  END;
  INSERT INTO esiti VALUES ('una sola archiviazione aperta per attività', esito = 'rifiutata', esito);

  -- Un motivo che non esiste è rifiutato.
  BEGIN
    EXECUTE $q$
      INSERT INTO public.attivita_archiviate (id_attivita, motivo)
      VALUES ('a7c13333-3333-4333-8333-333333333333', 'antipatia')
    $q$;
    esito := 'passata';
  EXCEPTION WHEN check_violation THEN esito := 'rifiutata';
            WHEN OTHERS THEN esito := 'errore: ' || SQLERRM;
  END;
  INSERT INTO esiti VALUES ('un motivo sconosciuto è rifiutato', esito = 'rifiutata', esito);

  -- Riaprire chiude la riga: torna in vetrina, la storia resta.
  BEGIN
    EXECUTE $q$
      UPDATE public.attivita_archiviate SET riaperta_il = now()
       WHERE id_attivita = 'a7c11111-1111-4111-8111-111111111111' AND riaperta_il IS NULL
    $q$;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  dopo := public.negozio_in_vetrina('a7c11111-1111-4111-8111-111111111111');
  INSERT INTO esiti VALUES ('riaperto, il negozio torna in vetrina', dopo IS TRUE, coalesce(dopo::text, 'null'));
  BEGIN
    EXECUTE $q$ SELECT count(*) FROM public.attivita_archiviate WHERE id_attivita = 'a7c11111-1111-4111-8111-111111111111' $q$ INTO n;
  EXCEPTION WHEN OTHERS THEN n := 0;
  END;
  INSERT INTO esiti VALUES ('riaperto, la riga della storia resta', n = 1, n || ' righe');

  -- Una riga con la persona già tolta non si riapre.
  BEGIN
    EXECUTE $q$
      INSERT INTO public.attivita_archiviate (id_attivita, motivo, archiviata_il, persona_tolta_il)
      VALUES ('a7c11111-1111-4111-8111-111111111111', 'non_interessato', now() - interval '200 days', now())
    $q$;
    EXECUTE $q$
      UPDATE public.attivita_archiviate SET riaperta_il = now()
       WHERE id_attivita = 'a7c11111-1111-4111-8111-111111111111' AND riaperta_il IS NULL
    $q$;
    esito := 'riaperta';
  EXCEPTION WHEN check_violation THEN esito := 'rifiutata';
            WHEN OTHERS THEN esito := 'errore: ' || SQLERRM;
  END;
  INSERT INTO esiti VALUES ('con la persona già tolta non si riapre', esito = 'rifiutata', esito);
END $$;

-- Il giro dei 6 mesi: togli_la_persona_dall_accesso tocca solo chi è archiviato da più di 6 mesi.
UPDATE auth.users SET phone = '+393331112222', raw_user_meta_data = '{"full_name":"Gina Rossi"}'
 WHERE id = 'a7c13333-3333-4333-8333-333333333333';
-- È un'attività (venditore): il giro dei 6 mesi tocca solo le attività.
UPDATE public.profiles SET role = 'seller' WHERE id = 'a7c13333-3333-4333-8333-333333333333';

DO $$
DECLARE esito text; tel text;
BEGIN
  -- Non archiviata: rifiutata, e il telefono resta.
  BEGIN
    EXECUTE $q$ SELECT public.togli_la_persona_dall_accesso('a7c13333-3333-4333-8333-333333333333') $q$;
    esito := 'passata';
  EXCEPTION WHEN check_violation THEN esito := 'rifiutata';
            WHEN OTHERS THEN esito := 'errore: ' || SQLERRM;
  END;
  SELECT phone INTO tel FROM auth.users WHERE id = 'a7c13333-3333-4333-8333-333333333333';
  INSERT INTO esiti VALUES ('chi non è archiviato non perde il telefono di accesso', esito = 'rifiutata' AND tel IS NOT NULL, esito);

  -- Archiviata da 5 mesi: ancora rifiutata. (La riga si scrive fuori dal blocco che fallisce: il suo
  -- rifiuto annullerebbe anche lei.)
  BEGIN
    EXECUTE $q$
      INSERT INTO public.attivita_archiviate (id_attivita, motivo, archiviata_il)
      VALUES ('a7c13333-3333-4333-8333-333333333333', 'tempi', now() - interval '5 months')
    $q$;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  BEGIN
    EXECUTE $q$ SELECT public.togli_la_persona_dall_accesso('a7c13333-3333-4333-8333-333333333333') $q$;
    esito := 'passata';
  EXCEPTION WHEN check_violation THEN esito := 'rifiutata';
            WHEN OTHERS THEN esito := 'errore: ' || SQLERRM;
  END;
  INSERT INTO esiti VALUES ('archiviata da 5 mesi: il telefono di accesso resta', esito = 'rifiutata', esito);

  -- Da 6 mesi e un giorno: telefono e dati della registrazione tolti.
  BEGIN
    EXECUTE $q$
      UPDATE public.attivita_archiviate SET archiviata_il = now() - interval '6 months 1 day'
       WHERE id_attivita = 'a7c13333-3333-4333-8333-333333333333' AND riaperta_il IS NULL
    $q$;
    EXECUTE $q$ SELECT public.togli_la_persona_dall_accesso('a7c13333-3333-4333-8333-333333333333') $q$;
    esito := 'tolta';
  EXCEPTION WHEN OTHERS THEN esito := 'errore: ' || SQLERRM;
  END;
  SELECT coalesce(phone, '') || coalesce(raw_user_meta_data::text, '') INTO tel FROM auth.users WHERE id = 'a7c13333-3333-4333-8333-333333333333';
  INSERT INTO esiti VALUES ('da 6 mesi e un giorno: telefono e dati della registrazione tolti', esito = 'tolta' AND tel = '{}', esito || ' → ' || tel);

  -- Collaudo del 29/11: archiviata da 7 mesi ma promossa nel frattempo ad amministratore: non si svuota.
  UPDATE auth.users SET phone = '+393330000000' WHERE id = 'a7c11111-1111-4111-8111-111111111111';
  BEGIN
    EXECUTE $q$ UPDATE public.attivita_archiviate SET riaperta_il = NULL, persona_tolta_il = NULL, archiviata_il = now() - interval '7 months'
                 WHERE id_attivita = 'a7c11111-1111-4111-8111-111111111111' AND persona_tolta_il IS NOT NULL $q$;
    EXECUTE $q$ UPDATE public.profiles SET role = 'admin' WHERE id = 'a7c11111-1111-4111-8111-111111111111' $q$;
    EXECUTE $q$ SELECT public.togli_la_persona_dall_accesso('a7c11111-1111-4111-8111-111111111111') $q$;
    esito := 'passata';
  EXCEPTION WHEN check_violation THEN esito := 'rifiutata';
            WHEN OTHERS THEN esito := 'errore: ' || SQLERRM;
  END;
  INSERT INTO esiti VALUES ('un archiviata promossa ad amministratore non si svuota', esito = 'rifiutata', esito);
END $$;

-- Dal browser: il negozio stesso non si scrive l'archivio e non lo legge.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a7c11111-1111-4111-8111-111111111111","role":"authenticated"}', true);

DO $$
DECLARE esito text; n int;
BEGIN
  BEGIN
    EXECUTE $q$
      INSERT INTO public.attivita_archiviate (id_attivita, motivo)
      VALUES ('a7c13333-3333-4333-8333-333333333333', 'altro')
    $q$;
    esito := 'passata';
  EXCEPTION WHEN insufficient_privilege THEN esito := 'rifiutata';
            WHEN OTHERS THEN esito := 'errore: ' || SQLERRM;
  END;
  INSERT INTO esiti VALUES ('dal browser nessuno scrive l''archivio', esito = 'rifiutata', esito);

  BEGIN
    EXECUTE $q$ SELECT count(*) FROM public.attivita_archiviate $q$ INTO n;
    esito := n || ' righe viste';
  EXCEPTION WHEN OTHERS THEN n := -1; esito := 'errore: ' || SQLERRM;
  END;
  INSERT INTO esiti VALUES ('chi non è amministratore non legge l''archivio', n = 0, esito);

  BEGIN
    EXECUTE $q$ SELECT public.togli_la_persona_dall_accesso('a7c11111-1111-4111-8111-111111111111') $q$;
    esito := 'passata';
  EXCEPTION WHEN insufficient_privilege THEN esito := 'rifiutata';
            WHEN OTHERS THEN esito := 'errore: ' || SQLERRM;
  END;
  INSERT INTO esiti VALUES ('dal browser nessuno toglie i dati dall''accesso', esito = 'rifiutata', esito);
END $$;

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
