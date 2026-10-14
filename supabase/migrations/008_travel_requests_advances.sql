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
