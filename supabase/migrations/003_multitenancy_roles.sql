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
