-- BILLFLOW 002 — let employees edit their OWN claims while still pending.
-- The UI (My claims → Edit) already offers this, but no RLS policy allowed it,
-- so those edits always failed. Owners cannot change status (must stay pending)
-- and totals are recalculated server-side by recalc_claim_totals (001).
drop policy if exists "Owners can edit own pending claims" on public.claims;
create policy "Owners can edit own pending claims" on public.claims
  for update
  using (auth.uid() = user_id and status = 'pending')
  with check (auth.uid() = user_id and status = 'pending');

notify pgrst, 'reload schema';
