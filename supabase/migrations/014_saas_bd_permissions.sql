-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 014 — SAAS MULTI-TENANCY, GRANULAR PERMISSIONS, ADMIN RESTRICTIONS & BD WORKPLACE
-- 1. SaaS Workspace Management (Super Admin provisioning, slugs, suspension)
-- 2. Direct Account Creation & Password Reset by Company Admin
-- 3. Granular Permission Checkboxes per user
-- 4. Strict "Admin Cannot Create Any Bill" enforcement in RLS + Triggers
-- 5. Bangladesh MFS / Payment Disbursement Tracking & Dynamic Voucher Branding
-- ─────────────────────────────────────────────────────────────────────────────

create extension if not exists pgcrypto;

-- 1. ORGANIZATIONS SAAS & BRANDING COLUMNS ─────────────────────────────────────
alter table public.organizations
  add column if not exists slug text unique,
  add column if not exists address text,
  add column if not exists phone text,
  add column if not exists logo_url text,
  add column if not exists voucher_header text default 'Traveling Allowance',
  add column if not exists footer_note text default 'System Verified & Formatted Document',
  add column if not exists sig_prepared_title text default 'Prepared By',
  add column if not exists sig_checked_title text default 'Checked By',
  add column if not exists sig_verified_title text default 'Verified By',
  add column if not exists sig_approved_title text default 'Approved By',
  add column if not exists is_active boolean not null default true,
  add column if not exists enabled_modules jsonb not null default '{"travel_requests": true, "advances": true, "mileage": true}'::jsonb;

create index if not exists organizations_slug_idx on public.organizations (slug);

-- 2. PROFILES PERMISSIONS & BANGLADESH MFS FIELDS ──────────────────────────────
alter table public.profiles
  add column if not exists is_super_admin boolean not null default false,
  add column if not exists is_active boolean not null default true,
  add column if not exists phone text,
  add column if not exists mfs_provider text default 'cash',
  add column if not exists mfs_number text,
  add column if not exists permissions jsonb not null default '{
    "can_create_bill": true,
    "can_approve_bill": false,
    "can_disburse_payment": false,
    "can_manage_advances": false,
    "can_view_analytics": false,
    "can_manage_policies": false
  }'::jsonb;

-- Ensure default organization has a slug if null
update public.organizations
set slug = 'default'
where slug is null and name = 'Default Organization';

-- 3. CLAIMS PAYMENT & DISBURSEMENT TRACKING ────────────────────────────────────
alter table public.claims
  add column if not exists payment_method text,
  add column if not exists payment_reference text,
  add column if not exists paid_at timestamptz,
  add column if not exists paid_by uuid references public.profiles(id) on delete set null;

-- 4. SUPER ADMIN HELPERS ───────────────────────────────────────────────────────
create or replace function public.is_super_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_super_admin from public.profiles where id = auth.uid()), false);
$$;

create or replace function public.promote_super_admin(p_email text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.profiles
  set is_super_admin = true
  where lower(email) = lower(trim(p_email));
end;
$$;

-- 5. CAN CREATE BILL CHECK & STRICT ADMIN RESTRICTION ─────────────────────────
create or replace function public.can_create_bill()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.profiles p
    join public.organizations o on o.id = p.org_id
    where p.id = auth.uid()
      and p.is_active = true
      and o.is_active = true
      and p.role <> 'admin'
      and coalesce((p.permissions->>'can_create_bill')::boolean, true) = true
  );
$$;

-- Trigger to enforce Admin / unauthorized users never create claims or travel requests
create or replace function public.enforce_no_admin_bills()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  usr_role text;
  allowed boolean;
begin
  select role, coalesce((permissions->>'can_create_bill')::boolean, true)
    into usr_role, allowed
    from public.profiles
   where id = new.user_id;

  if usr_role = 'admin' or allowed = false then
    raise exception 'Company Admins and users without bill creation permission cannot submit claims or travel requests';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_prevent_admin_claim on public.claims;
create trigger trg_prevent_admin_claim
  before insert on public.claims
  for each row execute function public.enforce_no_admin_bills();

drop trigger if exists trg_prevent_admin_request on public.travel_requests;
create trigger trg_prevent_admin_request
  before insert on public.travel_requests
  for each row execute function public.enforce_no_admin_bills();

