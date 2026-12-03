-- 999zn — Quanti prodotti mettere online e quando si può passare dal titolare (3/12/2026).
-- NUMERO. Era «999zl»: il 3/12 alle 03:40 è passato a «999zn», perché la 999zl e la 999zm sono andate ai debiti
-- dei negozi (mycity#411) e alle scelte del venditore (mycity#410), unite prima.
--
-- Nicola, 3/12/2026: per i clienti che entrano «Solo MyCity» gli serve una pagina in Admin per inserire i prodotti
-- nella loro vetrina, e prima ancora «un modo per recuperare i dati per capire quanti prodotti e la fascia oraria
-- con i giorni in cui posso andare dal cliente».
--
-- Le risposte del titolare (link del preventivo) o di Nicola (Admin → Prodotti da inserire) vanno sul preventivo:
--  · `prodotti_stimati`: più o meno quanti prodotti, una di quattro fasce;
--  · `giorni_disponibili`: i giorni in cui si può passare, da lunedì a sabato;
--  · `momenti_disponibili`: mattina, pomeriggio, sera.
-- I valori ammessi sono quelli di lib/agenzia/prodotti-da-inserire.ts. Lo scrive e lo legge solo il server
-- (service_role), come il resto della tabella (708).
--
-- Finché la 999zn non è nel database il sito non si rompe: il titolare entra lo stesso, le risposte arrivano a
-- Nicola nell'avviso e la pagina di Admin si apre senza risposte.
--
-- Si può rieseguire. NON si applica da sola: la applica Nicola, come ogni migrazione.
-- REVERSIBILE (si perdono le risposte):
--   ALTER TABLE public.preventivi_con_codice DROP CONSTRAINT IF EXISTS preventivi_con_codice_prodotti_stimati_ammessi;
--   ALTER TABLE public.preventivi_con_codice DROP CONSTRAINT IF EXISTS preventivi_con_codice_giorni_ammessi;
--   ALTER TABLE public.preventivi_con_codice DROP CONSTRAINT IF EXISTS preventivi_con_codice_momenti_ammessi;
--   ALTER TABLE public.preventivi_con_codice DROP COLUMN IF EXISTS prodotti_stimati;
--   ALTER TABLE public.preventivi_con_codice DROP COLUMN IF EXISTS giorni_disponibili;
--   ALTER TABLE public.preventivi_con_codice DROP COLUMN IF EXISTS momenti_disponibili;

BEGIN;

ALTER TABLE public.preventivi_con_codice ADD COLUMN IF NOT EXISTS prodotti_stimati text;
ALTER TABLE public.preventivi_con_codice ADD COLUMN IF NOT EXISTS giorni_disponibili text[];
ALTER TABLE public.preventivi_con_codice ADD COLUMN IF NOT EXISTS momenti_disponibili text[];

ALTER TABLE public.preventivi_con_codice DROP CONSTRAINT IF EXISTS preventivi_con_codice_prodotti_stimati_ammessi;
ALTER TABLE public.preventivi_con_codice
  ADD CONSTRAINT preventivi_con_codice_prodotti_stimati_ammessi
  CHECK (prodotti_stimati IS NULL OR prodotti_stimati IN ('fino-20', '21-50', '51-100', 'oltre-100'));

ALTER TABLE public.preventivi_con_codice DROP CONSTRAINT IF EXISTS preventivi_con_codice_giorni_ammessi;
ALTER TABLE public.preventivi_con_codice
  ADD CONSTRAINT preventivi_con_codice_giorni_ammessi
  CHECK (giorni_disponibili IS NULL OR (cardinality(giorni_disponibili) BETWEEN 1 AND 6
    AND giorni_disponibili <@ ARRAY['lun', 'mar', 'mer', 'gio', 'ven', 'sab']::text[]));

ALTER TABLE public.preventivi_con_codice DROP CONSTRAINT IF EXISTS preventivi_con_codice_momenti_ammessi;
ALTER TABLE public.preventivi_con_codice
  ADD CONSTRAINT preventivi_con_codice_momenti_ammessi
  CHECK (momenti_disponibili IS NULL OR (cardinality(momenti_disponibili) BETWEEN 1 AND 3
    AND momenti_disponibili <@ ARRAY['mattina', 'pomeriggio', 'sera']::text[]));

COMMENT ON COLUMN public.preventivi_con_codice.prodotti_stimati IS
  'Più o meno quanti prodotti il titolare vuole mettere online (Solo MyCity): fino-20, 21-50, 51-100, oltre-100 (migrazione 999zn).';
COMMENT ON COLUMN public.preventivi_con_codice.giorni_disponibili IS
  'I giorni in cui si può passare dal titolare a inserire i prodotti, da lun a sab (migrazione 999zn).';
COMMENT ON COLUMN public.preventivi_con_codice.momenti_disponibili IS
  'I momenti della giornata in cui si può passare: mattina, pomeriggio, sera (migrazione 999zn).';

COMMIT;
