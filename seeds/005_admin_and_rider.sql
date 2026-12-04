-- Seed 005: promuove il titolare del marketplace ad admin + crea un rider demo
--
-- Idempotente: crea solo quello che manca e non cancella niente (4/12/2026, R06: prima cancellava
-- il rider demo per ricrearlo, e con lui le sue quadrature dei contanti e il fattorino dei suoi ordini).
--
-- 26/11/2026 — L'email del titolare non sta piu' nel codice (il deposito e' pubblico):
-- la semina la legge dall'impostazione mycity.email_titolare. Senza, il rider demo
-- nasce lo stesso e nessuno viene promosso. Per esempio:
--   psql "$DATABASE_URL" -c "SET mycity.email_titolare = '<email del titolare>'" -f seeds/005_admin_and_rider.sql
-- Nell'editor SQL di Supabase: la stessa riga SET ...; in cima, poi il file.

DO $$
DECLARE
  rider_uuid    uuid := '22222222-2222-2222-2222-aaaaaaaa0001';
  rider_email   text := 'rider.demo@piacenza-demo.local';
  pwd text := crypt('PiacenzaDemo2025!', gen_salt('bf'));
  email_titolare text := nullif(current_setting('mycity.email_titolare', true), '');
BEGIN
  -- 12/11/2026 (R12-009) — La semina scrive con la stessa chiave delle prove SQL
  -- (tests/sql/harness): il guardiano dei profili (119) lascia l'approvazione solo
  -- allo staff, e qui chi scrive è la semina, non un utente. Vale per questa transazione.
  PERFORM set_config('mycity.allow_profile_write', '1', true);
  ----------------------------------------------------------------
  -- 1) Promuovi il proprietario del marketplace ad admin
  ----------------------------------------------------------------
  IF email_titolare IS NULL THEN
    RAISE NOTICE 'Semina 005: mycity.email_titolare non impostata, nessuno promosso ad admin';
  ELSE
    UPDATE public.profiles
    SET role = 'admin', is_approved = true, approval_status = 'approved'
    WHERE id = (SELECT id FROM auth.users WHERE email = email_titolare);
  END IF;

  ----------------------------------------------------------------
  -- 2) Niente cancellazioni: cancellare il rider demo si portava via le sue quadrature
  --    dei contanti (cod_reconciliations CASCADE) e lo staccava dai suoi ordini (SET NULL).
  --    I token NULL di un rider gia' presente li ripara il punto 5. La mail in mano a un
  --    altro utente si guarda a mano.
  ----------------------------------------------------------------
  IF EXISTS (SELECT 1 FROM auth.users WHERE email = rider_email AND id <> rider_uuid) THEN
    RAISE EXCEPTION 'Semina 005: % e'' di un altro utente, non di %: controlla a mano (la semina non cancella)',
      rider_email, rider_uuid;
  END IF;

  ----------------------------------------------------------------
  -- 3) Crea il rider demo con tutti i campi auth richiesti (se manca)
  --    (token NULL fanno fallire il sign-in con "Database error querying schema")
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
    rider_uuid,
    'authenticated',
    'authenticated',
    rider_email,
    pwd,
    now(),
    NULL,
    '', NULL,
    '', NULL,
    '', '', NULL,
    NULL,
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"role":"rider"}'::jsonb,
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
    rider_uuid::text,
    rider_uuid,
    jsonb_build_object('sub', rider_uuid::text, 'email', rider_email, 'email_verified', true, 'phone_verified', false),
    'email',
    now(), now(), now()
  WHERE NOT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = rider_uuid AND provider = 'email')
  ON CONFLICT DO NOTHING;

  ----------------------------------------------------------------
  -- 4) Profilo del rider (in caso il trigger non l'abbia creato bene)
  ----------------------------------------------------------------
  INSERT INTO public.profiles (id, role, is_approved, approval_status, full_name, phone)
  VALUES (rider_uuid, 'rider', true, 'approved', 'Marco Bianchi', '3331234567')
  ON CONFLICT (id) DO UPDATE
    SET role = 'rider',
        is_approved = true,
        approval_status = 'approved',
        full_name = COALESCE(public.profiles.full_name, 'Marco Bianchi'),
        phone     = COALESCE(public.profiles.phone,     '3331234567');

  ----------------------------------------------------------------
  -- 5) Repair: aggiungi auth.identities mancanti per tutti i demo sellers
  --    (seed 001 li ha creati senza identities, GoTrue le richiede)
  ----------------------------------------------------------------
  INSERT INTO auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  SELECT
    gen_random_uuid(),
    u.id::text,
    u.id,
    jsonb_build_object(
      'sub', u.id::text,
      'email', u.email,
      'email_verified', true,
      'phone_verified', false
    ),
    'email',
    now(), now(), now()
  FROM auth.users u
  WHERE u.email LIKE '%@piacenza-demo.local'
    AND NOT EXISTS (
      SELECT 1 FROM auth.identities i
      WHERE i.user_id = u.id AND i.provider = 'email'
    );

  -- Aggiorna anche i campi token che potrebbero essere NULL nei seller demo
  UPDATE auth.users
  SET confirmation_token         = COALESCE(confirmation_token,         ''),
      recovery_token             = COALESCE(recovery_token,             ''),
      email_change_token_new     = COALESCE(email_change_token_new,     ''),
      email_change_token_current = COALESCE(email_change_token_current, ''),
      email_change               = COALESCE(email_change,               ''),
      phone_change               = COALESCE(phone_change,               ''),
      phone_change_token         = COALESCE(phone_change_token,         ''),
      reauthentication_token     = COALESCE(reauthentication_token,     ''),
      email_change_confirm_status = COALESCE(email_change_confirm_status, 0)
  WHERE email LIKE '%@piacenza-demo.local';
END $$;

NOTIFY pgrst, 'reload schema';