-- Update RLS for Claims insertion
drop policy if exists "Users can insert their own claims" on public.claims;
create policy "Users can insert their own claims" on public.claims
  for insert with check (auth.uid() = user_id and status = 'pending' and public.can_create_bill());

-- Update RLS for Travel Requests insertion
drop policy if exists "TR: create own" on public.travel_requests;
create policy "TR: create own" on public.travel_requests
  for insert with check (user_id = auth.uid() and public.my_org() is not null and public.can_create_bill());

-- Trigger to guarantee admin role always has can_create_bill = false
create or replace function public.sync_profile_admin_permissions()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role = 'admin' then
    new.permissions := jsonb_set(coalesce(new.permissions, '{}'::jsonb), '{can_create_bill}', 'false'::jsonb);
    new.permissions := jsonb_set(new.permissions, '{can_approve_bill}', 'true'::jsonb);
    new.permissions := jsonb_set(new.permissions, '{can_disburse_payment}', 'true'::jsonb);
    new.permissions := jsonb_set(new.permissions, '{can_manage_advances}', 'true'::jsonb);
    new.permissions := jsonb_set(new.permissions, '{can_view_analytics}', 'true'::jsonb);
    new.permissions := jsonb_set(new.permissions, '{can_manage_policies}', 'true'::jsonb);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sync_profile_admin_permissions on public.profiles;
create trigger trg_sync_profile_admin_permissions
  before insert or update on public.profiles
  for each row execute function public.sync_profile_admin_permissions();

-- 6. PUBLIC WORKSPACE INFO RPC ────────────────────────────────────────────────
create or replace function public.get_org_public_info(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', id,
    'name', name,
    'slug', slug,
    'logo_url', logo_url,
    'voucher_header', voucher_header,
    'is_active', is_active
  )
  from public.organizations
  where lower(slug) = lower(trim(p_slug))
  limit 1;
$$;

revoke all on function public.get_org_public_info(text) from public;
grant execute on function public.get_org_public_info(text) to anon, authenticated;

-- 7. SUPER ADMIN: TENANT MANAGEMENT RPCs ───────────────────────────────────────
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
begin
  if not public.is_super_admin() then
    raise exception 'Access denied: Super Admin only';
  end if;

  if length(trim(coalesce(p_company_name, ''))) < 2 then
    raise exception 'Company name is required (min 2 characters)';
  end if;

  v_clean_slug := lower(regexp_replace(trim(coalesce(p_slug, '')), '[^a-zA-Z0-9_-]', '-', 'g'));
  if length(v_clean_slug) < 2 then
    raise exception 'Valid company URL slug is required';
  end if;

  if exists (select 1 from public.organizations where lower(slug) = v_clean_slug) then
    raise exception 'Workspace URL slug "%" is already taken', v_clean_slug;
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
    org_id, name, trip_type, max_breakfast, max_lunch, max_dinner,
    max_per_diem, max_hotel_night, per_km_rate, max_total_claim, active
  ) values (
    v_org_id, 'Standard Bangladesh TA/DA', 'outstation',
    150, 350, 450, 950, 2500, 15, 50000, true
  );

  -- 3. Create Admin User in auth.users
  v_user_id := gen_random_uuid();
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token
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
    '',
    ''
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
        v_clean_email,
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

  return v_org_id;
end;
$$;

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
  claim_count bigint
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
    count(distinct c.id) as claim_count
  from public.organizations o
  left join public.profiles p on p.org_id = o.id
  left join public.claims c on c.org_id = o.id
  group by o.id
  order by o.created_at desc;
end;
$$;

