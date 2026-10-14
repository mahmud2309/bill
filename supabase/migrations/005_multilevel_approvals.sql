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
