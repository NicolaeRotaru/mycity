-- =============================================================================
-- R06 — Rilanciare le semine 005 e 007 non stacca niente da MyCity e dal fattorino demo
-- =============================================================================
--   tests/sql/harness/apply.sh mycity_test && tests/sql/harness/run.sh mycity_test
--
-- Le semine 005 (fattorino demo) e 007 (negozio di sistema «MyCity») si dicono rieseguibili.
-- Prima, per ripartire pulite, cancellavano l'utente con l'identificativo fisso e lo ricreavano:
-- la cancellazione si propagava (profiles ON DELETE CASCADE, poi products.seller_id,
-- orders.seller_id e orders.rider_id SET NULL, cod_reconciliations.rider_id CASCADE).
-- Qui si posano le due semine (i file veri, da seeds/), si attaccano a quegli identificativi
-- due prodotti, un ordine da 44,40 € e una quadratura dei contanti, si rilanciano le semine e:
-- ① la prima posa semina come prima (utenti, identita', profili approvati, token vuoti e non NULL)
-- ② i prodotti restano del negozio MyCity
-- ③ l'ordine resta del negozio MyCity e del fattorino demo
-- ④ la quadratura dei contanti del fattorino resta
-- ⑤ il secondo giro non doppia utenti ne' identita'
-- Con le semine di prima ②, ③ e ④ sono rossi. Tutto con ROLLBACK.
-- =============================================================================

BEGIN;

SET LOCAL client_min_messages = warning;

-- Le colonne di GoTrue che l'impalcatura minima non ha (come tests/sql/harness/riparazione-r12-le-semine-girano.sh):
-- le semine creano gli utenti come fa Supabase. Dentro la transazione: il ROLLBACK le toglie.
ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS instance_id uuid, ADD COLUMN IF NOT EXISTS aud text, ADD COLUMN IF NOT EXISTS role text,
  ADD COLUMN IF NOT EXISTS invited_at timestamptz, ADD COLUMN IF NOT EXISTS confirmation_token text,
  ADD COLUMN IF NOT EXISTS confirmation_sent_at timestamptz, ADD COLUMN IF NOT EXISTS recovery_token text,
  ADD COLUMN IF NOT EXISTS recovery_sent_at timestamptz, ADD COLUMN IF NOT EXISTS email_change_token_new text,
  ADD COLUMN IF NOT EXISTS email_change text, ADD COLUMN IF NOT EXISTS email_change_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_super_admin boolean, ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS phone_change text, ADD COLUMN IF NOT EXISTS phone_change_token text,
  ADD COLUMN IF NOT EXISTS phone_change_sent_at timestamptz, ADD COLUMN IF NOT EXISTS email_change_token_current text,
  ADD COLUMN IF NOT EXISTS email_change_confirm_status smallint, ADD COLUMN IF NOT EXISTS banned_until timestamptz,
  ADD COLUMN IF NOT EXISTS reauthentication_token text, ADD COLUMN IF NOT EXISTS reauthentication_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_sso_user boolean;
CREATE TABLE IF NOT EXISTS auth.identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider_id text,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE, identity_data jsonb, provider text,
  last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz,
  email text GENERATED ALWAYS AS (lower(identity_data->>'email')) STORED
);

-- Primo giro delle semine
\ir ../../../seeds/005_admin_and_rider.sql
\ir ../../../seeds/007_mycity_seller.sql

-- ① la prima posa
DO $$
DECLARE u int; i int; p int; t int;
BEGIN
  SELECT count(*) INTO u FROM auth.users
   WHERE (id = '11111111-1111-1111-1111-c1ec0de00001' AND email = 'mycity.import@mycity-system.local')
      OR (id = '22222222-2222-2222-2222-aaaaaaaa0001' AND email = 'rider.demo@piacenza-demo.local');
  SELECT count(*) INTO i FROM auth.identities
   WHERE user_id IN ('11111111-1111-1111-1111-c1ec0de00001', '22222222-2222-2222-2222-aaaaaaaa0001') AND provider = 'email';
  SELECT count(*) INTO p FROM public.profiles
   WHERE (id = '11111111-1111-1111-1111-c1ec0de00001' AND role = 'seller' AND store_name = 'MyCity'
          AND is_approved AND approval_status = 'approved')
      OR (id = '22222222-2222-2222-2222-aaaaaaaa0001' AND role = 'rider' AND is_approved AND approval_status = 'approved');
  SELECT count(*) INTO t FROM auth.users
   WHERE id IN ('11111111-1111-1111-1111-c1ec0de00001', '22222222-2222-2222-2222-aaaaaaaa0001')
     AND confirmation_token = '' AND recovery_token = '' AND email_change_token_new = ''
     AND email_change_token_current = '' AND reauthentication_token = '' AND encrypted_password <> '';
  IF u <> 2 OR i <> 2 OR p <> 2 OR t <> 2 THEN
    RAISE EXCEPTION '① la prima posa non semina come prima: utenti %, identita'' %, profili %, token a posto % (attesi 2)', u, i, p, t;
  END IF;
  RAISE INFO '① la prima posa crea MyCity e il fattorino demo come prima';
END $$;

-- Un mese dopo: il negozio MyCity ha prodotti e un ordine, il fattorino demo una quadratura
SET LOCAL mycity.allow_profile_write = '1';
SET LOCAL mycity.allow_order_write   = '1';

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('d6020000-0000-0000-0000-000000000001', 'cliente-r06-semine@test.it', '{"role":"buyer"}');
UPDATE public.profiles SET is_approved = true, approval_status = 'approved'
 WHERE id = 'd6020000-0000-0000-0000-000000000001';

