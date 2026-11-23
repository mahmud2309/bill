-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 001 — SECURITY HARDENING
-- Run once in Supabase Dashboard → SQL Editor, AFTER the older supabase_*.sql
-- scripts. Safe to re-run (idempotent).
-- ─────────────────────────────────────────────────────────────────────────────

-- Helper: is the current user an admin? (security definer avoids RLS recursion)
create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false);
$$;

-- ── 1. PROFILES: block self-promotion to admin ──────────────────────────────
create or replace function public.protect_profile_role()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- auth.uid() is null for SQL-editor / service-role sessions: allow those.
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.role := 'user';
  elsif new.role is distinct from old.role then
    raise exception 'Only admins can change roles';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_profile_role on public.profiles;
create trigger protect_profile_role
  before insert or update on public.profiles
  for each row execute function public.protect_profile_role();

-- ── 3. PROFILES: read own row, admins read all ──────────────────────────────
drop policy if exists "Public profiles are viewable by everyone" on public.profiles;
drop policy if exists "Users view own profile, admins view all" on public.profiles;
create policy "Users view own profile, admins view all" on public.profiles
  for select using (auth.uid() = id or public.is_admin());

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile" on public.profiles
  for update using (auth.uid() = id or public.is_admin())
  with check (auth.uid() = id or public.is_admin());

-- ── 4. CLAIMS: new claims must be pending + server-side totals ──────────────
drop policy if exists "Users can insert their own claims" on public.claims;
create policy "Users can insert their own claims" on public.claims
  for insert with check (auth.uid() = user_id and status = 'pending');

create or replace function public.recalc_claim_totals()
returns trigger
language plpgsql
as $$
declare
  trip  numeric := 0;
  extra numeric := 0;
begin
  select coalesce(sum(nullif(e->>'amount','')::numeric), 0) into trip
    from jsonb_array_elements(coalesce(new.itinerary, '[]'::jsonb)) e
    where (e->>'amount') ~ '^-?[0-9]+(\.[0-9]+)?$';
  select coalesce(sum(nullif(e->>'amount','')::numeric), 0) into extra
    from jsonb_array_elements(coalesce(new.extra_costs, '[]'::jsonb)) e
    where (e->>'amount') ~ '^-?[0-9]+(\.[0-9]+)?$';
  -- "dinner" holds the meal total (meals detail lives in notes JSON).
  new.total_amount := round(trip + coalesce(new.dinner, 0) + extra, 2);
  new.due_amount   := round(new.total_amount - coalesce(new.advance_bill, 0), 2);
  return new;
end;
$$;

drop trigger if exists recalc_claim_totals on public.claims;
create trigger recalc_claim_totals
  before insert or update on public.claims
  for each row execute function public.recalc_claim_totals();

-- ── 8. CLAIMS: consistent update policy (admins only, with check) ───────────
drop policy if exists "Admins can update claim status" on public.claims;
drop policy if exists "Admins can update claims" on public.claims;
create policy "Admins can update claims" on public.claims
  for update using (public.is_admin()) with check (public.is_admin());

-- ── 8. CLAIM EDIT HISTORY written by the database, not the browser ──────────
create or replace function public.log_claim_edit()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  parts text[] := '{}';
begin
  -- status-only changes (approve / pay) are not logged as edits
  if (to_jsonb(new) - 'status') = (to_jsonb(old) - 'status') then
    return new;
  end if;
  if new.total_amount is distinct from old.total_amount then
    parts := parts || format('Total changed from Tk %s to Tk %s', old.total_amount, new.total_amount);
  end if;
  if new.purpose      is distinct from old.purpose      then parts := parts || 'Purpose updated'::text; end if;
  if new.advance_bill is distinct from old.advance_bill then parts := parts || 'Advance bill updated'::text; end if;
  if new.itinerary    is distinct from old.itinerary    then parts := parts || 'Itinerary modified'::text; end if;
  if new.extra_costs  is distinct from old.extra_costs  then parts := parts || 'Extra costs updated'::text; end if;

  insert into public.claim_edits
    (claim_id, edited_by, editor_email, previous_total, new_total, changes_summary, previous_data)
  values
    (new.id, auth.uid(), (select email from auth.users where id = auth.uid()),
     old.total_amount, new.total_amount,
     coalesce(nullif(array_to_string(parts, ', '), ''), 'Minor details updated'),
     to_jsonb(old));
  return new;
end;
$$;

drop trigger if exists log_claim_edit on public.claims;
create trigger log_claim_edit
  after update on public.claims
  for each row execute function public.log_claim_edit();

-- Browser no longer inserts history directly.
drop policy if exists "Users can insert edit history" on public.claim_edits;

-- ── 7. Atomic archive + delete ──────────────────────────────────────────────
create or replace function public.archive_and_delete_claim(p_claim_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  c public.claims%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only admins can delete claims';
  end if;
  select * into c from public.claims where id = p_claim_id for update;
  if not found then
    raise exception 'Claim not found (it may already be deleted)';
  end if;
  insert into public.deleted_claims (
    original_id, user_id, employee_name, employee_id, department, designation,
    claim_date, purpose, itinerary, total_km, rate_per_km, dinner, advance_bill,
    due_amount, total_amount, status, extra_costs, notes, deleted_by)
  values (
    c.id, c.user_id, c.employee_name, c.employee_id, c.department, c.designation,
    c.claim_date, c.purpose, c.itinerary, c.total_km, c.rate_per_km, c.dinner, c.advance_bill,
    c.due_amount, c.total_amount, c.status, coalesce(c.extra_costs, '[]'::jsonb), c.notes, auth.uid());
  delete from public.claims where id = p_claim_id;
end;
$$;

revoke all on function public.archive_and_delete_claim(uuid) from public, anon;
grant execute on function public.archive_and_delete_claim(uuid) to authenticated;

-- ── 6. PING_LOGS: no anonymous writes / reads ───────────────────────────────
drop policy if exists "Allow insert ping logs" on public.ping_logs;
drop policy if exists "Allow view ping logs" on public.ping_logs;
drop policy if exists "Admins view ping logs" on public.ping_logs;
create policy "Admins view ping logs" on public.ping_logs
  for select using (public.is_admin());

notify pgrst, 'reload schema';
-- BILLFLOW 002 — let employees edit their OWN claims while still pending.
-- The UI (My claims → Edit) already offers this, but no RLS policy allowed it,
-- so those edits always failed. Owners cannot change status (must stay pending)
-- and totals are recalculated server-side by recalc_claim_totals (001).
drop policy if exists "Owners can edit own pending claims" on public.claims;
create policy "Owners can edit own pending claims" on public.claims
  for update
  using (auth.uid() = user_id and status = 'pending')
  with check (auth.uid() = user_id and status = 'pending');

notify pgrst, 'reload schema';
-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 003 — MULTI-TENANCY + ROLES
-- Organizations, org_id on every tenant table, org-scoped RLS, invites.
-- Roles: 'user' (employee), 'manager', 'finance', 'admin'.
-- Existing rows are migrated into a "Default Organization".
-- Run after 001 and 002. Idempotent.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. ORGANIZATIONS ────────────────────────────────────────────────────────────
create table if not exists public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) between 2 and 120),
  created_by  uuid references auth.users on delete set null,
  created_at  timestamptz not null default now()
);
alter table public.organizations enable row level security;

-- 2. PROFILE COLUMNS ──────────────────────────────────────────────────────────
alter table public.profiles
  add column if not exists org_id     uuid references public.organizations on delete set null,
  add column if not exists manager_id uuid references public.profiles on delete set null,
  add column if not exists grade      text;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('user', 'manager', 'finance', 'admin'));

-- 3. org_id ON TENANT TABLES ──────────────────────────────────────────────────
alter table public.claims         add column if not exists org_id uuid references public.organizations on delete cascade;
alter table public.claim_edits    add column if not exists org_id uuid references public.organizations on delete cascade;
alter table public.deleted_claims add column if not exists org_id uuid references public.organizations on delete cascade;

create index if not exists claims_org_idx        on public.claims (org_id, created_at desc);
create index if not exists claims_user_idx       on public.claims (user_id);
create index if not exists profiles_org_idx      on public.profiles (org_id);
create index if not exists claim_edits_claim_idx on public.claim_edits (claim_id);

-- 4. DATA MIGRATION → default org ─────────────────────────────────────────────
do $$
declare
  d uuid;
  has_trig boolean := false;
begin
  if exists (select 1 from public.profiles where org_id is null)
     or exists (select 1 from public.claims where org_id is null) then
    select id into d from public.organizations where name = 'Default Organization' order by created_at limit 1;
    if d is null then
      insert into public.organizations (name) values ('Default Organization') returning id into d;
    end if;
    -- bypass the role-protection trigger for this one-off migration
    perform set_config('billflow.bypass', 'on', true);

    -- check if trigger exists before attempting to disable
    select exists (
      select 1 from pg_trigger
      where tgname = 'log_claim_edit'
        and tgrelid = 'public.claims'::regclass
        and not tgisinternal
    ) into has_trig;

    if has_trig then
      execute 'alter table public.claims disable trigger log_claim_edit';
    end if;

    update public.profiles       set org_id = d where org_id is null;
    update public.claims c       set org_id = coalesce((select p.org_id from public.profiles p where p.id = c.user_id), d) where c.org_id is null;
    update public.claim_edits e  set org_id = (select c.org_id from public.claims c where c.id = e.claim_id) where e.org_id is null;
    update public.claim_edits    set org_id = d where org_id is null;
    update public.deleted_claims set org_id = d where org_id is null;

    if has_trig then
      execute 'alter table public.claims enable trigger log_claim_edit';
    end if;

    perform set_config('billflow.bypass', 'off', true);
  end if;
end $$;

-- 5. HELPERS ──────────────────────────────────────────────────────────────────
create or replace function public.my_org()
returns uuid language sql stable security definer set search_path = public as $$
  select org_id from public.profiles where id = auth.uid();
$$;

create or replace function public.my_role()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select role from public.profiles where id = auth.uid()), 'user');
$$;

create or replace function public.has_role(roles text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and org_id is not null and role = any(roles));
$$;

-- is_admin() now means "admin of an organization" (always combined with org checks below)
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role(array['admin']);
$$;

-- 6. PROTECT privileged profile columns (role, org, manager, grade) ───────────
create or replace function public.protect_profile_role()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or current_setting('billflow.bypass', true) = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.role := 'user'; new.org_id := null; new.manager_id := null; new.grade := null;
    return new;
  end if;
  if (new.role, new.org_id, new.manager_id, new.grade) is distinct from (old.role, old.org_id, old.manager_id, old.grade) then
    -- only an admin of the same org, via the update_member() RPC, may change these
    raise exception 'Only an organization admin can change role, organization, manager or grade';
  end if;
  return new;
end;
$$;

-- 7. INVITES ──────────────────────────────────────────────────────────────────
create table if not exists public.org_invites (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations on delete cascade,
  email       text not null,
  role        text not null default 'user' check (role in ('user', 'manager', 'finance', 'admin')),
  manager_id  uuid references public.profiles on delete set null,
  grade       text,
  token       text not null unique default encode(gen_random_bytes(18), 'hex'),
  created_by  uuid references auth.users on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '14 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users on delete set null
);
create index if not exists org_invites_org_idx on public.org_invites (org_id);
alter table public.org_invites enable row level security;

