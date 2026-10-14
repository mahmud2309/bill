-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 007 — MILEAGE
-- claims.total_km and claims.rate_per_km (existing columns) now count toward the
-- total: total = trip legs + meals + extra costs + round(km × rate, 2).
-- The policy engine (004) already flags rate_per_km above the policy's per_km_rate.
-- If the employee leaves the rate empty (0), the policy rate is used.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.claims
  add column if not exists mileage_amount numeric not null default 0;

alter table public.claims drop constraint if exists claims_km_nonneg;
alter table public.claims add constraint claims_km_nonneg check (coalesce(total_km, 0) >= 0 and coalesce(rate_per_km, 0) >= 0) not valid;

create or replace function public.recalc_claim_totals()
returns trigger language plpgsql security definer set search_path = public as $$
declare trip numeric := 0; extra numeric := 0; p public.travel_policies; rate numeric;
begin
  select coalesce(sum(public.safe_num(e->>'amount')), 0) into trip
    from jsonb_array_elements(coalesce(new.itinerary, '[]'::jsonb)) e;
  select coalesce(sum(public.safe_num(e->>'amount')), 0) into extra
    from jsonb_array_elements(coalesce(new.extra_costs, '[]'::jsonb)) e;

  rate := coalesce(new.rate_per_km, 0);
  if coalesce(new.total_km, 0) > 0 and rate = 0 then
    p := public.match_policy((select org_id from public.profiles where id = new.user_id),
                             (select grade from public.profiles where id = new.user_id),
                             new.city_tier, new.trip_type);
    rate := coalesce(p.per_km_rate, 0);
    new.rate_per_km := rate;
  end if;
  new.mileage_amount := round(coalesce(new.total_km, 0) * rate, 2);

  new.total_amount := round(trip + coalesce(new.dinner, 0) + extra + new.mileage_amount, 2);
  new.due_amount   := round(new.total_amount - coalesce(new.advance_bill, 0), 2);
  return new;
end;
$$;

notify pgrst, 'reload schema';
