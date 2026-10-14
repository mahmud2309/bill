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
