-- 999zk — I tre Business già venduti scendono a 200 € al mese (02/12/2026).
--
-- Nicola, 02/12/2026 verso le 14:40, in chat all'AD: «I nuovi prezzi valgono per tutti». È la risposta alla
-- card #280: i Business già venduti in contanti passano al prezzo nuovo del listino (999zj e
-- lib/agenzia/preventivo.ts, Business 200 € al mese). Subito dopo, alla domanda «le lancio io?», ha scelto
-- «Sì, lanciale tu».
--
-- PERCHÉ SERVE. Il link del preventivo mostra il listino (lib/agenzia/leggi-preventivo.ts), ma l'ordine a SDG
-- e la pagina dell'agente prendono il canone dalla riga di abbonamenti_servizi (lib/agenzia/ordine-sdg.ts).
-- Senza questa modifica Caffè di Piacenza e Alla Piazza Koya leggerebbero 200 € sul link e firmerebbero un
-- ordine da 500 o 600 €.
--
-- COSA FA. Riscrive `canone_centesimi` di tre righe, letti in sola lettura il 02/12/2026 verso le 14:45:
--   Caffè di Piacenza            1a4063e3-…  50000 → 20000
--   Ristorante Alla Piazza Koya  580ca729-…  60000 → 20000
--   Te La Do Io La Merenda       92ded955-…  60000 → 20000
-- La quarta riga attiva, «PROVA - Raquel Cafè» (64f5d6f5-…, 60000), è un negozio di prova: resta com'è.
-- Ogni riga si cambia solo se è ancora un Business in contanti, attivo, col canone vecchio. Se nel frattempo
-- qualcuno l'ha cambiata, non la tocca. Nessuna tabella nuova, nessun permesso nuovo.
--
-- L'ORDINE A SDG GIÀ NATO. Te La Do Io La Merenda ha accettato il 30/11: la sua riga in ordini_sdg
-- (90e73f90-…) dice canone 60000 e primo mese 30000, e la pagina dell'agente li mostra (lib/agenti/attivita.ts).
-- Qui scende anche il canone di quella riga, 60000 → 20000, con lo stesso filtro sul valore vecchio.
-- Il primo mese (30000) NON si tocca: la visita era il 02/12 alle 10:00 e non so se è già stato pagato in
-- contanti. Lo decide Nicola. Caffè di Piacenza e Alla Piazza Koya non hanno ancora una riga in ordini_sdg:
-- quando firmeranno, l'ordine prenderà il canone nuovo da abbonamenti_servizi (lib/agenzia/ordine-sdg.ts).
--
-- NUMERO. «999zk» viene dopo «999zj_» nell'ordine di byte (LC_ALL=C sort), come chiede «Migrazioni a mano».
-- SI PUÒ RIESEGUIRE: la seconda volta il canone è già 20000 e il filtro non trova righe.
-- COME SI TORNA INDIETRO: le stesse UPDATE coi valori vecchi (50000 per Caffè di Piacenza, 60000 per gli altri
-- due e per l'ordine di Te La Do Io La Merenda), filtrando su `canone_centesimi = 20000`.

BEGIN;

UPDATE public.abbonamenti_servizi AS a
SET canone_centesimi = 20000,
    aggiornato_il = now()
FROM (VALUES
    ('1a4063e3-9f52-40af-8392-e29c1140fc50'::uuid, 50000),
    ('580ca729-820b-45ed-bfcd-c4997507d395'::uuid, 60000),
    ('92ded955-d354-4965-a6ab-39e61c4568ea'::uuid, 60000)
) AS v(id, canone_vecchio)
WHERE a.id = v.id
  AND a.canone_centesimi = v.canone_vecchio
  AND a.fascia = 'business'
  AND a.origine = 'contanti'
  AND a.stato = 'active';

UPDATE public.ordini_sdg AS o
SET canone_centesimi = 20000,
    aggiornato_il = now()
WHERE o.id = '90e73f90-1261-4a76-860e-a3f80849339f'::uuid
  AND o.seller_id = '9f143b36-e84b-4ecd-844e-0f83f5de8af5'::uuid
  AND o.fascia = 'business'
  AND o.canone_centesimi = 60000;

COMMIT;
