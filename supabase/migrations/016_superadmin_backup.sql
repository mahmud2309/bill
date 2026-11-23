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
