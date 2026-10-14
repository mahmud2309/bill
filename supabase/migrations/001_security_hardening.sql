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