create or replace function public.super_toggle_tenant(p_org_id uuid, p_is_active boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin() then
    raise exception 'Access denied: Super Admin only';
  end if;

  update public.organizations
  set is_active = p_is_active
  where id = p_org_id;
end;
$$;

-- 8. COMPANY ADMIN: DIRECT USER PROVISIONING & PERMISSION MANAGEMENT ────────────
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
    raise exception 'Invalid email address';
  end if;

  if length(coalesce(p_password, '')) < 6 then
    raise exception 'Password must be at least 6 characters';
  end if;

  if exists (select 1 from auth.users where lower(email) = v_clean_email) then
    raise exception 'An account with email "%" already exists', v_clean_email;
  end if;

  if p_manager_id is not null and (select org_id from public.profiles where id = p_manager_id) is distinct from v_org_id then
    raise exception 'Selected manager does not belong to your organization';
  end if;

  -- Default permissions based on role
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
    -- Non-admin role: preserve specified permissions
  end if;

  v_user_id := gen_random_uuid();
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token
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
    '',
    ''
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
        v_clean_email,
        now(),
        now(),
        now()
      ) on conflict do nothing;
    end if;
  exception when others then
    null;
  end;

  perform set_config('billflow.bypass', 'on', true);
  insert into public.profiles (
    id, email, employee_name, employee_id, designation, department,
    phone, mfs_provider, mfs_number, role, org_id, manager_id, grade,
    is_active, permissions
  ) values (
    v_user_id,
    v_clean_email,
    trim(coalesce(p_name, '')),
    trim(coalesce(p_staff_id, '')),
    trim(coalesce(p_designation, '')),
    trim(coalesce(p_department, '')),
    trim(coalesce(p_phone, '')),
    coalesce(p_mfs_provider, 'cash'),
    trim(coalesce(p_mfs_number, '')),
    p_role,
    v_org_id,
    p_manager_id,
    nullif(trim(coalesce(p_grade, '')), ''),
    true,
    v_perms
  )
  on conflict (id) do update set
    employee_name = trim(coalesce(p_name, '')),
    employee_id = trim(coalesce(p_staff_id, '')),
    designation = trim(coalesce(p_designation, '')),
    department = trim(coalesce(p_department, '')),
    phone = trim(coalesce(p_phone, '')),
    mfs_provider = coalesce(p_mfs_provider, 'cash'),
    mfs_number = trim(coalesce(p_mfs_number, '')),
    role = p_role,
    org_id = v_org_id,
    manager_id = p_manager_id,
    grade = nullif(trim(coalesce(p_grade, '')), ''),
    is_active = true,
    permissions = v_perms;
  perform set_config('billflow.bypass', 'off', true);

  return v_user_id;
end;
$$;

create or replace function public.admin_reset_user_password(
  p_user_id uuid,
  p_new_password text
)
returns void language plpgsql security definer set search_path = public as $$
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
end;
$$;

