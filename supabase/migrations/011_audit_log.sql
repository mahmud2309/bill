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
