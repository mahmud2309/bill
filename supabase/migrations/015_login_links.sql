-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 015 - DIRECT LOGIN LINKS & INSTANT ACCOUNT SWITCHING
-- 1. Secure token vault table (public.user_access_links)
-- 2. SuperAdmin -> Tenant Admin Login Link RPC
-- 3. Company Admin -> Employee Profile Login Link RPC
-- 4. 1-Click Multi-level Session Switching & Return Handshake
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. SECURE TOKEN VAULT TABLE ──────────────────────────────────────────────────
create table if not exists public.user_access_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  login_token text unique not null,
  auth_secret text,
  temp_secret text,
  saved_password_hash text,
  default_redirect text not null default '/dashboard',
  updated_at timestamptz not null default now()
);

alter table public.user_access_links enable row level security;
-- No direct select/update/delete policies for client users: all operations handled via SECURITY DEFINER RPCs

-- 1.1 Trigger to ensure auth.users string columns are NEVER null (prevents GoTrue 500 error)
create or replace function public.clean_auth_user_tokens()
returns trigger language plpgsql security definer as $$
begin
  new.confirmation_token := coalesce(new.confirmation_token, '');
  new.recovery_token := coalesce(new.recovery_token, '');
  new.email_change_token_new := coalesce(new.email_change_token_new, '');
  new.email_change_token_current := coalesce(new.email_change_token_current, '');
  new.email_change := coalesce(new.email_change, '');
  new.phone_change := coalesce(new.phone_change, '');
  new.phone_change_token := coalesce(new.phone_change_token, '');
  new.reauthentication_token := coalesce(new.reauthentication_token, '');
  return new;
end;
$$;

drop trigger if exists ensure_auth_user_tokens on auth.users;
create trigger ensure_auth_user_tokens
before insert or update on auth.users
for each row execute function public.clean_auth_user_tokens();

-- 1.2 One-time repair for any existing users
update auth.users
set 
  confirmation_token = coalesce(confirmation_token, ''),
  recovery_token = coalesce(recovery_token, ''),
  email_change_token_new = coalesce(email_change_token_new, ''),
  email_change_token_current = coalesce(email_change_token_current, ''),
  email_change = coalesce(email_change, ''),
  phone_change = coalesce(phone_change, ''),
  phone_change_token = coalesce(phone_change_token, ''),
  reauthentication_token = coalesce(reauthentication_token, '');

-- Ensure matching auth.identities
insert into auth.identities (
  id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
)
select 
  gen_random_uuid(),
  id,
  jsonb_build_object('sub', id::text, 'email', email),
  'email',
  id::text,
  now(),
  now(),
  now()
from auth.users
where id not in (select user_id from auth.identities where provider = 'email')
on conflict do nothing;

update auth.identities
set provider_id = user_id::text
where provider = 'email' and provider_id != user_id::text;

-- 1.3 Ensure SuperAdmin accounts belong strictly to the platform and never to a tenant company
update public.profiles
set org_id = null
where is_super_admin = true;

