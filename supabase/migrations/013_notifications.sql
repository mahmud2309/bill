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