-- 8. RPCs ─────────────────────────────────────────────────────────────────────
-- Create an organization for the current user (who must not already belong to one).
create or replace function public.create_organization(p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if (select org_id from public.profiles where id = auth.uid()) is not null then
    raise exception 'You already belong to an organization';
  end if;
  insert into public.organizations (name, created_by) values (trim(p_name), auth.uid()) returning id into o;
  perform set_config('billflow.bypass', 'on', true);
  insert into public.profiles (id, email, role, org_id)
    values (auth.uid(), (select email from auth.users where id = auth.uid()), 'admin', o)
    on conflict (id) do update set org_id = o, role = 'admin';
  perform set_config('billflow.bypass', 'off', true);
  return o;
end;
$$;

-- Admin invites a person by email. Returns the invite token (share the link manually
-- until email notifications are added in a later phase).
create or replace function public.invite_member(p_email text, p_role text default 'user', p_manager uuid default null, p_grade text default null)
returns text language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if not public.is_admin() then raise exception 'Only admins can invite members'; end if;
  if p_manager is not null and (select org_id from public.profiles where id = p_manager) is distinct from public.my_org() then
    raise exception 'Manager must belong to your organization';
  end if;
  insert into public.org_invites (org_id, email, role, manager_id, grade, created_by)
    values (public.my_org(), lower(trim(p_email)), p_role, p_manager, nullif(trim(p_grade), ''), auth.uid())
    returning token into t;
  return t;
end;
$$;

-- Accept an invite: the signed-in user's email must match.
create or replace function public.accept_invite(p_token text)
returns uuid language plpgsql security definer set search_path = public as $$
declare i public.org_invites%rowtype; me text;
begin
  select email into me from auth.users where id = auth.uid();
  select * into i from public.org_invites where token = p_token for update;
  if not found or i.accepted_at is not null or i.expires_at < now() then
    raise exception 'Invite is invalid or expired';
  end if;
  if lower(me) <> lower(i.email) then raise exception 'This invite was sent to a different email address'; end if;
  if (select org_id from public.profiles where id = auth.uid()) is not null then
    raise exception 'You already belong to an organization';
  end if;
  perform set_config('billflow.bypass', 'on', true);
  insert into public.profiles (id, email, role, org_id, manager_id, grade)
    values (auth.uid(), me, i.role, i.org_id, i.manager_id, i.grade)
    on conflict (id) do update set role = i.role, org_id = i.org_id, manager_id = i.manager_id, grade = i.grade;
  perform set_config('billflow.bypass', 'off', true);
  update public.org_invites set accepted_at = now(), accepted_by = auth.uid() where id = i.id;
  return i.org_id;
end;
$$;

-- Admin changes a member's role / manager / grade.
create or replace function public.update_member(p_user uuid, p_role text, p_manager uuid, p_grade text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only admins can manage members'; end if;
  if (select org_id from public.profiles where id = p_user) is distinct from public.my_org() then
    raise exception 'Member not in your organization';
  end if;
  if p_manager is not null and ((select org_id from public.profiles where id = p_manager) is distinct from public.my_org() or p_manager = p_user) then
    raise exception 'Invalid manager';
  end if;
  if p_user = auth.uid() and p_role <> 'admin' and
     (select count(*) from public.profiles where org_id = public.my_org() and role = 'admin') <= 1 then
    raise exception 'You are the last admin; promote someone else first';
  end if;
  perform set_config('billflow.bypass', 'on', true);
  update public.profiles set role = p_role, manager_id = p_manager, grade = nullif(trim(p_grade), '') where id = p_user;
  perform set_config('billflow.bypass', 'off', true);
end;
$$;

-- Admin removes a member from the organization (their claims stay with the org).
create or replace function public.remove_member(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only admins can remove members'; end if;
  if p_user = auth.uid() then raise exception 'You cannot remove yourself'; end if;
  if (select org_id from public.profiles where id = p_user) is distinct from public.my_org() then
    raise exception 'Member not in your organization';
  end if;
  perform set_config('billflow.bypass', 'on', true);
  update public.profiles set org_id = null, role = 'user', manager_id = null where id = p_user;
  update public.profiles set manager_id = null where manager_id = p_user;
  perform set_config('billflow.bypass', 'off', true);
end;
$$;

revoke all on function public.create_organization(text), public.invite_member(text, text, uuid, text),
  public.accept_invite(text), public.update_member(uuid, text, uuid, text), public.remove_member(uuid) from public, anon;
grant execute on function public.create_organization(text), public.invite_member(text, text, uuid, text),
  public.accept_invite(text), public.update_member(uuid, text, uuid, text), public.remove_member(uuid) to authenticated;

-- 9. claims.org_id is always the owner's org ─────────────────────────────────
create or replace function public.set_claim_org()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.org_id := (select org_id from public.profiles where id = new.user_id);
    if new.org_id is null then raise exception 'Join or create an organization before submitting claims'; end if;
  else
    new.org_id := old.org_id;  -- org can never be changed
  end if;
  return new;
end;
$$;
drop trigger if exists set_claim_org on public.claims;
create trigger set_claim_org before insert or update on public.claims
  for each row execute function public.set_claim_org();

-- claim_edits rows inherit org from the claim (log_claim_edit is redefined in 005)

-- 10. RLS — ORG ISOLATION ─────────────────────────────────────────────────────
-- organizations
drop policy if exists "Members view own org" on public.organizations;
create policy "Members view own org" on public.organizations for select using (id = public.my_org());
drop policy if exists "Admins rename org" on public.organizations;
create policy "Admins rename org" on public.organizations for update
  using (id = public.my_org() and public.is_admin()) with check (id = public.my_org());

-- profiles
drop policy if exists "Users view own profile, admins view all" on public.profiles;
drop policy if exists "Org members view profiles" on public.profiles;
create policy "Org members view profiles" on public.profiles for select
  using (id = auth.uid() or (org_id is not null and org_id = public.my_org()));
drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile" on public.profiles for update
  using (id = auth.uid()) with check (id = auth.uid());

-- claims
drop policy if exists "Users can view their own claims" on public.claims;
drop policy if exists "Org claims visibility" on public.claims;
create policy "Org claims visibility" on public.claims for select using (
  org_id = public.my_org() and (
    user_id = auth.uid()
    or public.has_role(array['admin', 'finance'])
    or exists (select 1 from public.profiles p where p.id = claims.user_id and p.manager_id = auth.uid())
  )
);
drop policy if exists "Users can insert their own claims" on public.claims;
create policy "Users can insert their own claims" on public.claims for insert
  with check (auth.uid() = user_id and status = 'pending' and public.my_org() is not null);
drop policy if exists "Admins can update claims" on public.claims;
drop policy if exists "Admins and finance update org claims" on public.claims;
create policy "Admins and finance update org claims" on public.claims for update
  using (org_id = public.my_org() and public.has_role(array['admin', 'finance']))
  with check (org_id = public.my_org());
drop policy if exists "Owners can edit own pending claims" on public.claims;
create policy "Owners can edit own pending claims" on public.claims for update
  using (auth.uid() = user_id and status = 'pending')
  with check (auth.uid() = user_id and status = 'pending');
drop policy if exists "Admins can delete claims" on public.claims;
create policy "Admins can delete claims" on public.claims for delete
  using (org_id = public.my_org() and public.is_admin());

-- claim_edits
drop policy if exists "Users can view edit history of their own claims" on public.claim_edits;
drop policy if exists "Org edit history visibility" on public.claim_edits;
create policy "Org edit history visibility" on public.claim_edits for select using (
  exists (select 1 from public.claims c where c.id = claim_edits.claim_id)  -- inherits claims RLS
);

-- deleted_claims
drop policy if exists "Admins can view deleted claims" on public.deleted_claims;
create policy "Admins can view deleted claims" on public.deleted_claims for select
  using (org_id = public.my_org() and public.is_admin());
drop policy if exists "Admins can insert deleted claims" on public.deleted_claims;

-- invites
drop policy if exists "Admins view org invites" on public.org_invites;
create policy "Admins view org invites" on public.org_invites for select
  using (org_id = public.my_org() and public.is_admin());
drop policy if exists "Admins revoke org invites" on public.org_invites;
create policy "Admins revoke org invites" on public.org_invites for delete
  using (org_id = public.my_org() and public.is_admin());

-- archive_and_delete_claim: also org-scoped
create or replace function public.archive_and_delete_claim(p_claim_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c public.claims%rowtype;
begin
  if not public.is_admin() then raise exception 'Only admins can delete claims'; end if;
  select * into c from public.claims where id = p_claim_id and org_id = public.my_org() for update;
  if not found then raise exception 'Claim not found (it may already be deleted)'; end if;
  insert into public.deleted_claims (
    original_id, user_id, employee_name, employee_id, department, designation,
    claim_date, purpose, itinerary, total_km, rate_per_km, dinner, advance_bill,
    due_amount, total_amount, status, extra_costs, notes, deleted_by, org_id)
  values (
    c.id, c.user_id, c.employee_name, c.employee_id, c.department, c.designation,
    c.claim_date, c.purpose, c.itinerary, c.total_km, c.rate_per_km, c.dinner, c.advance_bill,
    c.due_amount, c.total_amount, c.status, coalesce(c.extra_costs, '[]'::jsonb), c.notes, auth.uid(), c.org_id);
  delete from public.claims where id = p_claim_id;
end;
$$;

notify pgrst, 'reload schema';
-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 004 — POLICY ENGINE
-- Per-org travel policies matched by grade / city tier / trip type.
-- Every claim is evaluated server-side on insert/update; violations are stored
-- in claims.policy_flags (the claim is flagged, not blocked).
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.travel_policies (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organizations on delete cascade,
  name            text not null,
  grade           text,                          -- null = any grade
  city_tier       smallint check (city_tier in (1, 2, 3)),   -- null = any tier
  trip_type       text check (trip_type in ('local', 'outstation')), -- null = any
  breakfast_cap   numeric check (breakfast_cap >= 0),
  lunch_cap       numeric check (lunch_cap >= 0),
  dinner_cap      numeric check (dinner_cap >= 0),
  per_diem_cap    numeric check (per_diem_cap >= 0),   -- total meals per day
  hotel_cap       numeric check (hotel_cap >= 0),      -- per night (extra cost named "hotel")
  per_km_rate     numeric check (per_km_rate >= 0),
  max_claim_total numeric check (max_claim_total >= 0),
  receipt_required_above numeric check (receipt_required_above >= 0),
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists travel_policies_org_idx on public.travel_policies (org_id) where active;
alter table public.travel_policies enable row level security;

drop policy if exists "Org members read policies" on public.travel_policies;
create policy "Org members read policies" on public.travel_policies for select using (org_id = public.my_org());
drop policy if exists "Admins manage policies" on public.travel_policies;
create policy "Admins manage policies" on public.travel_policies for all
  using (org_id = public.my_org() and public.has_role(array['admin', 'finance']))
  with check (org_id = public.my_org() and public.has_role(array['admin', 'finance']));

alter table public.claims
  add column if not exists trip_type    text check (trip_type in ('local', 'outstation')),
  add column if not exists city_tier    smallint check (city_tier in (1, 2, 3)),
  add column if not exists grade        text,
  add column if not exists policy_id    uuid references public.travel_policies on delete set null,
  add column if not exists policy_flags jsonb not null default '[]'::jsonb;

-- Most specific active policy wins (grade > tier > trip type).
create or replace function public.match_policy(p_org uuid, p_grade text, p_tier smallint, p_trip text)
returns public.travel_policies language sql stable security definer set search_path = public as $$
  select * from public.travel_policies
  where org_id = p_org and active
    and (grade is null or grade = p_grade)
    and (city_tier is null or city_tier = p_tier)
    and (trip_type is null or trip_type = p_trip)
  order by (grade is not null)::int * 4 + (city_tier is not null)::int * 2 + (trip_type is not null)::int desc,
           created_at
  limit 1;
$$;

create or replace function public.safe_num(t text)
returns numeric language sql immutable as $$
  select case when t ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$' then t::numeric else 0 end;
$$;

create or replace function public.evaluate_claim_policy()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p public.travel_policies;
  flags jsonb := '[]'::jsonb;
  meals jsonb;
  m text; amt numeric; cap numeric; meal_sum numeric := 0;
  days int;
  hotel numeric := 0;
begin
  -- snapshot the employee's grade at submission
  if tg_op = 'INSERT' or new.grade is null then
    new.grade := (select grade from public.profiles where id = new.user_id);
  end if;

  p := public.match_policy(new.org_id, new.grade, new.city_tier, new.trip_type);
  new.policy_id := p.id;
  if p.id is null then
    new.policy_flags := '[]'::jsonb;
    return new;
  end if;

  begin meals := new.notes::jsonb; exception when others then meals := null; end;
  days := greatest(1, (select count(distinct e->>'date') from jsonb_array_elements(coalesce(new.itinerary, '[]'::jsonb)) e where coalesce(e->>'date', '') <> ''));

  if meals is not null and jsonb_typeof(meals) = 'object' then
    foreach m in array array['Breakfast', 'Lunch', 'Dinner'] loop
      if coalesce((meals->m->>'selected')::boolean, false) then
        amt := public.safe_num(meals->m->>'amount');
        meal_sum := meal_sum + amt;
        cap := case m when 'Breakfast' then p.breakfast_cap when 'Lunch' then p.lunch_cap else p.dinner_cap end;
        if cap is not null and amt > cap * days then
          flags := flags || jsonb_build_object('code', 'meal_cap', 'severity', 'warning',
            'message', format('%s ৳%s exceeds cap ৳%s', m, amt, cap * days), 'over', amt - cap * days);
        end if;
      end if;
    end loop;
  else
    meal_sum := coalesce(new.dinner, 0);
  end if;

  if p.per_diem_cap is not null and meal_sum > p.per_diem_cap * days then
    flags := flags || jsonb_build_object('code', 'per_diem', 'severity', 'warning',
      'message', format('Meals ৳%s exceed per-diem ৳%s for %s day(s)', meal_sum, p.per_diem_cap * days, days),
      'over', meal_sum - p.per_diem_cap * days);
  end if;

  select coalesce(sum(public.safe_num(e->>'amount')), 0) into hotel
    from jsonb_array_elements(coalesce(new.extra_costs, '[]'::jsonb)) e
    where (e->>'name') ilike '%hotel%';
  if p.hotel_cap is not null and hotel > p.hotel_cap * days then
    flags := flags || jsonb_build_object('code', 'hotel_cap', 'severity', 'violation',
      'message', format('Hotel ৳%s exceeds cap ৳%s', hotel, p.hotel_cap * days), 'over', hotel - p.hotel_cap * days);
  end if;

  if p.max_claim_total is not null and new.total_amount > p.max_claim_total then
    flags := flags || jsonb_build_object('code', 'max_total', 'severity', 'violation',
      'message', format('Total ৳%s exceeds claim limit ৳%s', new.total_amount, p.max_claim_total),
      'over', new.total_amount - p.max_claim_total);
  end if;

  if p.per_km_rate is not null and coalesce(new.rate_per_km, 0) > p.per_km_rate then
    flags := flags || jsonb_build_object('code', 'km_rate', 'severity', 'warning',
      'message', format('Mileage rate ৳%s/km above policy ৳%s/km', new.rate_per_km, p.per_km_rate));
  end if;

  new.policy_flags := flags;
  return new;
end;
$$;

-- Must run AFTER totals are recalculated (trigger names fire alphabetically:
-- recalc_claim_totals < set_claim_org < zz_evaluate_claim_policy)
drop trigger if exists zz_evaluate_claim_policy on public.claims;
create trigger zz_evaluate_claim_policy before insert or update on public.claims
  for each row execute function public.evaluate_claim_policy();

-- Seed a sensible starter policy for each existing org (editable in the app).
insert into public.travel_policies (org_id, name, trip_type, breakfast_cap, lunch_cap, dinner_cap, per_diem_cap, hotel_cap, max_claim_total)
select o.id, 'Standard outstation', 'outstation', 250, 450, 550, 1200, 4000, 50000
from public.organizations o
where not exists (select 1 from public.travel_policies t where t.org_id = o.id);

-- Existing claims are re-evaluated at the end of 005.

notify pgrst, 'reload schema';
-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 005 — MULTI-LEVEL APPROVALS
-- Each claim gets an approval chain on submit:
--   step 1 'manager'  → the employee's manager (skipped if none)
--   step 2 'finance'  → any finance/admin member of the org
-- Delegation lets an approver hand off to someone else for a date range.
-- Approvals happen only through act_on_claim(); claims.status becomes
-- 'approved' after the final step, 'rejected' on any rejection.
-- Reminders: pending_approval_reminders view (email delivery comes in a later phase).
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.organizations
  add column if not exists require_manager_step boolean not null default true,
  add column if not exists finance_step_min_amount numeric not null default 0; -- 0 = always

alter table public.claims add column if not exists current_step smallint;

create table if not exists public.claim_approvals (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations on delete cascade,
  claim_id    uuid not null references public.claims on delete cascade,
  step_no     smallint not null,
  role        text not null check (role in ('manager', 'finance')),
  approver_id uuid references public.profiles on delete set null,  -- manager step: the specific manager
  status      text not null default 'waiting' check (status in ('waiting', 'pending', 'approved', 'rejected', 'skipped')),
  acted_by    uuid references public.profiles on delete set null,
  acted_at    timestamptz,
  comment     text,
  created_at  timestamptz not null default now(),
  unique (claim_id, step_no)
);
create index if not exists claim_approvals_claim_idx on public.claim_approvals (claim_id);
create index if not exists claim_approvals_pending_idx on public.claim_approvals (org_id, status) where status = 'pending';
alter table public.claim_approvals enable row level security;

drop policy if exists "View approvals of visible claims" on public.claim_approvals;
create policy "View approvals of visible claims" on public.claim_approvals for select
  using (org_id = public.my_org() and exists (select 1 from public.claims c where c.id = claim_approvals.claim_id));
-- no insert/update/delete policies: only the security-definer functions below write here

create table if not exists public.approval_delegations (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations on delete cascade,
  delegator_id uuid not null references public.profiles on delete cascade,
  delegate_id  uuid not null references public.profiles on delete cascade,
  starts_on    date not null default current_date,
  ends_on      date not null,
  created_at   timestamptz not null default now(),
  check (delegator_id <> delegate_id),
  check (ends_on >= starts_on)
);
alter table public.approval_delegations enable row level security;
drop policy if exists "View own or org delegations" on public.approval_delegations;
create policy "View own or org delegations" on public.approval_delegations for select
  using (org_id = public.my_org() and (delegator_id = auth.uid() or delegate_id = auth.uid() or public.is_admin()));
drop policy if exists "Create own delegation" on public.approval_delegations;
create policy "Create own delegation" on public.approval_delegations for insert
  with check (org_id = public.my_org() and delegator_id = auth.uid()
              and public.has_role(array['manager', 'finance', 'admin'])
              and (select org_id from public.profiles where id = delegate_id) = public.my_org());
drop policy if exists "Delete own delegation" on public.approval_delegations;
create policy "Delete own delegation" on public.approval_delegations for delete
  using (org_id = public.my_org() and (delegator_id = auth.uid() or public.is_admin()));

-- Is the current user allowed to act on this approval step?
create or replace function public.can_act_on_step(s public.claim_approvals)
returns boolean language sql stable security definer set search_path = public as $$
  select s.status = 'pending' and s.org_id = public.my_org()
    and (select user_id from public.claims where id = s.claim_id) <> auth.uid()   -- never approve your own claim
    and (
      case s.role
        when 'manager' then
          s.approver_id = auth.uid()
          or public.is_admin()
          or exists (select 1 from public.approval_delegations d
                     where d.delegator_id = s.approver_id and d.delegate_id = auth.uid()
                       and current_date between d.starts_on and d.ends_on)
        when 'finance' then
          public.has_role(array['finance', 'admin'])
          or exists (select 1 from public.approval_delegations d
                     join public.profiles p on p.id = d.delegator_id and p.role in ('finance', 'admin')
                     where d.delegate_id = auth.uid() and d.org_id = s.org_id
                       and current_date between d.starts_on and d.ends_on)
      end
    );
$$;

-- Build (or rebuild) the chain for a claim.
create or replace function public.build_approval_chain(p_claim uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c public.claims%rowtype; o public.organizations%rowtype; mgr uuid; n smallint := 0;
begin
  select * into c from public.claims where id = p_claim;
  select * into o from public.organizations where id = c.org_id;
  delete from public.claim_approvals where claim_id = p_claim;
  select manager_id into mgr from public.profiles where id = c.user_id;

  if o.require_manager_step and mgr is not null then
    n := n + 1;
    insert into public.claim_approvals (org_id, claim_id, step_no, role, approver_id, status)
      values (c.org_id, c.id, n, 'manager', mgr, 'pending');
  end if;
  if c.total_amount >= coalesce(o.finance_step_min_amount, 0) or n = 0 then
    n := n + 1;
    insert into public.claim_approvals (org_id, claim_id, step_no, role, status)
      values (c.org_id, c.id, n, 'finance', case when n = 1 then 'pending' else 'waiting' end);
  end if;

  perform set_config('billflow.bypass', 'on', true);
  update public.claims set current_step = 1 where id = p_claim;
  perform set_config('billflow.bypass', 'off', true);
end;
$$;

create or replace function public.on_claim_submitted()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.build_approval_chain(new.id);
  return null;
end;
$$;
drop trigger if exists on_claim_submitted on public.claims;
create trigger on_claim_submitted after insert on public.claims
  for each row execute function public.on_claim_submitted();

-- Approve or reject the current step.
create or replace function public.act_on_claim(p_claim uuid, p_action text, p_comment text default null)
returns text language plpgsql security definer set search_path = public as $$
declare s public.claim_approvals; nxt public.claim_approvals; new_status text;
begin
  if p_action not in ('approve', 'reject') then raise exception 'Unknown action'; end if;
  select a.* into s from public.claim_approvals a
    join public.claims c on c.id = a.claim_id and c.current_step = a.step_no
    where a.claim_id = p_claim for update of a;
  if not found then raise exception 'No pending approval step for this claim'; end if;
  if not public.can_act_on_step(s) then raise exception 'You are not allowed to act on this step'; end if;
  if p_action = 'reject' and coalesce(trim(p_comment), '') = '' then raise exception 'Please give a reason for rejecting'; end if;

  update public.claim_approvals
     set status = case p_action when 'approve' then 'approved' else 'rejected' end,
         acted_by = auth.uid(), acted_at = now(), comment = nullif(trim(p_comment), '')
   where id = s.id;

  perform set_config('billflow.bypass', 'on', true);
  if p_action = 'reject' then
    update public.claim_approvals set status = 'skipped' where claim_id = p_claim and step_no > s.step_no;
    update public.claims set status = 'rejected', current_step = null where id = p_claim;
    new_status := 'rejected';
  else
    select * into nxt from public.claim_approvals where claim_id = p_claim and step_no = s.step_no + 1;
    if found then
      update public.claim_approvals set status = 'pending' where id = nxt.id;
      update public.claims set current_step = nxt.step_no where id = p_claim;
      new_status := 'pending';
    else
      update public.claims set status = 'approved', current_step = null where id = p_claim;
      new_status := 'approved';
    end if;
  end if;
  perform set_config('billflow.bypass', 'off', true);
  return new_status;
end;
$$;

-- What the current user can act on right now (claim + full chain included, so
-- delegates see claims they could not otherwise read).
drop function if exists public.my_approval_queue();
create or replace function public.my_approval_queue()
returns setof jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(a) || jsonb_build_object(
           'claim', to_jsonb(c),
           'employee', (select jsonb_build_object('employee_name', p.employee_name, 'email', p.email, 'department', p.department, 'grade', p.grade)
                        from public.profiles p where p.id = c.user_id),
           'chain', (select jsonb_agg(to_jsonb(x) || jsonb_build_object('approver_name',
                              (select coalesce(q.employee_name, q.email) from public.profiles q where q.id = coalesce(x.acted_by, x.approver_id)))
                            order by x.step_no)
                     from public.claim_approvals x where x.claim_id = c.id))
  from public.claim_approvals a
  join public.claims c on c.id = a.claim_id and c.current_step = a.step_no and c.status = 'pending'
  where a.org_id = public.my_org() and public.can_act_on_step(a)
  order by a.created_at;
$$;

revoke all on function public.act_on_claim(uuid, text, text), public.my_approval_queue(),
  public.build_approval_chain(uuid), public.can_act_on_step(public.claim_approvals) from public, anon;
grant execute on function public.act_on_claim(uuid, text, text), public.my_approval_queue() to authenticated;

-- Direct status edits: finance/admin may only move approved → paid (or reopen).
-- Approve/reject must go through act_on_claim. Owners editing a pending claim restart the chain.
create or replace function public.guard_claim_status()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or current_setting('billflow.bypass', true) = 'on' then return new; end if;
  if new.status is distinct from old.status then
    if not (old.status = 'approved' and new.status = 'paid') then
      raise exception 'Use the approval queue to approve or reject claims';
    end if;
  end if;
  new.current_step := old.current_step;
  return new;
end;
$$;
drop trigger if exists guard_claim_status on public.claims;
create trigger guard_claim_status before update on public.claims
  for each row execute function public.guard_claim_status();

-- History logging: ignore system columns, skip bypass (system) updates, stamp org,
-- and restart approvals when the owner edits a pending claim.
create or replace function public.log_claim_edit()
returns trigger language plpgsql security definer set search_path = public as $$
declare parts text[] := '{}'; sys text[] := array['status', 'current_step', 'policy_flags', 'policy_id', 'grade'];
begin
  if current_setting('billflow.bypass', true) = 'on' then return new; end if;
  if (to_jsonb(new) - sys) = (to_jsonb(old) - sys) then return new; end if;
  if new.total_amount is distinct from old.total_amount then
    parts := parts || format('Total changed from ৳%s to ৳%s', old.total_amount, new.total_amount);
  end if;
  if new.purpose      is distinct from old.purpose      then parts := parts || 'Purpose updated'::text; end if;
  if new.advance_bill is distinct from old.advance_bill then parts := parts || 'Advance bill updated'::text; end if;
  if new.itinerary    is distinct from old.itinerary    then parts := parts || 'Itinerary modified'::text; end if;
  if new.extra_costs  is distinct from old.extra_costs  then parts := parts || 'Extra costs updated'::text; end if;

  insert into public.claim_edits
    (claim_id, org_id, edited_by, editor_email, previous_total, new_total, changes_summary, previous_data)
  values
    (new.id, new.org_id, auth.uid(), (select email from auth.users where id = auth.uid()),
     old.total_amount, new.total_amount,
     coalesce(nullif(array_to_string(parts, ', '), ''), 'Minor details updated'), to_jsonb(old));

  if new.status = 'pending' and new.user_id = auth.uid() then
    perform public.build_approval_chain(new.id);
  end if;
  return new;
end;
$$;

-- Reminder feed: steps pending > 24h (consumed by email notifications in a later phase).
drop view if exists public.pending_approval_reminders;
create view public.pending_approval_reminders with (security_invoker = true) as
  select a.id, a.org_id, a.claim_id, a.step_no, a.role, a.approver_id, c.user_id, c.purpose, c.total_amount,
         now() - coalesce((select max(p.acted_at) from public.claim_approvals p where p.claim_id = a.claim_id), a.created_at) as waiting_for
  from public.claim_approvals a
  join public.claims c on c.id = a.claim_id and c.current_step = a.step_no and c.status = 'pending'
  where a.status = 'pending'
    and now() - coalesce((select max(p.acted_at) from public.claim_approvals p where p.claim_id = a.claim_id), a.created_at) > interval '24 hours';

-- BACKFILL: chains for existing pending claims; re-evaluate policies for all.
do $$
declare r record;
begin
  perform set_config('billflow.bypass', 'on', true);
  update public.claims set policy_flags = policy_flags;   -- fires evaluate_claim_policy
  for r in select id from public.claims c where status = 'pending'
           and not exists (select 1 from public.claim_approvals a where a.claim_id = c.id) loop
    perform public.build_approval_chain(r.id);
  end loop;
  perform set_config('billflow.bypass', 'off', true);
end $$;

notify pgrst, 'reload schema';
-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 006 — RECEIPTS (Supabase Storage) + DUPLICATE / FRAUD FLAGS
-- Files live in the private "receipts" bucket at  <org_id>/<user_id>/<uuid>.<ext>
-- OCR runs in the browser; its guesses (amount/date/vendor) are stored here.
-- Fraud checks write claims.fraud_flags (flag only, never block):
--   dup_receipt   same file hash already used on another claim in the org
--   dup_vendor    another receipt with the same amount + date + vendor
--   dup_dates     the same employee has another live claim covering the same dates
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. BUCKET + STORAGE POLICIES ────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;


-- 2. RECEIPT METADATA ─────────────────────────────────────────────────────────
create table if not exists public.claim_receipts (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations on delete cascade,
  user_id      uuid not null references auth.users on delete cascade,
  claim_id     uuid references public.claims on delete cascade,   -- null until the claim is submitted
  storage_path text not null unique,
  file_name    text,
  mime_type    text,
  size_bytes   integer,
  sha256       text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  ocr_amount   numeric,
  ocr_date     date,
  ocr_vendor   text,
  ocr_text     text,
  created_at   timestamptz not null default now()
);
create index if not exists claim_receipts_claim_idx on public.claim_receipts (claim_id);
create index if not exists claim_receipts_hash_idx  on public.claim_receipts (org_id, sha256);
alter table public.claim_receipts enable row level security;

drop policy if exists "Receipts: insert own" on public.claim_receipts;
create policy "Receipts: insert own" on public.claim_receipts for insert
  with check (user_id = auth.uid() and org_id = public.my_org()
              and storage_path like public.my_org()::text || '/' || auth.uid()::text || '/%'
              and (claim_id is null or exists (select 1 from public.claims c where c.id = claim_id and c.user_id = auth.uid())));
drop policy if exists "Receipts: view" on public.claim_receipts;
create policy "Receipts: view" on public.claim_receipts for select using (
  org_id = public.my_org() and (
    user_id = auth.uid()
    or (claim_id is not null and exists (select 1 from public.claims c where c.id = claim_receipts.claim_id))
    or exists (select 1 from public.claim_approvals a where a.claim_id = claim_receipts.claim_id and a.status = 'pending' and public.can_act_on_step(a))
  ));
drop policy if exists "Receipts: attach own to own pending claim" on public.claim_receipts;
create policy "Receipts: attach own to own pending claim" on public.claim_receipts for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and (claim_id is null or exists (
    select 1 from public.claims c where c.id = claim_id and c.user_id = auth.uid() and c.status = 'pending')));
drop policy if exists "Receipts: delete own unsent/pending" on public.claim_receipts;
create policy "Receipts: delete own unsent/pending" on public.claim_receipts for delete
  using (user_id = auth.uid() and (claim_id is null or exists (
    select 1 from public.claims c where c.id = claim_id and c.status = 'pending')));

-- storage policies (after claim_receipts exists, which the read policy uses)
drop policy if exists "receipts: upload own folder" on storage.objects;
create policy "receipts: upload own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts'
              and (storage.foldername(name))[1] = public.my_org()::text
              and (storage.foldername(name))[2] = auth.uid()::text);

drop policy if exists "receipts: read own, team or org (finance)" on storage.objects;
create policy "receipts: read own, team or org (finance)" on storage.objects for select to authenticated
  using (bucket_id = 'receipts'
         and (storage.foldername(name))[1] = public.my_org()::text
         and ((storage.foldername(name))[2] = auth.uid()::text
              or public.has_role(array['finance', 'admin'])
              or exists (select 1 from public.profiles p
                         where p.id::text = (storage.foldername(name))[2] and p.manager_id = auth.uid())
              or exists (select 1 from public.claim_receipts r
                         join public.claim_approvals a on a.claim_id = r.claim_id and a.status = 'pending'
                         where r.storage_path = storage.objects.name and public.can_act_on_step(a))));

drop policy if exists "receipts: delete own" on storage.objects;
create policy "receipts: delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[2] = auth.uid()::text
         and (storage.foldername(name))[1] = public.my_org()::text);

-- 3. FRAUD FLAGS ──────────────────────────────────────────────────────────────
alter table public.claims add column if not exists fraud_flags jsonb not null default '[]'::jsonb;

create or replace function public.claim_date_set(itin jsonb, fallback date)
returns date[] language sql immutable as $$
  select coalesce(array_agg(distinct d) filter (where d is not null), array[fallback])
  from (select case when (e->>'date') ~ '^\d{4}-\d{2}-\d{2}$' then (e->>'date')::date end d
        from jsonb_array_elements(coalesce(itin, '[]'::jsonb)) e) x;
$$;

create or replace function public.compute_fraud_flags(c public.claims)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare flags jsonb := '[]'::jsonb; r record; mydates date[];
begin
  if c.id is null then return flags; end if;
  -- same file used elsewhere
  for r in select distinct o.claim_id, oc.purpose from public.claim_receipts mine
           join public.claim_receipts o on o.org_id = mine.org_id and o.sha256 = mine.sha256 and o.claim_id is not null and o.claim_id <> c.id
           join public.claims oc on oc.id = o.claim_id
           where mine.claim_id = c.id loop
    flags := flags || jsonb_build_object('code', 'dup_receipt', 'severity', 'violation', 'claim_id', r.claim_id,
      'message', format('Same receipt file already used on "%s"', r.purpose));
  end loop;
  -- same amount + date + vendor on another receipt
  for r in select distinct o.claim_id, mine.ocr_vendor, mine.ocr_amount from public.claim_receipts mine
           join public.claim_receipts o on o.org_id = mine.org_id and o.claim_id is not null and o.claim_id <> c.id
             and o.ocr_amount = mine.ocr_amount and o.ocr_date = mine.ocr_date
             and lower(trim(o.ocr_vendor)) = lower(trim(mine.ocr_vendor))
           where mine.claim_id = c.id and mine.ocr_amount is not null and mine.ocr_date is not null and coalesce(trim(mine.ocr_vendor), '') <> ''
             and o.sha256 <> mine.sha256 loop
    flags := flags || jsonb_build_object('code', 'dup_vendor', 'severity', 'warning', 'claim_id', r.claim_id,
      'message', format('৳%s at %s on the same date appears on another claim', r.ocr_amount, r.ocr_vendor));
  end loop;
  -- overlapping dates for the same employee
  mydates := public.claim_date_set(c.itinerary, c.claim_date);
  for r in select o.id, o.purpose from public.claims o
           where o.user_id = c.user_id and o.id <> c.id and o.status <> 'rejected'
             and public.claim_date_set(o.itinerary, o.claim_date) && mydates
           limit 3 loop
    flags := flags || jsonb_build_object('code', 'dup_dates', 'severity', 'warning', 'claim_id', r.id,
      'message', format('Overlapping travel dates with "%s"', r.purpose));
  end loop;
  return flags;
end;
$$;

create or replace function public.set_fraud_flags()
returns trigger language plpgsql as $$
begin
  new.fraud_flags := public.compute_fraud_flags(new);
  return new;
end;
$$;
drop trigger if exists zz_set_fraud_flags on public.claims;
create trigger zz_set_fraud_flags before insert or update on public.claims
  for each row execute function public.set_fraud_flags();

-- Receipts attached/removed → re-check that claim and any claim sharing the hash
create or replace function public.refresh_fraud_from_receipt()
returns trigger language plpgsql security definer set search_path = public as $$
declare ids uuid[];
begin
  select array_agg(distinct x) into ids from (
    select coalesce(new.claim_id, old.claim_id) x
    union select claim_id from public.claim_receipts
          where sha256 = coalesce(new.sha256, old.sha256) and org_id = coalesce(new.org_id, old.org_id) and claim_id is not null
  ) t where x is not null;
  if ids is not null then
    perform set_config('billflow.bypass', 'on', true);
    update public.claims set fraud_flags = fraud_flags where id = any(ids);
    perform set_config('billflow.bypass', 'off', true);
  end if;
  return null;
end;
$$;
drop trigger if exists refresh_fraud_from_receipt on public.claim_receipts;
create trigger refresh_fraud_from_receipt after insert or update or delete on public.claim_receipts
  for each row execute function public.refresh_fraud_from_receipt();

-- Exclude fraud_flags from edit-history comparisons
create or replace function public.log_claim_edit()
returns trigger language plpgsql security definer set search_path = public as $$
declare parts text[] := '{}'; sys text[] := array['status', 'current_step', 'policy_flags', 'policy_id', 'grade', 'fraud_flags'];
begin
  if current_setting('billflow.bypass', true) = 'on' then return new; end if;
  if (to_jsonb(new) - sys) = (to_jsonb(old) - sys) then return new; end if;
  if new.total_amount is distinct from old.total_amount then
    parts := parts || format('Total changed from ৳%s to ৳%s', old.total_amount, new.total_amount);
  end if;
  if new.purpose      is distinct from old.purpose      then parts := parts || 'Purpose updated'::text; end if;
  if new.advance_bill is distinct from old.advance_bill then parts := parts || 'Advance bill updated'::text; end if;
  if new.itinerary    is distinct from old.itinerary    then parts := parts || 'Itinerary modified'::text; end if;
  if new.extra_costs  is distinct from old.extra_costs  then parts := parts || 'Extra costs updated'::text; end if;
  insert into public.claim_edits
    (claim_id, org_id, edited_by, editor_email, previous_total, new_total, changes_summary, previous_data)
  values
    (new.id, new.org_id, auth.uid(), (select email from auth.users where id = auth.uid()),
     old.total_amount, new.total_amount,
     coalesce(nullif(array_to_string(parts, ', '), ''), 'Minor details updated'), to_jsonb(old));
  if new.status = 'pending' and new.user_id = auth.uid() then
    perform public.build_approval_chain(new.id);
  end if;
  return new;
end;
$$;

-- Backfill date-overlap flags for existing claims
do $$ begin
  perform set_config('billflow.bypass', 'on', true);
  update public.claims set fraud_flags = fraud_flags;
  perform set_config('billflow.bypass', 'off', true);
end $$;

notify pgrst, 'reload schema';

grant execute on function public.can_act_on_step(public.claim_approvals) to authenticated;
-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 007 — MILEAGE
-- claims.total_km and claims.rate_per_km (existing columns) now count toward the
-- total: total = trip legs + meals + extra costs + round(km × rate, 2).
-- The policy engine (004) already flags rate_per_km above the policy's per_km_rate.
-- If the employee leaves the rate empty (0), the policy rate is used.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.claims
  add column if not exists mileage_amount numeric not null default 0;

alter table public.claims drop constraint if exists claims_km_nonneg;
alter table public.claims add constraint claims_km_nonneg check (coalesce(total_km, 0) >= 0 and coalesce(rate_per_km, 0) >= 0) not valid;

create or replace function public.recalc_claim_totals()
returns trigger language plpgsql security definer set search_path = public as $$
declare trip numeric := 0; extra numeric := 0; p public.travel_policies; rate numeric;
begin
  select coalesce(sum(public.safe_num(e->>'amount')), 0) into trip
    from jsonb_array_elements(coalesce(new.itinerary, '[]'::jsonb)) e;
  select coalesce(sum(public.safe_num(e->>'amount')), 0) into extra
    from jsonb_array_elements(coalesce(new.extra_costs, '[]'::jsonb)) e;

  rate := coalesce(new.rate_per_km, 0);
  if coalesce(new.total_km, 0) > 0 and rate = 0 then
    p := public.match_policy((select org_id from public.profiles where id = new.user_id),
                             (select grade from public.profiles where id = new.user_id),
                             new.city_tier, new.trip_type);
    rate := coalesce(p.per_km_rate, 0);
    new.rate_per_km := rate;
  end if;
  new.mileage_amount := round(coalesce(new.total_km, 0) * rate, 2);

  new.total_amount := round(trip + coalesce(new.dinner, 0) + extra + new.mileage_amount, 2);
  new.due_amount   := round(new.total_amount - coalesce(new.advance_bill, 0), 2);
  return new;
end;
$$;

notify pgrst, 'reload schema';
-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 008 — TRAVEL REQUESTS + CASH ADVANCE RECORDS
-- Travel requests (pre-trip approval) use the same manager → finance chain as
-- claims. Cash advances are RECORDS ONLY (no money moves through BillFlow):
-- finance records an advance it handed out; the employee links it to the claim
-- for that trip; it is marked settled when the claim is paid.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. TRAVEL REQUESTS ──────────────────────────────────────────────────────────
create table if not exists public.travel_requests (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references public.organizations on delete cascade,
  user_id           uuid not null references auth.users on delete cascade,
  purpose           text not null check (length(trim(purpose)) > 0),
  destination       text not null check (length(trim(destination)) > 0),
  trip_type         text check (trip_type in ('local', 'outstation')),
  city_tier         smallint check (city_tier in (1, 2, 3)),
  start_date        date not null,
  end_date          date not null,
  estimated_cost    numeric not null default 0 check (estimated_cost >= 0),
  advance_requested numeric not null default 0 check (advance_requested >= 0),
  notes             text,
  status            text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  current_step      smallint,
  created_at        timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists travel_requests_org_idx on public.travel_requests (org_id, created_at desc);
alter table public.travel_requests enable row level security;

create or replace function public.set_request_org()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.org_id := (select org_id from public.profiles where id = new.user_id);
    if new.org_id is null then raise exception 'Join an organization first'; end if;
    new.status := 'pending'; new.current_step := null;
  else
    new.org_id := old.org_id; new.user_id := old.user_id;
    if current_setting('billflow.bypass', true) is distinct from 'on' then
      -- owners may only cancel; everything else goes through act_on_request
      if new.status is distinct from old.status and not (new.status = 'cancelled' and old.status in ('pending', 'approved')) then
        raise exception 'Use the approval queue to approve or reject travel requests';
      end if;
      new.current_step := case when new.status = 'cancelled' then null else old.current_step end;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists set_request_org on public.travel_requests;
create trigger set_request_org before insert or update on public.travel_requests
  for each row execute function public.set_request_org();

drop policy if exists "TR: view" on public.travel_requests;
create policy "TR: view" on public.travel_requests for select using (
  org_id = public.my_org() and (user_id = auth.uid() or public.has_role(array['admin', 'finance'])
    or exists (select 1 from public.profiles p where p.id = travel_requests.user_id and p.manager_id = auth.uid())));
drop policy if exists "TR: create own" on public.travel_requests;
create policy "TR: create own" on public.travel_requests for insert
  with check (user_id = auth.uid() and public.my_org() is not null);
drop policy if exists "TR: owner edits pending / cancels" on public.travel_requests;
create policy "TR: owner edits pending / cancels" on public.travel_requests for update
  using (user_id = auth.uid() and status in ('pending', 'approved'))
  with check (user_id = auth.uid());

-- 2. APPROVAL CHAIN NOW COVERS CLAIMS *OR* REQUESTS ───────────────────────────
alter table public.claim_approvals alter column claim_id drop not null;
alter table public.claim_approvals add column if not exists request_id uuid references public.travel_requests on delete cascade;
alter table public.claim_approvals drop constraint if exists claim_approvals_one_subject;
alter table public.claim_approvals add constraint claim_approvals_one_subject check ((claim_id is null) <> (request_id is null));
create unique index if not exists claim_approvals_request_step on public.claim_approvals (request_id, step_no) where request_id is not null;

create or replace function public.can_act_on_step(s public.claim_approvals)
returns boolean language sql stable security definer set search_path = public as $$
  select s.status = 'pending' and s.org_id = public.my_org()
    and coalesce((select user_id from public.claims where id = s.claim_id),
                 (select user_id from public.travel_requests where id = s.request_id)) <> auth.uid()
    and (
      case s.role
        when 'manager' then
          s.approver_id = auth.uid() or public.is_admin()
          or exists (select 1 from public.approval_delegations d
                     where d.delegator_id = s.approver_id and d.delegate_id = auth.uid()
                       and current_date between d.starts_on and d.ends_on)
        when 'finance' then
          public.has_role(array['finance', 'admin'])
          or exists (select 1 from public.approval_delegations d
                     join public.profiles p on p.id = d.delegator_id and p.role in ('finance', 'admin')
                     where d.delegate_id = auth.uid() and d.org_id = s.org_id
                       and current_date between d.starts_on and d.ends_on)
      end
    );
$$;

drop policy if exists "View approvals of visible claims" on public.claim_approvals;
create policy "View approvals of visible claims" on public.claim_approvals for select using (
  org_id = public.my_org() and (
    exists (select 1 from public.claims c where c.id = claim_approvals.claim_id)
    or exists (select 1 from public.travel_requests r where r.id = claim_approvals.request_id)));

create or replace function public.build_request_chain(p_req uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.travel_requests%rowtype; o public.organizations%rowtype; mgr uuid; n smallint := 0;
begin
  select * into r from public.travel_requests where id = p_req;
  select * into o from public.organizations where id = r.org_id;
  delete from public.claim_approvals where request_id = p_req;
  select manager_id into mgr from public.profiles where id = r.user_id;
  if o.require_manager_step and mgr is not null then
    n := n + 1;
    insert into public.claim_approvals (org_id, request_id, step_no, role, approver_id, status)
      values (r.org_id, r.id, n, 'manager', mgr, 'pending');
  end if;
  if (r.estimated_cost >= coalesce(o.finance_step_min_amount, 0)) or r.advance_requested > 0 or n = 0 then
    n := n + 1;
    insert into public.claim_approvals (org_id, request_id, step_no, role, status)
      values (r.org_id, r.id, n, 'finance', case when n = 1 then 'pending' else 'waiting' end);
  end if;
  perform set_config('billflow.bypass', 'on', true);
  update public.travel_requests set current_step = 1 where id = p_req;
  perform set_config('billflow.bypass', 'off', true);
end;
$$;

create or replace function public.on_request_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_setting('billflow.bypass', true) = 'on' then return null; end if;
  if tg_op = 'INSERT' then
    perform public.build_request_chain(new.id);
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    update public.claim_approvals set status = 'skipped' where request_id = new.id and status in ('pending', 'waiting');
  elsif new.status = 'pending' and (to_jsonb(new) - 'current_step') <> (to_jsonb(old) - 'current_step') then
    perform public.build_request_chain(new.id);   -- owner edited → restart
  end if;
  return null;
end;
$$;
drop trigger if exists on_request_change on public.travel_requests;
create trigger on_request_change after insert or update on public.travel_requests
  for each row execute function public.on_request_change();

create or replace function public.act_on_request(p_req uuid, p_action text, p_comment text default null)
returns text language plpgsql security definer set search_path = public as $$
declare s public.claim_approvals; nxt public.claim_approvals; res text;
begin
  if p_action not in ('approve', 'reject') then raise exception 'Unknown action'; end if;
  select a.* into s from public.claim_approvals a
    join public.travel_requests r on r.id = a.request_id and r.current_step = a.step_no and r.status = 'pending'
    where a.request_id = p_req for update of a;
  if not found then raise exception 'No pending approval step for this request'; end if;
  if not public.can_act_on_step(s) then raise exception 'You are not allowed to act on this step'; end if;
  if p_action = 'reject' and coalesce(trim(p_comment), '') = '' then raise exception 'Please give a reason for rejecting'; end if;
  update public.claim_approvals set status = case p_action when 'approve' then 'approved' else 'rejected' end,
    acted_by = auth.uid(), acted_at = now(), comment = nullif(trim(p_comment), '') where id = s.id;
  perform set_config('billflow.bypass', 'on', true);
  if p_action = 'reject' then
    update public.claim_approvals set status = 'skipped' where request_id = p_req and step_no > s.step_no;
    update public.travel_requests set status = 'rejected', current_step = null where id = p_req; res := 'rejected';
  else
    select * into nxt from public.claim_approvals where request_id = p_req and step_no = s.step_no + 1;
    if found then
      update public.claim_approvals set status = 'pending' where id = nxt.id;
      update public.travel_requests set current_step = nxt.step_no where id = p_req; res := 'pending';
    else
      update public.travel_requests set status = 'approved', current_step = null where id = p_req; res := 'approved';
    end if;
  end if;
  perform set_config('billflow.bypass', 'off', true);
  return res;
end;
$$;

-- act_on_claim must only pick claim steps now
create or replace function public.act_on_claim(p_claim uuid, p_action text, p_comment text default null)
returns text language plpgsql security definer set search_path = public as $$
declare s public.claim_approvals; nxt public.claim_approvals; new_status text;
begin
  if p_action not in ('approve', 'reject') then raise exception 'Unknown action'; end if;
  select a.* into s from public.claim_approvals a
    join public.claims c on c.id = a.claim_id and c.current_step = a.step_no
    where a.claim_id = p_claim for update of a;
  if not found then raise exception 'No pending approval step for this claim'; end if;
  if not public.can_act_on_step(s) then raise exception 'You are not allowed to act on this step'; end if;
  if p_action = 'reject' and coalesce(trim(p_comment), '') = '' then raise exception 'Please give a reason for rejecting'; end if;
  update public.claim_approvals set status = case p_action when 'approve' then 'approved' else 'rejected' end,
    acted_by = auth.uid(), acted_at = now(), comment = nullif(trim(p_comment), '') where id = s.id;
  perform set_config('billflow.bypass', 'on', true);
  if p_action = 'reject' then
    update public.claim_approvals set status = 'skipped' where claim_id = p_claim and step_no > s.step_no;
    update public.claims set status = 'rejected', current_step = null where id = p_claim; new_status := 'rejected';
  else
    select * into nxt from public.claim_approvals where claim_id = p_claim and step_no = s.step_no + 1;
    if found then
      update public.claim_approvals set status = 'pending' where id = nxt.id;
      update public.claims set current_step = nxt.step_no where id = p_claim; new_status := 'pending';
    else
      update public.claims set status = 'approved', current_step = null where id = p_claim; new_status := 'approved';
    end if;
  end if;
  perform set_config('billflow.bypass', 'off', true);
  return new_status;
end;
$$;

-- Queue: claims and travel requests, each tagged with "kind"
create or replace function public.my_approval_queue()
returns setof jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(a) || jsonb_build_object(
           'kind', 'claim',
           'claim', to_jsonb(c),
           'receipts', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'file_name', r.file_name, 'storage_path', r.storage_path, 'ocr_amount', r.ocr_amount, 'ocr_vendor', r.ocr_vendor)), '[]'::jsonb)
                        from public.claim_receipts r where r.claim_id = c.id),
           'employee', (select jsonb_build_object('employee_name', p.employee_name, 'email', p.email, 'department', p.department, 'grade', p.grade) from public.profiles p where p.id = c.user_id),
           'chain', (select jsonb_agg(to_jsonb(x) || jsonb_build_object('approver_name',
                       (select coalesce(q.employee_name, q.email) from public.profiles q where q.id = coalesce(x.acted_by, x.approver_id))) order by x.step_no)
                     from public.claim_approvals x where x.claim_id = c.id))
  from public.claim_approvals a
  join public.claims c on c.id = a.claim_id and c.current_step = a.step_no and c.status = 'pending'
  where a.org_id = public.my_org() and public.can_act_on_step(a)
  union all
  select to_jsonb(a) || jsonb_build_object(
           'kind', 'request',
           'request', to_jsonb(t),
           'employee', (select jsonb_build_object('employee_name', p.employee_name, 'email', p.email, 'department', p.department, 'grade', p.grade) from public.profiles p where p.id = t.user_id),
           'chain', (select jsonb_agg(to_jsonb(x) || jsonb_build_object('approver_name',
                       (select coalesce(q.employee_name, q.email) from public.profiles q where q.id = coalesce(x.acted_by, x.approver_id))) order by x.step_no)
                     from public.claim_approvals x where x.request_id = t.id))
  from public.claim_approvals a
  join public.travel_requests t on t.id = a.request_id and t.current_step = a.step_no and t.status = 'pending'
  where a.org_id = public.my_org() and public.can_act_on_step(a)
  order by 1;
$$;

revoke all on function public.act_on_request(uuid, text, text), public.build_request_chain(uuid) from public, anon;
grant execute on function public.act_on_request(uuid, text, text), public.my_approval_queue() to authenticated;

-- 3. CASH ADVANCE RECORDS ─────────────────────────────────────────────────────
create table if not exists public.cash_advances (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organizations on delete cascade,
  user_id          uuid not null references public.profiles on delete cascade,  -- employee who received it
  request_id       uuid references public.travel_requests on delete set null,
  amount           numeric not null check (amount > 0),
  issued_on        date not null default current_date,
  method           text not null default 'cash' check (method in ('cash', 'bank_transfer', 'cheque', 'other')),
  reference        text,
  note             text,
  recorded_by      uuid references public.profiles on delete set null,
  status           text not null default 'outstanding' check (status in ('outstanding', 'settled', 'void')),
  settled_claim_id uuid references public.claims on delete set null,
  settled_at       timestamptz,
  created_at       timestamptz not null default now()
);
create index if not exists cash_advances_user_idx on public.cash_advances (org_id, user_id, status);
alter table public.cash_advances enable row level security;

drop policy if exists "Advances: view own or finance" on public.cash_advances;
create policy "Advances: view own or finance" on public.cash_advances for select
  using (org_id = public.my_org() and (user_id = auth.uid() or public.has_role(array['finance', 'admin'])));
drop policy if exists "Advances: finance records" on public.cash_advances;
create policy "Advances: finance records" on public.cash_advances for insert
  with check (org_id = public.my_org() and public.has_role(array['finance', 'admin'])
              and recorded_by = auth.uid() and status = 'outstanding' and settled_claim_id is null
              and (select org_id from public.profiles where id = user_id) = public.my_org()
              and (request_id is null or exists (select 1 from public.travel_requests r
                     where r.id = request_id and r.user_id = cash_advances.user_id and r.status = 'approved')));
drop policy if exists "Advances: finance voids" on public.cash_advances;
create policy "Advances: finance voids" on public.cash_advances for update
  using (org_id = public.my_org() and public.has_role(array['finance', 'admin']) and status = 'outstanding')
  with check (org_id = public.my_org() and status in ('outstanding', 'void'));

-- claims ↔ advance / request links
alter table public.claims
  add column if not exists advance_id uuid references public.cash_advances on delete set null,
  add column if not exists travel_request_id uuid references public.travel_requests on delete set null;
create unique index if not exists claims_advance_once on public.claims (advance_id) where advance_id is not null;

create or replace function public.apply_claim_advance()
returns trigger language plpgsql security definer set search_path = public as $$
declare a public.cash_advances%rowtype; r public.travel_requests%rowtype;
begin
  if new.travel_request_id is not null and (tg_op = 'INSERT' or new.travel_request_id is distinct from old.travel_request_id) then
    select * into r from public.travel_requests where id = new.travel_request_id;
    if not found or r.user_id <> new.user_id or r.status <> 'approved' then
      raise exception 'Travel request must be your own and approved';
    end if;
  end if;
  if new.advance_id is not null then
    select * into a from public.cash_advances where id = new.advance_id;
    if not found or a.user_id <> new.user_id or (a.status <> 'outstanding' and a.settled_claim_id is distinct from new.id) then
      raise exception 'Advance must be your own outstanding advance';
    end if;
    new.advance_bill := a.amount;      -- recorded amount wins over typed amount
  elsif tg_op = 'UPDATE' and old.advance_id is not null then
    new.advance_bill := 0;
  end if;
  return new;
end;
$$;
-- must run before recalc_claim_totals (alphabetical): "apply_…" < "recalc_…"
drop trigger if exists apply_claim_advance on public.claims;
create trigger apply_claim_advance before insert or update on public.claims
  for each row execute function public.apply_claim_advance();

-- Settle when the claim is paid; release if the claim is rejected or unlinked.
create or replace function public.settle_claim_advance()
returns trigger language plpgsql security definer set search_path = public as $$
declare prev text;
begin
  if new.advance_id is not null and new.status = 'paid' and old.status is distinct from 'paid' then
    update public.cash_advances set status = 'settled', settled_claim_id = new.id, settled_at = now() where id = new.advance_id;
  end if;
  if old.advance_id is not null and (new.advance_id is distinct from old.advance_id) then
    update public.cash_advances set status = 'outstanding', settled_claim_id = null, settled_at = null
      where id = old.advance_id and status = 'settled' and settled_claim_id = new.id;
  end if;
  if new.status = 'rejected' and new.advance_id is not null then
    prev := current_setting('billflow.bypass', true);
    perform set_config('billflow.bypass', 'on', true);
    update public.claims set advance_id = null where id = new.id;   -- advance becomes linkable again
    perform set_config('billflow.bypass', coalesce(prev, 'off'), true);
  end if;
  return null;
end;
$$;
drop trigger if exists settle_claim_advance on public.claims;
create trigger settle_claim_advance after update on public.claims
  for each row execute function public.settle_claim_advance();

-- exclude link columns that triggers rewrite from history comparison handled by bypass;
-- outstanding balance per employee
create or replace view public.advance_balances with (security_invoker = true) as
  select org_id, user_id, sum(amount) filter (where status = 'outstanding') as outstanding,
         count(*) filter (where status = 'outstanding') as outstanding_count
  from public.cash_advances group by org_id, user_id;

-- reminders view now also covers travel requests
drop view if exists public.pending_approval_reminders;
create view public.pending_approval_reminders with (security_invoker = true) as
  select a.id, a.org_id, a.claim_id, a.request_id, a.step_no, a.role, a.approver_id,
         coalesce(c.user_id, t.user_id) as user_id, coalesce(c.purpose, t.purpose) as purpose,
         coalesce(c.total_amount, t.estimated_cost) as amount,
         now() - coalesce((select max(p.acted_at) from public.claim_approvals p
                           where (p.claim_id = a.claim_id or p.request_id = a.request_id)), a.created_at) as waiting_for
  from public.claim_approvals a
  left join public.claims c on c.id = a.claim_id and c.current_step = a.step_no and c.status = 'pending'
  left join public.travel_requests t on t.id = a.request_id and t.current_step = a.step_no and t.status = 'pending'
  where a.status = 'pending' and (c.id is not null or t.id is not null)
    and now() - coalesce((select max(p.acted_at) from public.claim_approvals p
                          where (p.claim_id = a.claim_id or p.request_id = a.request_id)), a.created_at) > interval '24 hours';

notify pgrst, 'reload schema';
-- BILLFLOW 009 — organization settings (rename + approval options), admin only.
create or replace function public.update_org_settings(p_name text, p_require_manager boolean, p_finance_min numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only admins can change organization settings'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Organization name is too short'; end if;
  if coalesce(p_finance_min, 0) < 0 then raise exception 'Amount must be zero or more'; end if;
  update public.organizations
     set name = trim(p_name), require_manager_step = coalesce(p_require_manager, true),
         finance_step_min_amount = coalesce(p_finance_min, 0)
   where id = public.my_org();
end;
$$;
revoke all on function public.update_org_settings(text, boolean, numeric) from public, anon;
grant execute on function public.update_org_settings(text, boolean, numeric) to authenticated;
notify pgrst, 'reload schema';
-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 010 — BUDGETS + SPEND ANALYTICS
-- budgets: monthly amount per org, optionally per department and/or project.
-- spend_analytics(from, to): one JSON document for the Analytics page
-- (finance/admin only). Rejected claims are excluded; pending ones count.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.claims add column if not exists project text;

create table if not exists public.budgets (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations on delete cascade,
  month       date not null check (extract(day from month) = 1),
  department  text,            -- null = whole organization
  project     text,            -- null = all projects
  amount      numeric not null check (amount >= 0),
  created_by  uuid references public.profiles on delete set null,
  created_at  timestamptz not null default now()
);
create unique index if not exists budgets_uniq on public.budgets (org_id, month, coalesce(department, ''), coalesce(project, ''));
alter table public.budgets enable row level security;
drop policy if exists "Budgets: finance reads" on public.budgets;
create policy "Budgets: finance reads" on public.budgets for select
  using (org_id = public.my_org() and public.has_role(array['finance', 'admin']));
drop policy if exists "Budgets: finance writes" on public.budgets;
create policy "Budgets: finance writes" on public.budgets for all
  using (org_id = public.my_org() and public.has_role(array['finance', 'admin']))
  with check (org_id = public.my_org() and public.has_role(array['finance', 'admin']));

-- Per-claim category split
create or replace function public.claim_categories(c public.claims)
returns table (category text, amount numeric) language plpgsql stable as $$
begin
  return query
    select 'transport'::text, coalesce((select sum(public.safe_num(e->>'amount')) from jsonb_array_elements(coalesce(c.itinerary, '[]')) e), 0)
    union all select 'meals', coalesce(c.dinner, 0)
    union all select 'mileage', coalesce(c.mileage_amount, 0)
    union all select case when e->>'name' ~* '(hotel|room|accommodation|lodg|resort)' then 'hotel' else 'other' end, public.safe_num(e->>'amount')
      from jsonb_array_elements(coalesce(c.extra_costs, '[]')) e;
end;
$$;

create or replace function public.analytics_claims(o uuid, p_from date, p_to date)
returns table (id uuid, user_id uuid, total_amount numeric, claim_date date, flagged boolean, dept text, proj text, person text)
language sql stable security definer set search_path = public as $$
  select c.id, c.user_id, c.total_amount, c.claim_date,
         jsonb_array_length(coalesce(c.policy_flags, '[]')) + jsonb_array_length(coalesce(c.fraud_flags, '[]')) > 0,
         coalesce(nullif(trim(c.department), ''), p.department, 'Unassigned'),
         coalesce(nullif(trim(c.project), ''), 'No project'),
         coalesce(p.employee_name, c.employee_name, p.email)
  from public.claims c left join public.profiles p on p.id = c.user_id
  where c.org_id = o and c.status <> 'rejected' and c.claim_date between p_from and p_to;
$$;
revoke all on function public.analytics_claims(uuid, date, date) from public, anon, authenticated;

create or replace function public.spend_analytics(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.my_org(); len int; m0 date := date_trunc('month', p_from)::date;
        v_total numeric; v_prev numeric; v_n int; v_flag int; v_budget numeric;
        v_monthly jsonb; v_dept jsonb; v_proj jsonb; v_cat jsonb; v_top jsonb;
begin
  if not public.has_role(array['finance', 'admin']) then raise exception 'Analytics is for finance and admins'; end if;
  len := greatest(p_to - p_from, 1);
  select coalesce(sum(a.total_amount), 0), count(*), count(*) filter (where a.flagged)
    into v_total, v_n, v_flag from public.analytics_claims(o, p_from, p_to) a;
  select coalesce(sum(a.total_amount), 0) into v_prev from public.analytics_claims(o, p_from - len, p_from - 1) a;

  -- month budget = org-wide row if present, else the sum of department rows
  select coalesce(jsonb_agg(jsonb_build_object('month', mm.m, 'actual', mm.actual, 'budget', mm.budget) order by mm.m), '[]'),
         coalesce(sum(mm.budget), 0)
    into v_monthly, v_budget
  from (
    select g.m,
      coalesce((select sum(a.total_amount) from public.analytics_claims(o, p_from, p_to) a where date_trunc('month', a.claim_date) = g.m), 0) actual,
      coalesce((select sum(b.amount) from public.budgets b where b.org_id = o and b.month = g.m and b.department is null and b.project is null),
               (select sum(b.amount) from public.budgets b where b.org_id = o and b.month = g.m and b.department is not null and b.project is null), 0) budget
    from (select generate_series(m0, date_trunc('month', p_to)::date, interval '1 month')::date m) g
  ) mm;

  select coalesce(jsonb_agg(jsonb_build_object('name', d.name, 'actual', d.actual, 'budget', d.budget) order by d.actual desc, d.name), '[]') into v_dept
  from (
    select coalesce(ca.dept, bd.department) name, coalesce(ca.a, 0) actual, coalesce(bd.b, 0) budget
    from (select a.dept, sum(a.total_amount) a from public.analytics_claims(o, p_from, p_to) a group by a.dept) ca
    full join (select b.department, sum(b.amount) b from public.budgets b
               where b.org_id = o and b.month between m0 and p_to and b.department is not null and b.project is null group by b.department) bd
      on bd.department = ca.dept
  ) d;

  select coalesce(jsonb_agg(jsonb_build_object('name', d.name, 'actual', d.actual, 'budget', d.budget) order by d.actual desc, d.name), '[]') into v_proj
  from (
    select coalesce(cp.proj, bp.project) name, coalesce(cp.a, 0) actual, coalesce(bp.b, 0) budget
    from (select a.proj, sum(a.total_amount) a from public.analytics_claims(o, p_from, p_to) a group by a.proj) cp
    full join (select b.project, sum(b.amount) b from public.budgets b
               where b.org_id = o and b.month between m0 and p_to and b.project is not null group by b.project) bp
      on bp.project = cp.proj
  ) d;

  select coalesce(jsonb_object_agg(z.category, z.amt), '{}') into v_cat
  from (select k.category, sum(k.amount) amt
        from public.claims c join public.analytics_claims(o, p_from, p_to) a on a.id = c.id,
             lateral public.claim_categories(c) k group by k.category) z;

  select coalesce(jsonb_agg(jsonb_build_object('name', t.person, 'department', t.dept, 'trips', t.trips, 'amount', t.amt) order by t.amt desc), '[]') into v_top
  from (select a.person, max(a.dept) dept, count(*) trips, sum(a.total_amount) amt
        from public.analytics_claims(o, p_from, p_to) a group by a.user_id, a.person order by 4 desc limit 8) t;

  return jsonb_build_object('from', p_from, 'to', p_to, 'total', v_total, 'previous_total', v_prev, 'claims', v_n,
    'flagged', v_flag, 'budget', v_budget, 'monthly', v_monthly, 'by_department', v_dept, 'by_project', v_proj,
    'by_category', v_cat, 'top_travellers', v_top);
end;
$$;
revoke all on function public.spend_analytics(date, date) from public, anon;
grant execute on function public.spend_analytics(date, date) to authenticated;
notify pgrst, 'reload schema';
-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 011 — AUDIT LOG
-- Row-level triggers on key tables record who changed what (only changed
-- columns are stored). Admins of the org can read it; nobody can edit it.
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.audit_log (
  id          bigserial primary key,
  org_id      uuid,
  table_name  text not null,
  row_id      text,
  action      text not null check (action in ('insert', 'update', 'delete')),
  actor_id    uuid,
  actor_email text,
  changes     jsonb not null default '{}'::jsonb,   -- {col: {old, new}} (insert: new only, delete: old only)
  at          timestamptz not null default now()
);
create index if not exists audit_log_org_at on public.audit_log (org_id, at desc);
create index if not exists audit_log_row on public.audit_log (table_name, row_id);
alter table public.audit_log enable row level security;
drop policy if exists "Audit: admins read" on public.audit_log;
create policy "Audit: admins read" on public.audit_log for select using (org_id = public.my_org() and public.is_admin());
revoke insert, update, delete on public.audit_log from authenticated, anon;

create or replace function public.audit_row()
returns trigger language plpgsql security definer set search_path = public as $$
declare o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
        n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
        hide text[] := array['token', 'ocr_text', 'previous_data', 'updated_at'];
        diff jsonb := '{}'; k text; org uuid;
begin
  o := o - hide; n := n - hide;
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      if (o->k) is distinct from (n->k) then diff := diff || jsonb_build_object(k, jsonb_build_object('old', o->k, 'new', n->k)); end if;
    end loop;
    if diff = '{}' then return null; end if;
  elsif tg_op = 'INSERT' then diff := n;
  else diff := o; end if;
  org := case when tg_table_name = 'organizations' then coalesce(n->>'id', o->>'id')::uuid
              else coalesce(n->>'org_id', o->>'org_id')::uuid end;
  insert into public.audit_log (org_id, table_name, row_id, action, actor_id, actor_email, changes)
  values (org, tg_table_name, coalesce(n->>'id', o->>'id'), lower(tg_op), auth.uid(),
          (select email from auth.users where id = auth.uid()), diff);
  return null;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['claims', 'profiles', 'organizations', 'travel_policies', 'claim_approvals', 'org_invites',
                           'approval_delegations', 'travel_requests', 'cash_advances', 'claim_receipts', 'budgets'] loop
    execute format('drop trigger if exists zz_audit on public.%I', t);
    execute format('create trigger zz_audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;
notify pgrst, 'reload schema';
-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 012 — LANGUAGE PREFERENCE + CSV EMPLOYEE IMPORT
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.profiles add column if not exists locale text not null default 'en';
alter table public.profiles drop constraint if exists profiles_locale_check;
alter table public.profiles add constraint profiles_locale_check check (locale in ('en', 'bn'));

-- Bulk invite from CSV rows: [{email, role, grade, manager_email}]. Admin only.
-- Each row is handled on its own; returns [{email, status, token?, error?}].
create or replace function public.bulk_invite(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; out jsonb := '[]'; em text; rl text; mgr uuid; tok text;
begin
  if not public.is_admin() then raise exception 'Only admins can import members'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'Send an array of at most 500 rows'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    em := lower(trim(coalesce(r->>'email', '')));
    rl := lower(coalesce(nullif(trim(r->>'role'), ''), 'user'));
    begin
      if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Invalid email'; end if;
      if rl = 'employee' then rl := 'user'; end if;
      if rl not in ('user', 'manager', 'finance', 'admin') then raise exception 'Unknown role "%"', rl; end if;
      if exists (select 1 from public.profiles where lower(email) = em and org_id = public.my_org()) then raise exception 'Already a member'; end if;
      if exists (select 1 from public.org_invites where lower(email) = em and org_id = public.my_org() and accepted_at is null and expires_at > now()) then raise exception 'Already invited'; end if;
      mgr := null;
      if coalesce(trim(r->>'manager_email'), '') <> '' then
        select id into mgr from public.profiles where lower(email) = lower(trim(r->>'manager_email')) and org_id = public.my_org();
        if mgr is null then raise exception 'Manager % is not a member yet', r->>'manager_email'; end if;
      end if;
      tok := public.invite_member(em, rl, mgr, r->>'grade');
      out := out || jsonb_build_object('email', em, 'status', 'invited', 'token', tok);
    exception when others then
      out := out || jsonb_build_object('email', em, 'status', 'error', 'error', sqlerrm);
    end;
  end loop;
  return out;
end;
$$;
revoke all on function public.bulk_invite(jsonb) from public, anon;
grant execute on function public.bulk_invite(jsonb) to authenticated;
notify pgrst, 'reload schema';
-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 013 — EMAIL NOTIFICATION OUTBOX
-- Triggers write rows to notification_outbox; the Edge Function
-- supabase/functions/send-notifications delivers them (Resend, or "log" when no
-- key is configured) and also queues 24h approval reminders.
-- Events: approval_needed (claim/request submitted or moved to next step),
--         claim_approved / claim_rejected / claim_paid, request_approved /
--         request_rejected, invite, reminder.
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.notification_outbox (
  id          bigserial primary key,
  org_id      uuid,
  event       text not null,
  to_email    text not null,
  to_name     text,
  subject     text not null,
  body        text not null,
  link        text,            -- path inside the app, e.g. /approvals
  ref_id      uuid,            -- claim / request / invite / approval step id
  status      text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'skipped')),
  attempts    int not null default 0,
  error       text,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz
);
create index if not exists notification_outbox_queued on public.notification_outbox (status, created_at) where status = 'queued';
alter table public.notification_outbox enable row level security;
drop policy if exists "Outbox: admins read" on public.notification_outbox;
create policy "Outbox: admins read" on public.notification_outbox for select using (org_id = public.my_org() and public.is_admin());

alter table public.organizations add column if not exists notifications_enabled boolean not null default true;

create or replace function public.queue_email(p_org uuid, p_event text, p_to uuid, p_subject text, p_body text, p_link text, p_ref uuid)
returns void language plpgsql security definer set search_path = public as $$
declare em text; nm text;
begin
  if not coalesce((select notifications_enabled from public.organizations where id = p_org), true) then return; end if;
  select email, employee_name into em, nm from public.profiles where id = p_to;
  if em is null then return; end if;
  insert into public.notification_outbox (org_id, event, to_email, to_name, subject, body, link, ref_id)
  values (p_org, p_event, em, nm, p_subject, p_body, p_link, p_ref);
end;
$$;
revoke all on function public.queue_email(uuid, text, uuid, text, text, text, uuid) from public, anon, authenticated;

-- A step became pending → tell whoever can act on it
create or replace function public.notify_step_pending()
returns trigger language plpgsql security definer set search_path = public as $$
declare who text; what text; owner uuid; r record;
begin
  if new.status <> 'pending' or (tg_op = 'UPDATE' and old.status = 'pending') then return null; end if;
  if new.claim_id is not null then
    select c.user_id, format('claim "%s" (৳%s)', c.purpose, c.total_amount) into owner, what from public.claims c where c.id = new.claim_id;
  else
    select t.user_id, format('travel request to %s (est. ৳%s)', t.destination, t.estimated_cost) into owner, what from public.travel_requests t where t.id = new.request_id;
  end if;
  select coalesce(employee_name, email) into who from public.profiles where id = owner;
  for r in
    select p.id from public.profiles p
    where p.org_id = new.org_id and p.id <> owner and (
      (new.role = 'manager' and p.id = new.approver_id)
      or (new.role = 'finance' and p.role in ('finance', 'admin')))
  loop
    perform public.queue_email(new.org_id, 'approval_needed', r.id,
      format('Approval needed: %s', what),
      format('%s submitted a %s. It is waiting for your %s approval.', who, what, new.role), '/approvals', new.id);
  end loop;
  return null;
end;
$$;
drop trigger if exists notify_step_pending on public.claim_approvals;
create trigger notify_step_pending after insert or update of status on public.claim_approvals
  for each row execute function public.notify_step_pending();

-- Claim outcome → tell the employee
create or replace function public.notify_claim_status()
returns trigger language plpgsql security definer set search_path = public as $$
declare why text;
begin
  if new.status is not distinct from old.status or new.status not in ('approved', 'rejected', 'paid') then return null; end if;
  if new.status = 'rejected' then
    select comment into why from public.claim_approvals where claim_id = new.id and status = 'rejected' order by acted_at desc limit 1;
  end if;
  perform public.queue_email(new.org_id, 'claim_' || new.status, new.user_id,
    format('Your claim "%s" was %s', new.purpose, new.status),
    format('Your claim "%s" for ৳%s was %s.%s', new.purpose, new.total_amount, new.status,
           case when why is not null then ' Reason: ' || why else '' end), '/history', new.id);
  return null;
end;
$$;
drop trigger if exists notify_claim_status on public.claims;
create trigger notify_claim_status after update of status on public.claims
  for each row execute function public.notify_claim_status();

create or replace function public.notify_request_status()
returns trigger language plpgsql security definer set search_path = public as $$
declare why text;
begin
  if new.status is not distinct from old.status or new.status not in ('approved', 'rejected') then return null; end if;
  if new.status = 'rejected' then
    select comment into why from public.claim_approvals where request_id = new.id and status = 'rejected' order by acted_at desc limit 1;
  end if;
  perform public.queue_email(new.org_id, 'request_' || new.status, new.user_id,
    format('Your travel request to %s was %s', new.destination, new.status),
    format('Your trip to %s (%s – %s) was %s.%s', new.destination, new.start_date, new.end_date, new.status,
           case when why is not null then ' Reason: ' || why else '' end), '/requests', new.id);
  return null;
end;
$$;
drop trigger if exists notify_request_status on public.travel_requests;
create trigger notify_request_status after update of status on public.travel_requests
  for each row execute function public.notify_request_status();

-- Invite → email the invitee (they have no profile yet, so insert directly)
create or replace function public.notify_invite()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not coalesce((select notifications_enabled from public.organizations where id = new.org_id), true) then return null; end if;
  insert into public.notification_outbox (org_id, event, to_email, subject, body, link, ref_id)
  values (new.org_id, 'invite', new.email,
    format('You are invited to %s on BillFlow', (select name from public.organizations where id = new.org_id)),
    'Sign up or sign in with this email address, then open the link to join.',
    '/onboarding?invite=' || new.token, new.id);
  return null;
end;
$$;
drop trigger if exists notify_invite on public.org_invites;
create trigger notify_invite after insert on public.org_invites
  for each row execute function public.notify_invite();

-- Called by the Edge Function (service role): queue one reminder per waiting
-- step per 24h. Returns how many were queued.
create or replace function public.queue_approval_reminders()
returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; p record;
begin
  for r in select * from public.pending_approval_reminders loop
    if exists (select 1 from public.notification_outbox where event = 'reminder' and ref_id = r.id and created_at > now() - interval '24 hours') then continue; end if;
    for p in select id from public.profiles where org_id = r.org_id and id <> r.user_id and (
              (r.role = 'manager' and id = r.approver_id) or (r.role = 'finance' and role in ('finance', 'admin'))) loop
      perform public.queue_email(r.org_id, 'reminder', p.id,
        format('Reminder: "%s" is still waiting for you', r.purpose),
        format('"%s" (৳%s) has been waiting for your %s approval for %s hours.', r.purpose, r.amount, r.role, floor(extract(epoch from r.waiting_for) / 3600)),
        '/approvals', r.id);
      n := n + 1;
    end loop;
  end loop;
  return n;
end;
$$;
revoke all on function public.queue_approval_reminders() from public, anon, authenticated;
notify pgrst, 'reload schema';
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
  set is_super_admin = true,
      org_id = null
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
    org_id, name, trip_type, breakfast_cap, lunch_cap, dinner_cap, per_diem_cap, hotel_cap, per_km_rate, max_claim_total, active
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


-- ─────────────────────────────────────────────────────────────────────────────

-- ─────────────────────────────────────────────────────────────────────────────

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

notify pgrst, 'reload schema';
-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 016 — SUPERADMIN DATA BACKUP & RESTORE SYSTEM
-- 1. Backup History Audit Table (`public.backup_history`)
-- 2. Full Platform / Single Tenant Export RPC (`public.super_export_backup`)
-- 3. Safe Non-Destructive / Overwrite Restore RPC (`public.super_restore_backup`)
-- 4. List Backup History RPC (`public.super_list_backup_history`)
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. BACKUP HISTORY LOG TABLE ──────────────────────────────────────────────────
create table if not exists public.backup_history (
  id             uuid primary key default gen_random_uuid(),
  created_by     uuid references auth.users(id) on delete set null,
  actor_email    text,
  action_type    text not null check (action_type in ('export_json', 'export_excel', 'restore')),
  scope          text not null default 'all', -- 'all' or org slug/name
  org_id         uuid references public.organizations(id) on delete set null,
  format         text not null default 'json',
  record_counts  jsonb not null default '{}'::jsonb,
  notes          text,
  created_at     timestamptz not null default now()
);

create index if not exists backup_history_created_idx on public.backup_history (created_at desc);
alter table public.backup_history enable row level security;

-- Only accessed via SECURITY DEFINER SuperAdmin RPCs

-- 2. LOG BACKUP EVENT HELPER RPC ───────────────────────────────────────────────
create or replace function public.super_log_backup_event(
  p_action_type text,
  p_scope text default 'all',
  p_org_id uuid default null,
  p_format text default 'json',
  p_record_counts jsonb default '{}'::jsonb,
  p_notes text default null
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_email text;
begin
  if not public.is_super_admin() then
    raise exception 'Access denied: Super Admin only';
  end if;

  select email into v_email from auth.users where id = auth.uid();

  insert into public.backup_history (
    created_by, actor_email, action_type, scope, org_id, format, record_counts, notes
  ) values (
    auth.uid(), v_email, p_action_type, coalesce(p_scope, 'all'), p_org_id, coalesce(p_format, 'json'), coalesce(p_record_counts, '{}'::jsonb), p_notes
  ) returning id into v_id;

  return v_id;
end;
$$;

-- 3. LIST BACKUP HISTORY RPC ───────────────────────────────────────────────────
create or replace function public.super_list_backup_history(p_limit int default 25)
returns table (
  id uuid,
  actor_email text,
  action_type text,
  scope text,
  org_id uuid,
  format text,
  record_counts jsonb,
  notes text,
  created_at timestamptz
) language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin() then
    raise exception 'Access denied: Super Admin only';
  end if;

  return query
  select
    b.id,
    b.actor_email,
    b.action_type,
    b.scope,
    b.org_id,
    b.format,
    b.record_counts,
    b.notes,
    b.created_at
  from public.backup_history b
  order by b.created_at desc
  limit greatest(1, least(coalesce(p_limit, 25), 100));
end;
$$;

-- 4. SUPERADMIN EXPORT BACKUP RPC ──────────────────────────────────────────────
create or replace function public.super_export_backup(
  p_org_id uuid default null,
  p_include_audit boolean default true,
  p_log_action text default 'export_json'
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_orgs jsonb;
  v_profiles jsonb;
  v_policies jsonb;
  v_claims jsonb;
  v_approvals jsonb;
  v_edits jsonb;
  v_deleted jsonb;
  v_receipts jsonb;
  v_requests jsonb;
  v_advances jsonb;
  v_budgets jsonb;
  v_delegations jsonb;
  v_invites jsonb;
  v_audit jsonb := '[]'::jsonb;
  v_counts jsonb;
  v_scope_label text := 'All Workspaces (Full Platform)';
  v_actor_email text;
begin
  if not public.is_super_admin() then
    raise exception 'Access denied: Super Admin only';
  end if;

  select email into v_actor_email from auth.users where id = auth.uid();

  if p_org_id is not null then
    select coalesce(name || ' (' || coalesce(slug, id::text) || ')', id::text)
      into v_scope_label
      from public.organizations
     where id = p_org_id;
    if v_scope_label is null then
      raise exception 'Workspace not found';
    end if;
  end if;

  -- 1. Organizations
  select coalesce(jsonb_agg(to_jsonb(o) order by o.created_at asc), '[]'::jsonb)
    into v_orgs
    from public.organizations o
   where p_org_id is null or o.id = p_org_id;

  -- 2. Profiles (include tenant profiles; if full backup, also include platform profiles)
  select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at asc), '[]'::jsonb)
    into v_profiles
    from public.profiles p
   where (p_org_id is null and (p.org_id is not null or p.is_super_admin = true))
      or (p_org_id is not null and p.org_id = p_org_id);

  -- 3. Travel Policies
  select coalesce(jsonb_agg(to_jsonb(tp) order by tp.created_at asc), '[]'::jsonb)
    into v_policies
    from public.travel_policies tp
   where p_org_id is null or tp.org_id = p_org_id;

  -- 4. Claims
  select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at asc), '[]'::jsonb)
    into v_claims
    from public.claims c
   where p_org_id is null or c.org_id = p_org_id;

  -- 5. Claim Approvals
  select coalesce(jsonb_agg(to_jsonb(ca) order by ca.created_at asc), '[]'::jsonb)
    into v_approvals
    from public.claim_approvals ca
   where p_org_id is null or ca.org_id = p_org_id;

  -- 6. Claim Edits
  select coalesce(jsonb_agg(to_jsonb(ce) order by ce.created_at asc), '[]'::jsonb)
    into v_edits
    from public.claim_edits ce
   where p_org_id is null or ce.org_id = p_org_id;

  -- 7. Deleted Claims
  select coalesce(jsonb_agg(to_jsonb(dc) order by dc.deleted_at asc), '[]'::jsonb)
    into v_deleted
    from public.deleted_claims dc
   where p_org_id is null or dc.org_id = p_org_id;

  -- 8. Claim Receipts (metadata)
  select coalesce(jsonb_agg(to_jsonb(cr) order by cr.created_at asc), '[]'::jsonb)
    into v_receipts
    from public.claim_receipts cr
   where p_org_id is null or cr.org_id = p_org_id;

  -- 9. Travel Requests
  select coalesce(jsonb_agg(to_jsonb(tr) order by tr.created_at asc), '[]'::jsonb)
    into v_requests
    from public.travel_requests tr
   where p_org_id is null or tr.org_id = p_org_id;

  -- 10. Cash Advances
  select coalesce(jsonb_agg(to_jsonb(adv) order by adv.created_at asc), '[]'::jsonb)
    into v_advances
    from public.cash_advances adv
   where p_org_id is null or adv.org_id = p_org_id;

  -- 11. Budgets
  select coalesce(jsonb_agg(to_jsonb(b) order by b.created_at asc), '[]'::jsonb)
    into v_budgets
    from public.budgets b
   where p_org_id is null or b.org_id = p_org_id;

  -- 12. Approval Delegations
  select coalesce(jsonb_agg(to_jsonb(ad) order by ad.created_at asc), '[]'::jsonb)
    into v_delegations
    from public.approval_delegations ad
   where p_org_id is null or ad.org_id = p_org_id;

  -- 13. Org Invites
  select coalesce(jsonb_agg(to_jsonb(oi) order by oi.created_at asc), '[]'::jsonb)
    into v_invites
    from public.org_invites oi
   where p_org_id is null or oi.org_id = p_org_id;

  -- 14. Audit Log (optional, capped at 5000 recent entries to prevent huge payloads)
  if coalesce(p_include_audit, true) then
    select coalesce(jsonb_agg(to_jsonb(al)), '[]'::jsonb)
      into v_audit
      from (
        select *
          from public.audit_log a
         where p_org_id is null or a.org_id = p_org_id
         order by a.at desc
         limit 5000
      ) al;
  end if;

  v_counts := jsonb_build_object(
    'organizations', jsonb_array_length(v_orgs),
    'profiles', jsonb_array_length(v_profiles),
    'travel_policies', jsonb_array_length(v_policies),
    'claims', jsonb_array_length(v_claims),
    'claim_approvals', jsonb_array_length(v_approvals),
    'claim_edits', jsonb_array_length(v_edits),
    'deleted_claims', jsonb_array_length(v_deleted),
    'claim_receipts', jsonb_array_length(v_receipts),
    'travel_requests', jsonb_array_length(v_requests),
    'cash_advances', jsonb_array_length(v_advances),
    'budgets', jsonb_array_length(v_budgets),
    'approval_delegations', jsonb_array_length(v_delegations),
    'org_invites', jsonb_array_length(v_invites),
    'audit_log', jsonb_array_length(v_audit)
  );

  if p_log_action is not null then
    insert into public.backup_history (
      created_by, actor_email, action_type, scope, org_id, format, record_counts
    ) values (
      auth.uid(),
      v_actor_email,
      case when p_log_action in ('export_json', 'export_excel') then p_log_action else 'export_json' end,
      v_scope_label,
      p_org_id,
      case when p_log_action = 'export_excel' then 'xlsx' else 'json' end,
      v_counts
    );
  end if;

  return jsonb_build_object(
    'schema_version', '1.0',
    'app', 'BillFlow SaaS',
    'exported_at', now(),
    'exported_by', v_actor_email,
    'scope', v_scope_label,
    'org_id', p_org_id,
    'counts', v_counts,
    'data', jsonb_build_object(
      'organizations', v_orgs,
      'profiles', v_profiles,
      'travel_policies', v_policies,
      'claims', v_claims,
      'claim_approvals', v_approvals,
      'claim_edits', v_edits,
      'deleted_claims', v_deleted,
      'claim_receipts', v_receipts,
      'travel_requests', v_requests,
      'cash_advances', v_advances,
      'budgets', v_budgets,
      'approval_delegations', v_delegations,
      'org_invites', v_invites,
      'audit_log', v_audit
    )
  );
end;
$$;

-- 5. SUPERADMIN RESTORE BACKUP RPC ─────────────────────────────────────────────
create or replace function public.super_restore_backup(
  p_backup jsonb,
  p_overwrite boolean default false
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_data jsonb;
  v_row jsonb;
  v_orgs_restored int := 0;
  v_profiles_restored int := 0;
  v_policies_restored int := 0;
  v_requests_restored int := 0;
  v_advances_restored int := 0;
  v_claims_restored int := 0;
  v_approvals_restored int := 0;
  v_edits_restored int := 0;
  v_deleted_restored int := 0;
  v_budgets_restored int := 0;
  v_delegations_restored int := 0;
  v_actor_email text;
  v_summary jsonb;
  v_uid uuid;
  v_email text;
begin
  if not public.is_super_admin() then
    raise exception 'Access denied: Super Admin only';
  end if;

  if p_backup is null or jsonb_typeof(p_backup) <> 'object' then
    raise exception 'Invalid backup payload: expected JSON object';
  end if;

  v_data := coalesce(p_backup->'data', p_backup);
  if jsonb_typeof(v_data) <> 'object' then
    raise exception 'Invalid backup payload: missing data section';
  end if;

  select email into v_actor_email from auth.users where id = auth.uid();

  -- Enable bypass flag so role/status protection triggers permit system restoration
  perform set_config('billflow.bypass', 'on', true);

  -- 1. Restore Organizations
  if jsonb_typeof(v_data->'organizations') = 'array' then
    for v_row in select * from jsonb_array_elements(v_data->'organizations') loop
      if (v_row->>'id') is not null then
        if p_overwrite then
          insert into public.organizations (
            id, name, slug, address, phone, logo_url, voucher_header, footer_note,
            sig_prepared_title, sig_checked_title, sig_verified_title, sig_approved_title,
            is_active, enabled_modules, require_manager_step, finance_step_min_amount,
            notifications_enabled, created_at
          ) values (
            (v_row->>'id')::uuid,
            coalesce(v_row->>'name', 'Restored Organization'),
            nullif(v_row->>'slug', ''),
            v_row->>'address',
            v_row->>'phone',
            v_row->>'logo_url',
            coalesce(v_row->>'voucher_header', 'Traveling Allowance'),
            coalesce(v_row->>'footer_note', 'System Verified & Formatted Document'),
            coalesce(v_row->>'sig_prepared_title', 'Prepared By'),
            coalesce(v_row->>'sig_checked_title', 'Checked By'),
            coalesce(v_row->>'sig_verified_title', 'Verified By'),
            coalesce(v_row->>'sig_approved_title', 'Approved By'),
            coalesce((v_row->>'is_active')::boolean, true),
            coalesce(v_row->'enabled_modules', '{"travel_requests": true, "advances": true, "mileage": true}'::jsonb),
            coalesce((v_row->>'require_manager_step')::boolean, true),
            coalesce((v_row->>'finance_step_min_amount')::numeric, 0),
            coalesce((v_row->>'notifications_enabled')::boolean, true),
            coalesce((v_row->>'created_at')::timestamptz, now())
          )
          on conflict (id) do update set
            name = excluded.name,
            address = excluded.address,
            phone = excluded.phone,
            logo_url = excluded.logo_url,
            voucher_header = excluded.voucher_header,
            footer_note = excluded.footer_note,
            sig_prepared_title = excluded.sig_prepared_title,
            sig_checked_title = excluded.sig_checked_title,
            sig_verified_title = excluded.sig_verified_title,
            sig_approved_title = excluded.sig_approved_title,
            is_active = excluded.is_active,
            enabled_modules = excluded.enabled_modules,
            require_manager_step = excluded.require_manager_step,
            finance_step_min_amount = excluded.finance_step_min_amount,
            notifications_enabled = excluded.notifications_enabled;
        else
          insert into public.organizations (
            id, name, slug, address, phone, logo_url, voucher_header, footer_note,
            sig_prepared_title, sig_checked_title, sig_verified_title, sig_approved_title,
            is_active, enabled_modules, require_manager_step, finance_step_min_amount,
            notifications_enabled, created_at
          ) values (
            (v_row->>'id')::uuid,
            coalesce(v_row->>'name', 'Restored Organization'),
            case
              when nullif(v_row->>'slug', '') is not null
               and not exists (select 1 from public.organizations where lower(slug) = lower(v_row->>'slug'))
              then v_row->>'slug'
              else null
            end,
            v_row->>'address',
            v_row->>'phone',
            v_row->>'logo_url',
            coalesce(v_row->>'voucher_header', 'Traveling Allowance'),
            coalesce(v_row->>'footer_note', 'System Verified & Formatted Document'),
            coalesce(v_row->>'sig_prepared_title', 'Prepared By'),
            coalesce(v_row->>'sig_checked_title', 'Checked By'),
            coalesce(v_row->>'sig_verified_title', 'Verified By'),
            coalesce(v_row->>'sig_approved_title', 'Approved By'),
            coalesce((v_row->>'is_active')::boolean, true),
            coalesce(v_row->'enabled_modules', '{"travel_requests": true, "advances": true, "mileage": true}'::jsonb),
            coalesce((v_row->>'require_manager_step')::boolean, true),
            coalesce((v_row->>'finance_step_min_amount')::numeric, 0),
            coalesce((v_row->>'notifications_enabled')::boolean, true),
            coalesce((v_row->>'created_at')::timestamptz, now())
          )
          on conflict (id) do nothing;
        end if;
        v_orgs_restored := v_orgs_restored + 1;
      end if;
    end loop;
  end if;

  -- 2. Restore Profiles (and ensure matching auth.users row exists so FK constraints succeed)
  if jsonb_typeof(v_data->'profiles') = 'array' then
    for v_row in select * from jsonb_array_elements(v_data->'profiles') loop
      if (v_row->>'id') is not null then
        v_uid := (v_row->>'id')::uuid;
        v_email := lower(trim(coalesce(v_row->>'email', '')));

        -- If auth.users doesn't have this user yet, provision a placeholder auth user
        if not exists (select 1 from auth.users where id = v_uid)
           and v_email <> ''
           and not exists (select 1 from auth.users where lower(email) = v_email) then
          insert into auth.users (
            instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
            confirmation_token, recovery_token, email_change, email_change_token_new,
            email_change_token_current, phone_change, phone_change_token, reauthentication_token
          ) values (
            '00000000-0000-0000-0000-000000000000',
            v_uid,
            'authenticated',
            'authenticated',
            v_email,
            extensions.crypt('Restored@12345', extensions.gen_salt('bf')),
            now(),
            '{"provider":"email","providers":["email"]}'::jsonb,
            jsonb_build_object('employee_name', coalesce(v_row->>'employee_name', 'Restored User')),
            coalesce((v_row->>'created_at')::timestamptz, now()),
            now(),
            '', '', '', '', '', '', '', ''
          ) on conflict do nothing;

          insert into auth.identities (
            id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
          ) values (
            gen_random_uuid(),
            v_uid,
            jsonb_build_object('sub', v_uid::text, 'email', v_email),
            'email',
            v_uid::text,
            now(),
            now(),
            now()
          ) on conflict do nothing;
        end if;

        if exists (select 1 from auth.users where id = v_uid) then
          insert into public.profiles (
            id, email, role, employee_name, employee_id, designation, department,
            org_id, grade, locale, is_active, phone, mfs_provider, mfs_number,
            permissions, created_at, updated_at
          ) values (
            v_uid,
            nullif(v_email, ''),
            coalesce(v_row->>'role', 'user'),
            v_row->>'employee_name',
            v_row->>'employee_id',
            v_row->>'designation',
            v_row->>'department',
            case when (v_row->>'org_id') is not null and exists (select 1 from public.organizations where id = (v_row->>'org_id')::uuid)
                 then (v_row->>'org_id')::uuid else null end,
            v_row->>'grade',
            coalesce(v_row->>'locale', 'en'),
            coalesce((v_row->>'is_active')::boolean, true),
            v_row->>'phone',
            coalesce(v_row->>'mfs_provider', 'cash'),
            v_row->>'mfs_number',
            coalesce(v_row->'permissions', '{"can_create_bill": true}'::jsonb),
            coalesce((v_row->>'created_at')::timestamptz, now()),
            now()
          )
          on conflict (id) do update set
            employee_name = case when p_overwrite then excluded.employee_name else coalesce(public.profiles.employee_name, excluded.employee_name) end,
            employee_id   = case when p_overwrite then excluded.employee_id else coalesce(public.profiles.employee_id, excluded.employee_id) end,
            designation   = case when p_overwrite then excluded.designation else coalesce(public.profiles.designation, excluded.designation) end,
            department    = case when p_overwrite then excluded.department else coalesce(public.profiles.department, excluded.department) end,
            org_id        = case when p_overwrite then excluded.org_id else coalesce(public.profiles.org_id, excluded.org_id) end,
            role          = case when p_overwrite and not public.profiles.is_super_admin then excluded.role else public.profiles.role end,
            grade         = case when p_overwrite then excluded.grade else coalesce(public.profiles.grade, excluded.grade) end,
            phone         = case when p_overwrite then excluded.phone else coalesce(public.profiles.phone, excluded.phone) end,
            mfs_provider  = case when p_overwrite then excluded.mfs_provider else coalesce(public.profiles.mfs_provider, excluded.mfs_provider) end,
            mfs_number    = case when p_overwrite then excluded.mfs_number else coalesce(public.profiles.mfs_number, excluded.mfs_number) end,
            permissions   = case when p_overwrite then excluded.permissions else coalesce(public.profiles.permissions, excluded.permissions) end;

          v_profiles_restored := v_profiles_restored + 1;
        end if;
      end if;
    end loop;

    -- Second pass on profiles to link manager_id safely
    for v_row in select * from jsonb_array_elements(v_data->'profiles') loop
      if (v_row->>'id') is not null and (v_row->>'manager_id') is not null then
        if exists (select 1 from public.profiles where id = (v_row->>'manager_id')::uuid) then
          update public.profiles
             set manager_id = (v_row->>'manager_id')::uuid
           where id = (v_row->>'id')::uuid
             and (p_overwrite or manager_id is null);
        end if;
      end if;
    end loop;
  end if;

  -- 3. Restore Travel Policies
  if jsonb_typeof(v_data->'travel_policies') = 'array' then
    for v_row in select * from jsonb_array_elements(v_data->'travel_policies') loop
      if (v_row->>'id') is not null and (v_row->>'org_id') is not null
         and exists (select 1 from public.organizations where id = (v_row->>'org_id')::uuid) then
        insert into public.travel_policies (
          id, org_id, name, grade, city_tier, trip_type,
          breakfast_cap, lunch_cap, dinner_cap, per_diem_cap, hotel_cap,
          per_km_rate, max_claim_total, receipt_required_above, active, created_at, updated_at
        ) values (
          (v_row->>'id')::uuid,
          (v_row->>'org_id')::uuid,
          coalesce(v_row->>'name', 'Restored Policy'),
          v_row->>'grade',
          (v_row->>'city_tier')::smallint,
          v_row->>'trip_type',
          (v_row->>'breakfast_cap')::numeric,
          (v_row->>'lunch_cap')::numeric,
          (v_row->>'dinner_cap')::numeric,
          (v_row->>'per_diem_cap')::numeric,
          (v_row->>'hotel_cap')::numeric,
          (v_row->>'per_km_rate')::numeric,
          (v_row->>'max_claim_total')::numeric,
          (v_row->>'receipt_required_above')::numeric,
          coalesce((v_row->>'active')::boolean, true),
          coalesce((v_row->>'created_at')::timestamptz, now()),
          coalesce((v_row->>'updated_at')::timestamptz, now())
        )
        on conflict (id) do update set
          name = case when p_overwrite then excluded.name else public.travel_policies.name end,
          breakfast_cap = case when p_overwrite then excluded.breakfast_cap else public.travel_policies.breakfast_cap end,
          lunch_cap = case when p_overwrite then excluded.lunch_cap else public.travel_policies.lunch_cap end,
          dinner_cap = case when p_overwrite then excluded.dinner_cap else public.travel_policies.dinner_cap end,
          per_diem_cap = case when p_overwrite then excluded.per_diem_cap else public.travel_policies.per_diem_cap end,
          hotel_cap = case when p_overwrite then excluded.hotel_cap else public.travel_policies.hotel_cap end,
          per_km_rate = case when p_overwrite then excluded.per_km_rate else public.travel_policies.per_km_rate end,
          max_claim_total = case when p_overwrite then excluded.max_claim_total else public.travel_policies.max_claim_total end,
          active = case when p_overwrite then excluded.active else public.travel_policies.active end;
        v_policies_restored := v_policies_restored + 1;
      end if;
    end loop;
  end if;

  -- 4. Restore Travel Requests
  if jsonb_typeof(v_data->'travel_requests') = 'array' then
    for v_row in select * from jsonb_array_elements(v_data->'travel_requests') loop
      if (v_row->>'id') is not null
         and (v_row->>'org_id') is not null
         and (v_row->>'user_id') is not null
         and exists (select 1 from public.organizations where id = (v_row->>'org_id')::uuid)
         and exists (select 1 from auth.users where id = (v_row->>'user_id')::uuid) then
        insert into public.travel_requests (
          id, org_id, user_id, purpose, destination, trip_type, city_tier,
          start_date, end_date, estimated_cost, advance_requested, notes,
          status, current_step, created_at
        ) values (
          (v_row->>'id')::uuid,
          (v_row->>'org_id')::uuid,
          (v_row->>'user_id')::uuid,
          coalesce(v_row->>'purpose', 'Restored Request'),
          coalesce(v_row->>'destination', 'Destination'),
          v_row->>'trip_type',
          (v_row->>'city_tier')::smallint,
          coalesce((v_row->>'start_date')::date, current_date),
          coalesce((v_row->>'end_date')::date, current_date),
          coalesce((v_row->>'estimated_cost')::numeric, 0),
          coalesce((v_row->>'advance_requested')::numeric, 0),
          v_row->>'notes',
          coalesce(v_row->>'status', 'pending'),
          (v_row->>'current_step')::smallint,
          coalesce((v_row->>'created_at')::timestamptz, now())
        )
        on conflict (id) do update set
          status = case when p_overwrite then excluded.status else public.travel_requests.status end,
          current_step = case when p_overwrite then excluded.current_step else public.travel_requests.current_step end;

        -- Ensure request status and current_step match the backup (since BEFORE INSERT trigger resets to pending)
        update public.travel_requests
           set status = coalesce(v_row->>'status', 'pending'),
               current_step = (v_row->>'current_step')::smallint
         where id = (v_row->>'id')::uuid;

        v_requests_restored := v_requests_restored + 1;
      end if;
    end loop;
  end if;

  -- 5. Restore Cash Advances
  if jsonb_typeof(v_data->'cash_advances') = 'array' then
    for v_row in select * from jsonb_array_elements(v_data->'cash_advances') loop
      if (v_row->>'id') is not null
         and (v_row->>'org_id') is not null
         and (v_row->>'user_id') is not null
         and exists (select 1 from public.organizations where id = (v_row->>'org_id')::uuid)
         and exists (select 1 from public.profiles where id = (v_row->>'user_id')::uuid) then
        insert into public.cash_advances (
          id, org_id, user_id, request_id, amount, issued_on, method,
          reference, note, recorded_by, status, settled_at, created_at
        ) values (
          (v_row->>'id')::uuid,
          (v_row->>'org_id')::uuid,
          (v_row->>'user_id')::uuid,
          case when (v_row->>'request_id') is not null and exists (select 1 from public.travel_requests where id = (v_row->>'request_id')::uuid)
               then (v_row->>'request_id')::uuid else null end,
          greatest(coalesce((v_row->>'amount')::numeric, 1), 1),
          coalesce((v_row->>'issued_on')::date, current_date),
          coalesce(v_row->>'method', 'cash'),
          v_row->>'reference',
          v_row->>'note',
          case when (v_row->>'recorded_by') is not null and exists (select 1 from public.profiles where id = (v_row->>'recorded_by')::uuid)
               then (v_row->>'recorded_by')::uuid else null end,
          coalesce(v_row->>'status', 'outstanding'),
          (v_row->>'settled_at')::timestamptz,
          coalesce((v_row->>'created_at')::timestamptz, now())
        )
        on conflict (id) do update set
          status = case when p_overwrite then excluded.status else public.cash_advances.status end,
          settled_at = case when p_overwrite then excluded.settled_at else public.cash_advances.settled_at end;
        v_advances_restored := v_advances_restored + 1;
      end if;
    end loop;
  end if;

  -- 6. Restore Claims (Temporarily disable enforce_no_admin_bills & on_claim_submitted triggers if needed, or rely on bypass)
  if jsonb_typeof(v_data->'claims') = 'array' then
    for v_row in select * from jsonb_array_elements(v_data->'claims') loop
      if (v_row->>'id') is not null
         and (v_row->>'org_id') is not null
         and (v_row->>'user_id') is not null
         and exists (select 1 from public.organizations where id = (v_row->>'org_id')::uuid)
         and exists (select 1 from auth.users where id = (v_row->>'user_id')::uuid) then
        begin
          insert into public.claims (
            id, org_id, user_id, employee_name, employee_id, department, designation,
            claim_date, purpose, project, trip_type, city_tier, grade,
            itinerary, extra_costs, total_km, rate_per_km, mileage_amount,
            dinner, advance_bill, due_amount, total_amount, status, current_step,
            notes, ai_input, payment_method, payment_reference, paid_at, paid_by,
            created_at
          ) values (
            (v_row->>'id')::uuid,
            (v_row->>'org_id')::uuid,
            (v_row->>'user_id')::uuid,
            coalesce(v_row->>'employee_name', 'Employee'),
            v_row->>'employee_id',
            v_row->>'department',
            v_row->>'designation',
            coalesce((v_row->>'claim_date')::date, current_date),
            coalesce(v_row->>'purpose', 'Restored Claim'),
            v_row->>'project',
            v_row->>'trip_type',
            (v_row->>'city_tier')::smallint,
            v_row->>'grade',
            coalesce(v_row->'itinerary', '[]'::jsonb),
            coalesce(v_row->'extra_costs', '[]'::jsonb),
            coalesce((v_row->>'total_km')::numeric, 0),
            coalesce((v_row->>'rate_per_km')::numeric, 0),
            coalesce((v_row->>'mileage_amount')::numeric, 0),
            coalesce((v_row->>'dinner')::numeric, 0),
            coalesce((v_row->>'advance_bill')::numeric, 0),
            coalesce((v_row->>'due_amount')::numeric, 0),
            coalesce((v_row->>'total_amount')::numeric, 0),
            coalesce(v_row->>'status', 'pending'),
            (v_row->>'current_step')::smallint,
            v_row->>'notes',
            v_row->>'ai_input',
            v_row->>'payment_method',
            v_row->>'payment_reference',
            (v_row->>'paid_at')::timestamptz,
            case when (v_row->>'paid_by') is not null and exists (select 1 from public.profiles where id = (v_row->>'paid_by')::uuid)
                 then (v_row->>'paid_by')::uuid else null end,
            coalesce((v_row->>'created_at')::timestamptz, now())
          )
          on conflict (id) do update set
            purpose = case when p_overwrite then excluded.purpose else public.claims.purpose end,
            itinerary = case when p_overwrite then excluded.itinerary else public.claims.itinerary end,
            extra_costs = case when p_overwrite then excluded.extra_costs else public.claims.extra_costs end,
            status = case when p_overwrite then excluded.status else public.claims.status end,
            current_step = case when p_overwrite then excluded.current_step else public.claims.current_step end,
            payment_method = case when p_overwrite then excluded.payment_method else public.claims.payment_method end,
            payment_reference = case when p_overwrite then excluded.payment_reference else public.claims.payment_reference end,
            paid_at = case when p_overwrite then excluded.paid_at else public.claims.paid_at end;

          -- Ensure status and current_step match the backup snapshot
          update public.claims
             set status = coalesce(v_row->>'status', 'pending'),
                 current_step = (v_row->>'current_step')::smallint
           where id = (v_row->>'id')::uuid;

          v_claims_restored := v_claims_restored + 1;
        exception when others then
          -- Skip individual invalid claim row without aborting whole restore
          null;
        end;
      end if;
    end loop;
  end if;

  -- 7. Restore Claim Approvals (replace auto-generated approval chain if backup provides exact steps)
  if jsonb_typeof(v_data->'claim_approvals') = 'array' then
    for v_row in select * from jsonb_array_elements(v_data->'claim_approvals') loop
      if (v_row->>'id') is not null and (v_row->>'org_id') is not null then
        begin
          insert into public.claim_approvals (
            id, org_id, claim_id, request_id, step_no, role, approver_id,
            status, acted_by, acted_at, comment, created_at
          ) values (
            (v_row->>'id')::uuid,
            (v_row->>'org_id')::uuid,
            case when (v_row->>'claim_id') is not null and exists (select 1 from public.claims where id = (v_row->>'claim_id')::uuid)
                 then (v_row->>'claim_id')::uuid else null end,
            case when (v_row->>'request_id') is not null and exists (select 1 from public.travel_requests where id = (v_row->>'request_id')::uuid)
                 then (v_row->>'request_id')::uuid else null end,
            coalesce((v_row->>'step_no')::smallint, 1),
            coalesce(v_row->>'role', 'finance'),
            case when (v_row->>'approver_id') is not null and exists (select 1 from public.profiles where id = (v_row->>'approver_id')::uuid)
                 then (v_row->>'approver_id')::uuid else null end,
            coalesce(v_row->>'status', 'pending'),
            case when (v_row->>'acted_by') is not null and exists (select 1 from public.profiles where id = (v_row->>'acted_by')::uuid)
                 then (v_row->>'acted_by')::uuid else null end,
            (v_row->>'acted_at')::timestamptz,
            v_row->>'comment',
            coalesce((v_row->>'created_at')::timestamptz, now())
          )
          on conflict do nothing;
          v_approvals_restored := v_approvals_restored + 1;
        exception when others then
          null;
        end;
      end if;
    end loop;
  end if;

  -- 8. Restore Budgets
  if jsonb_typeof(v_data->'budgets') = 'array' then
    for v_row in select * from jsonb_array_elements(v_data->'budgets') loop
      if (v_row->>'id') is not null and (v_row->>'org_id') is not null
         and exists (select 1 from public.organizations where id = (v_row->>'org_id')::uuid) then
        begin
          insert into public.budgets (
            id, org_id, month, department, project, amount, created_at
          ) values (
            (v_row->>'id')::uuid,
            (v_row->>'org_id')::uuid,
            (v_row->>'month')::date,
            v_row->>'department',
            v_row->>'project',
            coalesce((v_row->>'amount')::numeric, 0),
            coalesce((v_row->>'created_at')::timestamptz, now())
          )
          on conflict do nothing;
          v_budgets_restored := v_budgets_restored + 1;
        exception when others then
          null;
        end;
      end if;
    end loop;
  end if;

  -- 9. Restore Deleted Claims Archive
  if jsonb_typeof(v_data->'deleted_claims') = 'array' then
    for v_row in select * from jsonb_array_elements(v_data->'deleted_claims') loop
      if (v_row->>'id') is not null and (v_row->>'org_id') is not null
         and exists (select 1 from public.organizations where id = (v_row->>'org_id')::uuid) then
        insert into public.deleted_claims (
          id, original_id, org_id, user_id, employee_name, employee_id,
          department, designation, claim_date, purpose, itinerary,
          total_km, rate_per_km, dinner, advance_bill, due_amount,
          total_amount, status, extra_costs, notes, deleted_at
        ) values (
          (v_row->>'id')::uuid,
          (v_row->>'original_id')::uuid,
          (v_row->>'org_id')::uuid,
          (v_row->>'user_id')::uuid,
          coalesce(v_row->>'employee_name', 'Employee'),
          v_row->>'employee_id',
          v_row->>'department',
          v_row->>'designation',
          coalesce((v_row->>'claim_date')::date, current_date),
          coalesce(v_row->>'purpose', 'Deleted Claim'),
          coalesce(v_row->'itinerary', '[]'::jsonb),
          coalesce((v_row->>'total_km')::numeric, 0),
          coalesce((v_row->>'rate_per_km')::numeric, 0),
          coalesce((v_row->>'dinner')::numeric, 0),
          coalesce((v_row->>'advance_bill')::numeric, 0),
          coalesce((v_row->>'due_amount')::numeric, 0),
          coalesce((v_row->>'total_amount')::numeric, 0),
          v_row->>'status',
          coalesce(v_row->'extra_costs', '[]'::jsonb),
          v_row->>'notes',
          coalesce((v_row->>'deleted_at')::timestamptz, now())
        )
        on conflict (id) do nothing;
        v_deleted_restored := v_deleted_restored + 1;
      end if;
    end loop;
  end if;

  -- 10. Restore Approval Delegations
  if jsonb_typeof(v_data->'approval_delegations') = 'array' then
    for v_row in select * from jsonb_array_elements(v_data->'approval_delegations') loop
      if (v_row->>'id') is not null and (v_row->>'org_id') is not null
         and exists (select 1 from public.profiles where id = (v_row->>'delegator_id')::uuid)
         and exists (select 1 from public.profiles where id = (v_row->>'delegate_id')::uuid) then
        insert into public.approval_delegations (
          id, org_id, delegator_id, delegate_id, starts_on, ends_on, created_at
        ) values (
          (v_row->>'id')::uuid,
          (v_row->>'org_id')::uuid,
          (v_row->>'delegator_id')::uuid,
          (v_row->>'delegate_id')::uuid,
          coalesce((v_row->>'starts_on')::date, current_date),
          coalesce((v_row->>'ends_on')::date, current_date),
          coalesce((v_row->>'created_at')::timestamptz, now())
        )
        on conflict (id) do nothing;
        v_delegations_restored := v_delegations_restored + 1;
      end if;
    end loop;
  end if;

  perform set_config('billflow.bypass', 'off', true);

  v_summary := jsonb_build_object(
    'organizations', v_orgs_restored,
    'profiles', v_profiles_restored,
    'travel_policies', v_policies_restored,
    'travel_requests', v_requests_restored,
    'cash_advances', v_advances_restored,
    'claims', v_claims_restored,
    'claim_approvals', v_approvals_restored,
    'budgets', v_budgets_restored,
    'deleted_claims', v_deleted_restored,
    'approval_delegations', v_delegations_restored
  );

  insert into public.backup_history (
    created_by, actor_email, action_type, scope, format, record_counts,
    notes
  ) values (
    auth.uid(),
    v_actor_email,
    'restore',
    coalesce(p_backup->>'scope', 'Uploaded Backup File'),
    'json',
    v_summary,
    case when p_overwrite then 'Restored with overwrite enabled' else 'Restored in safe merge mode' end
  );

  return jsonb_build_object(
    'status', 'restored',
    'restored_at', now(),
    'overwrite', p_overwrite,
    'counts', v_summary
  );
end;
$$;

-- 6. PERMISSIONS & GRANTS ──────────────────────────────────────────────────────
revoke all on function public.super_log_backup_event(text, text, uuid, text, jsonb, text) from public, anon;
revoke all on function public.super_list_backup_history(int) from public, anon;
revoke all on function public.super_export_backup(uuid, boolean, text) from public, anon;
revoke all on function public.super_restore_backup(jsonb, boolean) from public, anon;

grant execute on function public.super_log_backup_event(text, text, uuid, text, jsonb, text) to authenticated;
grant execute on function public.super_list_backup_history(int) to authenticated;
grant execute on function public.super_export_backup(uuid, boolean, text) to authenticated;
grant execute on function public.super_restore_backup(jsonb, boolean) to authenticated;

notify pgrst, 'reload schema';