create or replace function public.update_member_permissions(
  p_user_id uuid,
  p_role text,
  p_manager_id uuid,
  p_grade text,
  p_permissions jsonb,
  p_is_active boolean,
  p_designation text default null,
  p_department text default null,
  p_phone text default null,
  p_mfs_provider text default null,
  p_mfs_number text default null
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_perms jsonb;
begin
  if not (public.is_admin() or public.is_super_admin()) then
    raise exception 'Access denied: Admin only';
  end if;

  if not public.is_super_admin() then
    if (select org_id from public.profiles where id = p_user_id) is distinct from public.my_org() then
      raise exception 'Member not in your organization';
    end if;
  end if;

  if p_manager_id is not null and (
    (select org_id from public.profiles where id = p_manager_id) is distinct from public.my_org()
    or p_manager_id = p_user_id
  ) then
    raise exception 'Invalid manager selected';
  end if;

  v_perms := coalesce(p_permissions, '{}'::jsonb);
  if p_role = 'admin' then
    v_perms := jsonb_set(v_perms, '{can_create_bill}', 'false'::jsonb);
  end if;

  perform set_config('billflow.bypass', 'on', true);
  update public.profiles
  set role = p_role,
      manager_id = p_manager_id,
      grade = nullif(trim(p_grade), ''),
      permissions = v_perms,
      is_active = coalesce(p_is_active, true),
      designation = coalesce(trim(p_designation), designation),
      department = coalesce(trim(p_department), department),
      phone = coalesce(trim(p_phone), phone),
      mfs_provider = coalesce(p_mfs_provider, mfs_provider),
      mfs_number = coalesce(trim(p_mfs_number), mfs_number),
      updated_at = now()
  where id = p_user_id;
  perform set_config('billflow.bypass', 'off', true);
end;
$$;

-- 9. PAYMENT DISBURSEMENT RPC ─────────────────────────────────────────────────
create or replace function public.mark_claim_paid(
  p_claim_id uuid,
  p_payment_method text default 'cash',
  p_payment_reference text default null
)
returns void language plpgsql security definer set search_path = public as $$
declare
  c public.claims%rowtype;
begin
  select * into c from public.claims where id = p_claim_id and org_id = public.my_org() for update;
  if not found then
    raise exception 'Claim not found';
  end if;

  if not (public.has_role(array['finance', 'admin']) or exists (
    select 1 from public.profiles where id = auth.uid() and (permissions->>'can_disburse_payment')::boolean = true
  )) then
    raise exception 'Access denied: Only Finance or Admins can mark claims as Paid';
  end if;

  update public.claims
  set status = 'paid',
      payment_method = p_payment_method,
      payment_reference = nullif(trim(p_payment_reference), ''),
      paid_at = now(),
      paid_by = auth.uid()
  where id = p_claim_id;

  -- Settle any linked cash advances
  update public.cash_advances
  set status = 'settled'
  where org_id = public.my_org()
    and user_id = c.user_id
    and status = 'outstanding'
    and amount <= c.advance_bill;
end;
$$;

-- 10. UPDATE ORG BRANDING & MODULE SETTINGS RPC ────────────────────────────────
create or replace function public.update_org_branding(
  p_name text,
  p_slug text,
  p_address text,
  p_phone text,
  p_logo_url text,
  p_voucher_header text,
  p_footer_note text,
  p_sig_prepared text,
  p_sig_checked text,
  p_sig_verified text,
  p_sig_approved text,
  p_enabled_modules jsonb,
  p_require_manager boolean,
  p_finance_min numeric
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_slug text;
begin
  if not public.is_admin() then
    raise exception 'Access denied: Admin only';
  end if;

  if length(trim(coalesce(p_name, ''))) < 2 then
    raise exception 'Organization name must be at least 2 characters';
  end if;

  v_slug := lower(regexp_replace(trim(coalesce(p_slug, '')), '[^a-zA-Z0-9_-]', '-', 'g'));
  if length(v_slug) > 0 and exists (
    select 1 from public.organizations where lower(slug) = v_slug and id <> public.my_org()
  ) then
    raise exception 'Workspace URL slug "%" is already used by another company', v_slug;
  end if;

  update public.organizations
  set name = trim(p_name),
      slug = nullif(v_slug, ''),
      address = trim(p_address),
      phone = trim(p_phone),
      logo_url = trim(p_logo_url),
      voucher_header = coalesce(nullif(trim(p_voucher_header), ''), 'Traveling Allowance'),
      footer_note = trim(p_footer_note),
      sig_prepared_title = coalesce(nullif(trim(p_sig_prepared), ''), 'Prepared By'),
      sig_checked_title = coalesce(nullif(trim(p_sig_checked), ''), 'Checked By'),
      sig_verified_title = coalesce(nullif(trim(p_sig_verified), ''), 'Verified By'),
      sig_approved_title = coalesce(nullif(trim(p_sig_approved), ''), 'Approved By'),
      enabled_modules = coalesce(p_enabled_modules, enabled_modules),
      require_manager_step = coalesce(p_require_manager, true),
      finance_step_min_amount = coalesce(p_finance_min, 0)
  where id = public.my_org();
end;
$$;

-- Grant permissions to authenticated users
grant execute on function public.is_super_admin() to authenticated;
grant execute on function public.can_create_bill() to authenticated;
grant execute on function public.super_create_tenant(text, text, text, text, text, text, text) to authenticated;
grant execute on function public.super_list_tenants() to authenticated;
grant execute on function public.super_toggle_tenant(uuid, boolean) to authenticated;
grant execute on function public.admin_create_user(text, text, text, text, text, text, text, text, text, text, uuid, text, jsonb) to authenticated;
grant execute on function public.admin_reset_user_password(uuid, text) to authenticated;
grant execute on function public.update_member_permissions(uuid, text, uuid, text, jsonb, boolean, text, text, text, text, text) to authenticated;
grant execute on function public.mark_claim_paid(uuid, text, text) to authenticated;
grant execute on function public.update_org_branding(text, text, text, text, text, text, text, text, text, text, text, jsonb, boolean, numeric) to authenticated;

notify pgrst, 'reload schema';
