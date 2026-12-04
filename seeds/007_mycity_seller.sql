-- Seed 007: negozio di sistema "MyCity"
--
-- Seller a cui l'admin assegna i prodotti importati dai marketplace esterni
-- (Amazon/eBay/…) quando non c'è un negozio reale di destinazione.
-- L'UUID combacia con MYCITY_SELLER_ID in lib/products/mycitySeller.ts.
--
-- Idempotente. Crea l'utente auth fittizio con tutti i campi token richiesti
-- (NULL fanno fallire GoTrue), come da pattern di seed 005. L'utente non fa mai
-- sign-in: serve solo a soddisfare la FK profiles.id -> auth.users.id.

DO $$
DECLARE
  mycity_uuid  uuid := '11111111-1111-1111-1111-c1ec0de00001';
  mycity_email text := 'mycity.import@mycity-system.local';
  pwd text := crypt('MyCitySystem2025!', gen_salt('bf'));
BEGIN
  -- 12/11/2026 (R12-009) — La semina scrive con la stessa chiave delle prove SQL
  -- (tests/sql/harness): il guardiano dei profili (119) lascia l'approvazione solo
  -- allo staff, e qui chi scrive è la semina, non un utente. Vale per questa transazione.
  PERFORM set_config('mycity.allow_profile_write', '1', true);
  ----------------------------------------------------------------
  -- 1) Niente cancellazioni: si crea solo quello che manca.
  --    4/12/2026 (R06) — Prima qui si cancellava l'utente per ricrearlo, e la cancellazione
  --    si portava via il profilo, staccava dal negozio MyCity i suoi prodotti e i suoi ordini
  --    (seller_id SET NULL). La mail di sistema in mano a un altro utente si guarda a mano.
  ----------------------------------------------------------------
  IF EXISTS (SELECT 1 FROM auth.users WHERE email = mycity_email AND id <> mycity_uuid) THEN
    RAISE EXCEPTION 'Semina 007: % e'' di un altro utente, non di %: controlla a mano (la semina non cancella)',
      mycity_email, mycity_uuid;
  END IF;

  ----------------------------------------------------------------
  -- 2) Utente auth fittizio con tutti i campi richiesti (se manca)
  ----------------------------------------------------------------
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at,
    invited_at,
    confirmation_token, confirmation_sent_at,
    recovery_token,     recovery_sent_at,
    email_change_token_new, email_change, email_change_sent_at,
    last_sign_in_at,
    raw_app_meta_data, raw_user_meta_data,
    is_super_admin,
    created_at, updated_at,
    phone, phone_confirmed_at, phone_change, phone_change_token, phone_change_sent_at,
    email_change_token_current, email_change_confirm_status,
    banned_until,
    reauthentication_token, reauthentication_sent_at,
    is_sso_user
  ) VALUES (
    '00000000-0000-0000-0000-000000000000',
    mycity_uuid,
    'authenticated',
    'authenticated',
    mycity_email,
    pwd,
    now(),
    NULL,
    '', NULL,
    '', NULL,
    '', '', NULL,
    NULL,
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"role":"seller"}'::jsonb,
    false,
    now(), now(),
    NULL, NULL, '', '', NULL,
    '', 0,
    NULL,
    '', NULL,
    false
  )
  ON CONFLICT (id) DO NOTHING;

  -- Identita' auth (richiesta dalle versioni recenti di GoTrue), se manca
  INSERT INTO auth.identities (
    id, provider_id, user_id, identity_data, provider,
    last_sign_in_at, created_at, updated_at
  ) SELECT
    gen_random_uuid(),
    mycity_uuid::text,
    mycity_uuid,
    jsonb_build_object('sub', mycity_uuid::text, 'email', mycity_email, 'email_verified', true, 'phone_verified', false),
    'email',
    now(), now(), now()
  WHERE NOT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = mycity_uuid AND provider = 'email')
  ON CONFLICT DO NOTHING;

  ----------------------------------------------------------------
  -- 3) Profilo seller "MyCity" (approvato, visibile come negozio)
  ----------------------------------------------------------------
  INSERT INTO public.profiles (id, role, is_approved, approval_status, store_name, offers_express)
  VALUES (mycity_uuid, 'seller', true, 'approved', 'MyCity', false)
  ON CONFLICT (id) DO UPDATE
    SET role           = 'seller',
        is_approved    = true,
        approval_status = 'approved',
        store_name     = 'MyCity',
        offers_express = COALESCE(public.profiles.offers_express, false);
END $$;

-- 24/11/2026 (migrazione 709, modalità demo) — I negozi della semina sono «già online»: senza questa
-- riga sarebbero in demo (nessun abbonamento ai servizi) e non si vedrebbero sul marketplace di prova.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'visibile_senza_abbonamento') THEN
    PERFORM set_config('mycity.allow_profile_write', '1', true);
    UPDATE public.profiles SET visibile_senza_abbonamento = true WHERE id = '11111111-1111-1111-1111-c1ec0de00001';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