create or replace function public.promote_super_admin(p_email text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.profiles
  set is_super_admin = true,
      org_id = null
  where lower(email) = lower(trim(p_email));
end;
$$;

-- Helper to generate unique link tokens
create or replace function public.gen_login_token()
returns text language sql stable as $$
  select 'lnk_' || encode(extensions.gen_random_bytes(20), 'hex');
$$;

-- Internal helper to get or create a valid login token for a user
create or replace function public.get_or_create_login_link(
  p_target_user_id uuid,
  p_default_redirect text default '/dashboard'
)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_token text;
begin
  select login_token into v_token
  from public.user_access_links
  where user_id = p_target_user_id;

  if v_token is not null then
    update public.user_access_links
    set default_redirect = coalesce(p_default_redirect, default_redirect),
        updated_at = now()
    where user_id = p_target_user_id;
    return v_token;
  end if;

  v_token := public.gen_login_token();
  insert into public.user_access_links (user_id, login_token, default_redirect, updated_at)
  values (p_target_user_id, v_token, coalesce(p_default_redirect, '/dashboard'), now())
  on conflict (user_id) do update set
    login_token = excluded.login_token,
    default_redirect = coalesce(p_default_redirect, public.user_access_links.default_redirect),
    updated_at = now();

  return v_token;
end;
$$;

-- 2. SUPERADMIN -> TENANT ADMIN LOGIN LINK RPC ────────────────────────────────
create or replace function public.super_get_tenant_admin_link(p_org_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_admin record;
  v_token text;
  v_slug text;
begin
  if not public.is_super_admin() then
    raise exception 'Access denied: Super Admin only';
  end if;

  select slug into v_slug from public.organizations where id = p_org_id;

  select p.id, p.email, p.employee_name
  into v_admin
  from public.profiles p
  where p.org_id = p_org_id and p.role = 'admin' and p.is_active = true
  order by p.created_at asc
  limit 1;

  if v_admin.id is null then
    select p.id, p.email, p.employee_name
    into v_admin
    from public.profiles p
    where p.org_id = p_org_id and p.is_active = true
    order by p.created_at asc
    limit 1;
  end if;

  if v_admin.id is null then
    raise exception 'No active admin or member found for this workspace';
  end if;

  v_token := public.get_or_create_login_link(v_admin.id, '/dashboard');

  return jsonb_build_object(
    'token', v_token,
    'admin_id', v_admin.id,
    'admin_email', v_admin.email,
    'admin_name', coalesce(v_admin.employee_name, 'Company Admin'),
    'company_slug', v_slug
  );
end;
$$;

-- 3. COMPANY ADMIN -> EMPLOYEE LOGIN LINK RPC ──────────────────────────────────
create or replace function public.admin_get_user_login_link(
  p_user_id uuid,
  p_redirect text default '/profile'
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_target record;
  v_token text;
begin
  if not (public.is_admin() or public.is_super_admin()) then
    raise exception 'Access denied: Admin only';
  end if;

  select p.id, p.email, p.employee_name, p.role, p.org_id
  into v_target
  from public.profiles p
  where p.id = p_user_id;

  if v_target.id is null then
    raise exception 'User not found';
  end if;

  if not public.is_super_admin() then
    if v_target.org_id is distinct from public.my_org() then
      raise exception 'Member not in your organization';
    end if;
  end if;

  v_token := public.get_or_create_login_link(p_user_id, coalesce(p_redirect, '/profile'));

  return jsonb_build_object(
    'token', v_token,
    'user_id', v_target.id,
    'email', v_target.email,
    'employee_name', coalesce(v_target.employee_name, 'Employee'),
    'role', v_target.role
  );
end;
$$;

-- 4. CREATE SELF RETURN LINK BEFORE SWITCHING ─────────────────────────────────
create or replace function public.create_self_return_link(p_redirect text default '/platform')
returns text language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not signed in';
  end if;

  return public.get_or_create_login_link(v_uid, coalesce(p_redirect, '/dashboard'));
end;
$$;

-- 5. CONSUME LOGIN LINK (AUTHENTICATE HANDSHAKE) ──────────────────────────────
create or replace function public.consume_login_link(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_link record;
  v_temp_secret text;
begin
  if length(coalesce(trim(p_token), '')) < 8 then
    raise exception 'Invalid login token';
  end if;

  select l.*, u.email as auth_email, u.encrypted_password as current_hash
  into v_link
  from public.user_access_links l
  join auth.users u on u.id = l.user_id
  where l.login_token = trim(p_token);

  if v_link.user_id is null then
    raise exception 'Login link expired or invalid';
  end if;

  -- If auth_secret is stored and valid
  if v_link.auth_secret is not null and length(v_link.auth_secret) >= 6 then
    return jsonb_build_object(
      'email', v_link.auth_email,
      'secret', v_link.auth_secret,
      'redirect_to', coalesce(v_link.default_redirect, '/dashboard'),
      'restore_needed', false,
      'user_id', v_link.user_id
    );
  end if;

  -- Handshake for accounts without known auth_secret:
  -- Save current password hash, generate temp secret, set encrypted_password
  v_temp_secret := 'tmp_' || encode(extensions.gen_random_bytes(14), 'hex');
  update auth.users
  set encrypted_password = extensions.crypt(v_temp_secret, extensions.gen_salt('bf')),
      updated_at = now()
  where id = v_link.user_id;

  update public.user_access_links
  set temp_secret = v_temp_secret,
      saved_password_hash = v_link.current_hash,
      updated_at = now()
  where user_id = v_link.user_id;

  return jsonb_build_object(
    'email', v_link.auth_email,
    'secret', v_temp_secret,
    'redirect_to', coalesce(v_link.default_redirect, '/dashboard'),
    'restore_needed', true,
    'user_id', v_link.user_id
  );
end;
$$;

-- 6. FINALIZE LOGIN LINK (RESTORE ORIGINAL PASSWORD HASH) ──────────────────────
create or replace function public.finalize_login_link(p_token text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_link record;
begin
  select * into v_link
  from public.user_access_links
  where login_token = trim(p_token);

  if v_link.user_id is not null and v_link.saved_password_hash is not null then
    update auth.users
    set encrypted_password = v_link.saved_password_hash,
        updated_at = now()
    where id = v_link.user_id;

    update public.user_access_links
    set temp_secret = null,
        saved_password_hash = null,
        updated_at = now()
    where user_id = v_link.user_id;
  end if;
end;
$$;

-- 7. REFRESH SUPER_LIST_TENANTS WITH ADMIN INFO & TOKEN ────────────────────────
drop function if exists public.super_list_tenants();

create or replace function public.super_list_tenants()
returns table (
  id uuid,
  name text,
  slug text,
  address text,
  phone text,
  logo_url text,
  is_active boolean,
  created_at timestamptz,
  member_count bigint,
  claim_count bigint,
  admin_id uuid,
  admin_email text,
  admin_name text,
  admin_login_token text
) language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin() then
    raise exception 'Access denied: Super Admin only';
  end if;

  return query
  select
    o.id,
    o.name,
    o.slug,
    o.address,
    o.phone,
    o.logo_url,
    o.is_active,
    o.created_at,
    count(distinct p.id) as member_count,
    count(distinct c.id) as claim_count,
    adm.id as admin_id,
    adm.email as admin_email,
    adm.employee_name as admin_name,
    lnk.login_token as admin_login_token
  from public.organizations o
  left join public.profiles p on p.org_id = o.id
  left join public.claims c on c.org_id = o.id
  left join lateral (
    select p2.id, p2.email, p2.employee_name
    from public.profiles p2
    where p2.org_id = o.id and p2.role = 'admin' and p2.is_active = true
    order by p2.created_at asc
    limit 1
  ) adm on true
  left join public.user_access_links lnk on lnk.user_id = adm.id
  group by o.id, o.name, o.slug, o.address, o.phone, o.logo_url, o.is_active, o.created_at, adm.id, adm.email, adm.employee_name, lnk.login_token
  order by o.created_at desc;
end;
$$;

-- 8. HOOK INTO CREATION & RESET FUNCTIONS ──────────────────────────────────────
-- Update super_create_tenant to save auth_secret & token
drop function if exists public.super_create_tenant(text, text, text, text, text, text, text);

create or replace function public.super_create_tenant(
  p_company_name text,
  p_slug text,
  p_address text default null,
  p_phone text default null,
  p_admin_name text default null,
  p_admin_email text default null,
  p_admin_password text default null
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_org_id uuid;
  v_user_id uuid;
  v_clean_slug text;
  v_clean_email text;
  v_token text;
begin
  if not public.is_super_admin() then
    raise exception 'Access denied: Super Admin only';
  end if;

  if length(trim(coalesce(p_company_name, ''))) < 2 then
    raise exception 'Company name must be at least 2 characters';
  end if;

  v_clean_slug := lower(trim(coalesce(p_slug, '')));
  v_clean_slug := regexp_replace(v_clean_slug, '[^a-z0-9\-]+', '-', 'g');
  v_clean_slug := regexp_replace(v_clean_slug, '^-+|-+$', '', 'g');

  if length(v_clean_slug) < 2 then
    raise exception 'A valid URL slug is required (e.g. "meghna-group")';
  end if;

  if exists (select 1 from public.organizations where lower(slug) = v_clean_slug) then
    raise exception 'Organization with slug "%" already exists', v_clean_slug;
  end if;

  v_clean_email := lower(trim(coalesce(p_admin_email, '')));
  if v_clean_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Valid admin email is required';
  end if;

  if length(coalesce(p_admin_password, '')) < 6 then
    raise exception 'Admin password must be at least 6 characters';
  end if;

  if exists (select 1 from auth.users where lower(email) = v_clean_email) then
    raise exception 'An account with email "%" already exists', v_clean_email;
  end if;

  -- 1. Create Organization
  insert into public.organizations (name, slug, address, phone, created_by, is_active)
  values (trim(p_company_name), v_clean_slug, trim(p_address), trim(p_phone), auth.uid(), true)
  returning id into v_org_id;

  -- 2. Seed default starter TA/DA policy for Bangladesh
  insert into public.travel_policies (
    org_id, name, trip_type, breakfast_cap, lunch_cap, dinner_cap,
    per_diem_cap, hotel_cap, per_km_rate, max_claim_total, active
  ) values (
    v_org_id, 'Standard Bangladesh TA/DA', 'outstation',
    150, 350, 450, 950, 2500, 15, 50000, true
  );

  -- 3. Create Admin User in auth.users
  v_user_id := gen_random_uuid();
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
    email_change, email_change_token_new, email_change_token_current, phone_change, phone_change_token, reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000',
    v_user_id,
    'authenticated',
    'authenticated',
    v_clean_email,
    extensions.crypt(p_admin_password, extensions.gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('employee_name', coalesce(trim(p_admin_name), 'Company Admin')),
    now(),
    now(),
    '', '', '', '', '', '', '', ''
  );

  -- Link auth.identities
  begin
    if exists (select 1 from information_schema.tables where table_schema = 'auth' and table_name = 'identities') then
      insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
      values (
        gen_random_uuid(),
        v_user_id,
        jsonb_build_object('sub', v_user_id::text, 'email', v_clean_email),
        'email',
        v_user_id::text,
        now(),
        now(),
        now()
      ) on conflict do nothing;
    end if;
  exception when others then
    null;
  end;

  -- 4. Create Profile
  perform set_config('billflow.bypass', 'on', true);
  insert into public.profiles (
    id, email, employee_name, role, org_id, is_active,
    permissions
  ) values (
    v_user_id,
    v_clean_email,
    coalesce(trim(p_admin_name), 'Company Admin'),
    'admin',
    v_org_id,
    true,
    jsonb_build_object(
      'can_create_bill', false,
      'can_approve_bill', true,
      'can_disburse_payment', true,
      'can_manage_advances', true,
      'can_view_analytics', true,
      'can_manage_policies', true
    )
  )
  on conflict (id) do update set
    org_id = v_org_id,
    role = 'admin',
    employee_name = coalesce(trim(p_admin_name), 'Company Admin'),
    is_active = true,
    permissions = jsonb_build_object(
      'can_create_bill', false,
      'can_approve_bill', true,
      'can_disburse_payment', true,
      'can_manage_advances', true,
      'can_view_analytics', true,
      'can_manage_policies', true
    );
  perform set_config('billflow.bypass', 'off', true);

  -- 5. Create user_access_links token
  v_token := public.gen_login_token();
  insert into public.user_access_links (user_id, login_token, auth_secret, default_redirect)
  values (v_user_id, v_token, p_admin_password, '/dashboard')
  on conflict (user_id) do update set
    login_token = excluded.login_token,
    auth_secret = excluded.auth_secret,
    updated_at = now();

  return v_org_id;
end;
$$;

-- Update admin_create_user to save auth_secret & token
drop function if exists public.admin_create_user(text, text, text, text, text, text, text, text, text, text, uuid, text, jsonb);

create or replace function public.admin_create_user(
  p_email text,
  p_password text,
  p_name text,
  p_staff_id text default null,
  p_designation text default null,
  p_department text default null,
  p_phone text default null,
  p_mfs_provider text default 'cash',
  p_mfs_number text default null,
  p_role text default 'user',
  p_manager_id uuid default null,
  p_grade text default null,
  p_permissions jsonb default null
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_org_id uuid;
  v_user_id uuid;
  v_clean_email text;
  v_perms jsonb;
  v_token text;
begin
  if not (public.is_admin() or public.is_super_admin()) then
    raise exception 'Access denied: Only Company Admins can create user accounts';
  end if;

  v_org_id := public.my_org();
  if v_org_id is null and public.is_super_admin() then
    raise exception 'No active organization selected';
  end if;

  v_clean_email := lower(trim(coalesce(p_email, '')));
  if v_clean_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Valid email address is required';
  end if;

  if length(coalesce(p_password, '')) < 6 then
    raise exception 'Password must be at least 6 characters';
  end if;

  if exists (select 1 from auth.users where lower(email) = v_clean_email) then
    raise exception 'An account with email "%" already exists', v_clean_email;
  end if;

  if p_role not in ('user', 'manager', 'finance', 'admin') then
    raise exception 'Invalid role "%"', p_role;
  end if;

  -- Compute initial permissions
  if p_role = 'admin' then
    v_perms := jsonb_build_object(
      'can_create_bill', false,
      'can_approve_bill', true,
      'can_disburse_payment', true,
      'can_manage_advances', true,
      'can_view_analytics', true,
      'can_manage_policies', true
    );
  else
    v_perms := coalesce(p_permissions, jsonb_build_object(
      'can_create_bill', true,
      'can_approve_bill', p_role in ('manager', 'finance'),
      'can_disburse_payment', p_role = 'finance',
      'can_manage_advances', p_role = 'finance',
      'can_view_analytics', p_role = 'finance',
      'can_manage_policies', p_role = 'finance'
    ));
  end if;

  v_user_id := gen_random_uuid();
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
    email_change, email_change_token_new, email_change_token_current, phone_change, phone_change_token, reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000',
    v_user_id,
    'authenticated',
    'authenticated',
    v_clean_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object(
      'employee_name', trim(coalesce(p_name, '')),
      'employee_id', trim(coalesce(p_staff_id, '')),
      'designation', trim(coalesce(p_designation, '')),
      'department', trim(coalesce(p_department, ''))
    ),
    now(),
    now(),
    '', '', '', '', '', '', '', ''
  );

  -- Link auth.identities
  begin
    if exists (select 1 from information_schema.tables where table_schema = 'auth' and table_name = 'identities') then
      insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
      values (
        gen_random_uuid(),
        v_user_id,
        jsonb_build_object('sub', v_user_id::text, 'email', v_clean_email),
        'email',
        v_user_id::text,
        now(),
        now(),
        now()
      ) on conflict do nothing;
    end if;
  exception when others then
    null;
  end;

  -- Insert profile
  perform set_config('billflow.bypass', 'on', true);
  insert into public.profiles (
    id, email, employee_name, role, org_id, is_active,
    employee_id, designation, department, phone,
    mfs_provider, mfs_number, manager_id, grade, permissions
  ) values (
    v_user_id,
    v_clean_email,
    trim(coalesce(p_name, 'Employee')),
    p_role,
    v_org_id,
    true,
    nullif(trim(coalesce(p_staff_id, '')), ''),
    nullif(trim(coalesce(p_designation, '')), ''),
    nullif(trim(coalesce(p_department, '')), ''),
    nullif(trim(coalesce(p_phone, '')), ''),
    coalesce(p_mfs_provider, 'cash'),
    nullif(trim(coalesce(p_mfs_number, '')), ''),
    p_manager_id,
    nullif(trim(coalesce(p_grade, '')), ''),
    v_perms
  );
  perform set_config('billflow.bypass', 'off', true);

  -- Create user_access_links token
  v_token := public.gen_login_token();
  insert into public.user_access_links (user_id, login_token, auth_secret, default_redirect)
  values (v_user_id, v_token, p_password, '/profile')
  on conflict (user_id) do update set
    login_token = excluded.login_token,
    auth_secret = excluded.auth_secret,
    updated_at = now();

  return v_user_id;
end;
$$;

-- Update admin_reset_user_password to update auth_secret & token
drop function if exists public.admin_reset_user_password(uuid, text);

create or replace function public.admin_reset_user_password(
  p_user_id uuid,
  p_new_password text
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_token text;
begin
  if not (public.is_admin() or public.is_super_admin()) then
    raise exception 'Access denied: Admin only';
  end if;

  if not public.is_super_admin() then
    if (select org_id from public.profiles where id = p_user_id) is distinct from public.my_org() then
      raise exception 'Member not in your organization';
    end if;
  end if;

  if length(coalesce(p_new_password, '')) < 6 then
    raise exception 'Password must be at least 6 characters';
  end if;

  update auth.users
  set encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf')),
      updated_at = now()
  where id = p_user_id;

  v_token := public.gen_login_token();
  insert into public.user_access_links (user_id, login_token, auth_secret, default_redirect)
  values (p_user_id, v_token, p_new_password, '/profile')
  on conflict (user_id) do update set
    login_token = excluded.login_token,
    auth_secret = excluded.auth_secret,
    updated_at = now();
end;
$$;

-- 9. PERMISSIONS & GRANTS ──────────────────────────────────────────────────────
grant execute on function public.super_get_tenant_admin_link(uuid) to authenticated;
grant execute on function public.admin_get_user_login_link(uuid, text) to authenticated;
grant execute on function public.create_self_return_link(text) to authenticated;
grant execute on function public.consume_login_link(text) to anon, authenticated;
grant execute on function public.finalize_login_link(text) to anon, authenticated;
grant execute on function public.super_list_tenants() to authenticated;
