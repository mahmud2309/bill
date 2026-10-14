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