INSERT INTO public.products (id, name, price, seller_id, status, images, stock) VALUES
  ('d6020000-0000-0000-0000-0000000000a1', 'Lampada importata', 24.40,
   '11111111-1111-1111-1111-c1ec0de00001', 'available', '["lampada.jpg"]'::jsonb, 5),
  ('d6020000-0000-0000-0000-0000000000a2', 'Tazza importata', 20.00,
   '11111111-1111-1111-1111-c1ec0de00001', 'available', '["tazza.jpg"]'::jsonb, 3);

INSERT INTO public.orders (
  id, user_id, seller_id, rider_id, total_price, gross_total_cents, payment_method, payment_status,
  delivery_status, delivered_at, cash_confirmed_at, cash_collected_cents, pickup_in_store, payout_status,
  seller_payout_cents, rider_fee_cents,
  delivery_full_name, delivery_phone, delivery_address, delivery_city, delivery_zip
) VALUES (
  'd6020000-0000-0000-0000-0000000000b1', 'd6020000-0000-0000-0000-000000000001',
  '11111111-1111-1111-1111-c1ec0de00001', '22222222-2222-2222-2222-aaaaaaaa0001',
  44.40, 4440, 'cod', 'PAID',
  'DELIVERED', '2026-11-20 10:00+01', '2026-11-20 10:05+01', 4440, false, 'HELD',
  4140, 300,
  'Maria Rossi', '3331234567', 'Via Verdi 10', 'Piacenza', '29121'
);

INSERT INTO public.cod_reconciliations (rider_id, for_date, expected_cents, collected_cents, status)
VALUES ('22222222-2222-2222-2222-aaaaaaaa0001', '2026-11-20', 4440, 4440, 'OK');

RESET mycity.allow_order_write;

-- Qualcuno rilancia le semine «per sistemare il profilo»
\ir ../../../seeds/005_admin_and_rider.sql
\ir ../../../seeds/007_mycity_seller.sql

DO $$
DECLARE prodotti int; ordini int; quadrature int; utenti int; identita int; profili int;
BEGIN
  -- ② i prodotti restano del negozio MyCity
  SELECT count(*) INTO prodotti FROM public.products
   WHERE id IN ('d6020000-0000-0000-0000-0000000000a1', 'd6020000-0000-0000-0000-0000000000a2')
     AND seller_id = '11111111-1111-1111-1111-c1ec0de00001';
  IF prodotti <> 2 THEN
    RAISE EXCEPTION '② dopo il secondo giro delle semine % prodotti su 2 sono ancora del negozio MyCity', prodotti;
  END IF;
  RAISE INFO '② i prodotti restano del negozio MyCity';

  -- ③ l'ordine resta del negozio e del fattorino
  SELECT count(*) INTO ordini FROM public.orders
   WHERE id = 'd6020000-0000-0000-0000-0000000000b1'
     AND seller_id = '11111111-1111-1111-1111-c1ec0de00001'
     AND rider_id  = '22222222-2222-2222-2222-aaaaaaaa0001';
  IF ordini <> 1 THEN
    RAISE EXCEPTION '③ dopo il secondo giro delle semine l''ordine da 44,40 € non e'' piu'' del negozio MyCity e del fattorino demo';
  END IF;
  RAISE INFO '③ l''ordine resta del negozio MyCity e del fattorino demo';

  -- ④ la quadratura dei contanti resta
  SELECT count(*) INTO quadrature FROM public.cod_reconciliations
   WHERE rider_id = '22222222-2222-2222-2222-aaaaaaaa0001' AND for_date = '2026-11-20' AND collected_cents = 4440;
  IF quadrature <> 1 THEN
    RAISE EXCEPTION '④ dopo il secondo giro delle semine la quadratura dei contanti del fattorino demo non c''e'' piu''';
  END IF;
  RAISE INFO '④ la quadratura dei contanti del fattorino resta';

  -- ⑤ niente doppioni, e i profili sono ancora quelli giusti
  SELECT count(*) INTO utenti FROM auth.users
   WHERE email IN ('mycity.import@mycity-system.local', 'rider.demo@piacenza-demo.local')
      OR id IN ('11111111-1111-1111-1111-c1ec0de00001', '22222222-2222-2222-2222-aaaaaaaa0001');
  SELECT count(*) INTO identita FROM auth.identities
   WHERE user_id IN ('11111111-1111-1111-1111-c1ec0de00001', '22222222-2222-2222-2222-aaaaaaaa0001');
  SELECT count(*) INTO profili FROM public.profiles
   WHERE (id = '11111111-1111-1111-1111-c1ec0de00001' AND role = 'seller' AND store_name = 'MyCity' AND is_approved)
      OR (id = '22222222-2222-2222-2222-aaaaaaaa0001' AND role = 'rider' AND is_approved);
  IF utenti <> 2 OR identita <> 2 OR profili <> 2 THEN
    RAISE EXCEPTION '⑤ dopo il secondo giro: utenti %, identita'' %, profili % (attesi 2, 2 e 2)', utenti, identita, profili;
  END IF;
  RAISE INFO '⑤ il secondo giro non doppia utenti ne'' identita''';
END $$;

ROLLBACK;
