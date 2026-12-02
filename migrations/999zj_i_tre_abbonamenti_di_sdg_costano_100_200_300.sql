-- 999zj — I tre abbonamenti di SDG costano 100, 200 e 300 € al mese (02/12/2026).
--
-- Nicola, 02/12/2026, in chat all'AD: «Metti i prezzi dei abbonamenti a 100, 200 e 300€». Base 100 €,
-- Business 200 €, Premium 300 € al mese; il primo mese resta a metà (50, 100, 150 €). Cambiano i listini in
-- lib/agenzia/preventivo.ts (FASCE.*.prezzoMese); i prodotti di SDG nel marketplace li ripetono
-- (lib/agenzia/prodotti-sdg.ts, `prodottoSdg()`) e la prova sdg-nel-marketplace.test.ts controlla che questo
-- file dica gli stessi nomi e prezzi. Sostituisce i prezzi della 999d (300, 600, 900 €).
--
-- COSA FA. Solo questo: riscrive nome e prezzo dei tre prodotti. La descrizione resta quella della 999e
-- («per ora si paga in contanti»), e stato e scorte restano come sono. Per questo la migrazione NON tocca
-- `description`: rilanciare la 999d rimetterebbe la frase vecchia sul pagamento.
-- Nessuna tabella nuova, nessun permesso nuovo, nessun dato di persone.
-- EFFETTO DA SAPERE: il cambio di prezzo fa scattare il trigger `trg_product_price_drop`, che manda una notifica
-- «Prezzo abbassato» a chi ha uno dei tre prodotti tra i preferiti. Il 02/12/2026, letto in sola lettura, i
-- preferiti sui tre prodotti di SDG erano 0: prima di applicare si riconta
--   select count(*) from public.favorites where product_id::text like '11111111-1111-1111-1111-5d90000001%';
-- Gli abbonamenti già attivi (tabella abbonamenti_servizi: il 02/12/2026 quattro Business in contanti, uno a
-- 50000 e tre a 60000 centesimi) NON li tocca: se scendono al prezzo nuovo lo decide Nicola.
--
-- NUMERO. «999zj» viene dopo «999zi_» nell'ordine di byte (LC_ALL=C sort), come chiede «Migrazioni a mano»,
-- e dopo la 999d e la 999e: applicata prima, la 999d rimetterebbe i prezzi di allora.
-- SI PUÒ RIESEGUIRE: è un UPDATE che scrive gli stessi valori ogni volta. Se i prodotti non ci sono,
-- non trova righe e non fa niente.
-- COME SI TORNA INDIETRO: si rilancia questa stessa UPDATE coi valori della 999d, cioè
--   Base 300.00 · Business 600.00 · Premium 900.00 e i nomi «Abbonamento Base — 300 € al mese»,
--   «Abbonamento Business — 600 € al mese», «Abbonamento Premium — 900 € al mese».
-- NON si applica a mano: lo decide Nicola, col pulsante «Migrazioni a mano».

BEGIN;

UPDATE public.products AS p
SET name = v.name,
    price = v.price
FROM (VALUES
    ('11111111-1111-1111-1111-5d9000000101'::uuid, 'Abbonamento Base — 100 € al mese', 100.00),
    ('11111111-1111-1111-1111-5d9000000102'::uuid, 'Abbonamento Business — 200 € al mese', 200.00),
    ('11111111-1111-1111-1111-5d9000000103'::uuid, 'Abbonamento Premium — 300 € al mese', 300.00)
) AS v(id, name, price)
WHERE p.id = v.id
  AND p.seller_id = '11111111-1111-1111-1111-5d9000000001'::uuid;

COMMIT;
