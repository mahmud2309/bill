-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW 006 — RECEIPTS (Supabase Storage) + DUPLICATE / FRAUD FLAGS
-- Files live in the private "receipts" bucket at  <org_id>/<user_id>/<uuid>.<ext>
-- OCR runs in the browser; its guesses (amount/date/vendor) are stored here.
-- Fraud checks write claims.fraud_flags (flag only, never block):
--   dup_receipt   same file hash already used on another claim in the org
--   dup_vendor    another receipt with the same amount + date + vendor
--   dup_dates     the same employee has another live claim covering the same dates
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. BUCKET + STORAGE POLICIES ────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;


-- 2. RECEIPT METADATA ─────────────────────────────────────────────────────────
create table if not exists public.claim_receipts (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations on delete cascade,
  user_id      uuid not null references auth.users on delete cascade,
  claim_id     uuid references public.claims on delete cascade,   -- null until the claim is submitted
  storage_path text not null unique,
  file_name    text,
  mime_type    text,
  size_bytes   integer,
  sha256       text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  ocr_amount   numeric,
  ocr_date     date,
  ocr_vendor   text,
  ocr_text     text,
  created_at   timestamptz not null default now()
);
create index if not exists claim_receipts_claim_idx on public.claim_receipts (claim_id);
create index if not exists claim_receipts_hash_idx  on public.claim_receipts (org_id, sha256);
alter table public.claim_receipts enable row level security;

drop policy if exists "Receipts: insert own" on public.claim_receipts;
create policy "Receipts: insert own" on public.claim_receipts for insert
  with check (user_id = auth.uid() and org_id = public.my_org()
              and storage_path like public.my_org()::text || '/' || auth.uid()::text || '/%'
              and (claim_id is null or exists (select 1 from public.claims c where c.id = claim_id and c.user_id = auth.uid())));
drop policy if exists "Receipts: view" on public.claim_receipts;
create policy "Receipts: view" on public.claim_receipts for select using (
  org_id = public.my_org() and (
    user_id = auth.uid()
    or (claim_id is not null and exists (select 1 from public.claims c where c.id = claim_receipts.claim_id))
    or exists (select 1 from public.claim_approvals a where a.claim_id = claim_receipts.claim_id and a.status = 'pending' and public.can_act_on_step(a))
  ));
drop policy if exists "Receipts: attach own to own pending claim" on public.claim_receipts;
create policy "Receipts: attach own to own pending claim" on public.claim_receipts for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and (claim_id is null or exists (
    select 1 from public.claims c where c.id = claim_id and c.user_id = auth.uid() and c.status = 'pending')));
drop policy if exists "Receipts: delete own unsent/pending" on public.claim_receipts;
create policy "Receipts: delete own unsent/pending" on public.claim_receipts for delete
  using (user_id = auth.uid() and (claim_id is null or exists (
    select 1 from public.claims c where c.id = claim_id and c.status = 'pending')));

-- storage policies (after claim_receipts exists, which the read policy uses)
drop policy if exists "receipts: upload own folder" on storage.objects;
create policy "receipts: upload own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts'
              and (storage.foldername(name))[1] = public.my_org()::text
              and (storage.foldername(name))[2] = auth.uid()::text);

drop policy if exists "receipts: read own, team or org (finance)" on storage.objects;
create policy "receipts: read own, team or org (finance)" on storage.objects for select to authenticated
  using (bucket_id = 'receipts'
         and (storage.foldername(name))[1] = public.my_org()::text
         and ((storage.foldername(name))[2] = auth.uid()::text
              or public.has_role(array['finance', 'admin'])
              or exists (select 1 from public.profiles p
                         where p.id::text = (storage.foldername(name))[2] and p.manager_id = auth.uid())
              or exists (select 1 from public.claim_receipts r
                         join public.claim_approvals a on a.claim_id = r.claim_id and a.status = 'pending'
                         where r.storage_path = storage.objects.name and public.can_act_on_step(a))));

drop policy if exists "receipts: delete own" on storage.objects;
create policy "receipts: delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[2] = auth.uid()::text
         and (storage.foldername(name))[1] = public.my_org()::text);

-- 3. FRAUD FLAGS ──────────────────────────────────────────────────────────────
alter table public.claims add column if not exists fraud_flags jsonb not null default '[]'::jsonb;

create or replace function public.claim_date_set(itin jsonb, fallback date)
returns date[] language sql immutable as $$
  select coalesce(array_agg(distinct d) filter (where d is not null), array[fallback])
  from (select case when (e->>'date') ~ '^\d{4}-\d{2}-\d{2}$' then (e->>'date')::date end d
        from jsonb_array_elements(coalesce(itin, '[]'::jsonb)) e) x;
