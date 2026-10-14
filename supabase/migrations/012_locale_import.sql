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