$$;

create or replace function public.compute_fraud_flags(c public.claims)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare flags jsonb := '[]'::jsonb; r record; mydates date[];
begin
  if c.id is null then return flags; end if;
  -- same file used elsewhere
  for r in select distinct o.claim_id, oc.purpose from public.claim_receipts mine
           join public.claim_receipts o on o.org_id = mine.org_id and o.sha256 = mine.sha256 and o.claim_id is not null and o.claim_id <> c.id
           join public.claims oc on oc.id = o.claim_id
           where mine.claim_id = c.id loop
    flags := flags || jsonb_build_object('code', 'dup_receipt', 'severity', 'violation', 'claim_id', r.claim_id,
      'message', format('Same receipt file already used on "%s"', r.purpose));
  end loop;
  -- same amount + date + vendor on another receipt
  for r in select distinct o.claim_id, mine.ocr_vendor, mine.ocr_amount from public.claim_receipts mine
           join public.claim_receipts o on o.org_id = mine.org_id and o.claim_id is not null and o.claim_id <> c.id
             and o.ocr_amount = mine.ocr_amount and o.ocr_date = mine.ocr_date
             and lower(trim(o.ocr_vendor)) = lower(trim(mine.ocr_vendor))
           where mine.claim_id = c.id and mine.ocr_amount is not null and mine.ocr_date is not null and coalesce(trim(mine.ocr_vendor), '') <> ''
             and o.sha256 <> mine.sha256 loop
    flags := flags || jsonb_build_object('code', 'dup_vendor', 'severity', 'warning', 'claim_id', r.claim_id,
      'message', format('৳%s at %s on the same date appears on another claim', r.ocr_amount, r.ocr_vendor));
  end loop;
  -- overlapping dates for the same employee
  mydates := public.claim_date_set(c.itinerary, c.claim_date);
  for r in select o.id, o.purpose from public.claims o
           where o.user_id = c.user_id and o.id <> c.id and o.status <> 'rejected'
             and public.claim_date_set(o.itinerary, o.claim_date) && mydates
           limit 3 loop
    flags := flags || jsonb_build_object('code', 'dup_dates', 'severity', 'warning', 'claim_id', r.id,
      'message', format('Overlapping travel dates with "%s"', r.purpose));
  end loop;
  return flags;
end;
$$;

create or replace function public.set_fraud_flags()
returns trigger language plpgsql as $$
begin
  new.fraud_flags := public.compute_fraud_flags(new);
  return new;
end;
$$;
drop trigger if exists zz_set_fraud_flags on public.claims;
create trigger zz_set_fraud_flags before insert or update on public.claims
  for each row execute function public.set_fraud_flags();

-- Receipts attached/removed → re-check that claim and any claim sharing the hash
create or replace function public.refresh_fraud_from_receipt()
returns trigger language plpgsql security definer set search_path = public as $$
declare ids uuid[];
begin
  select array_agg(distinct x) into ids from (
    select coalesce(new.claim_id, old.claim_id) x
    union select claim_id from public.claim_receipts
          where sha256 = coalesce(new.sha256, old.sha256) and org_id = coalesce(new.org_id, old.org_id) and claim_id is not null
  ) t where x is not null;
  if ids is not null then
    perform set_config('billflow.bypass', 'on', true);
    update public.claims set fraud_flags = fraud_flags where id = any(ids);
    perform set_config('billflow.bypass', 'off', true);
  end if;
  return null;
end;
$$;
drop trigger if exists refresh_fraud_from_receipt on public.claim_receipts;
create trigger refresh_fraud_from_receipt after insert or update or delete on public.claim_receipts
  for each row execute function public.refresh_fraud_from_receipt();

-- Exclude fraud_flags from edit-history comparisons
create or replace function public.log_claim_edit()
returns trigger language plpgsql security definer set search_path = public as $$
declare parts text[] := '{}'; sys text[] := array['status', 'current_step', 'policy_flags', 'policy_id', 'grade', 'fraud_flags'];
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

-- Backfill date-overlap flags for existing claims
do $$ begin
  perform set_config('billflow.bypass', 'on', true);
  update public.claims set fraud_flags = fraud_flags;
  perform set_config('billflow.bypass', 'off', true);
end $$;

notify pgrst, 'reload schema';

grant execute on function public.can_act_on_step(public.claim_approvals) to authenticated;
