# Security & quality fixes

## What changed
- **supabase/migrations/001_security_hardening.sql** (new):
  - `is_admin()` helper + trigger `protect_profile_role`: non-admins can no longer set their own `role` (signups are forced to `user`).
  - Profiles: users read only their own row; admins read all. The update policy now has a `with check`.
  - Claims: inserts must be `status = 'pending'`; trigger `recalc_claim_totals` recalculates `total_amount`/`due_amount` on the server (2-decimal rounding).
  - Claims update policy: admins only, with `with check`.
  - Trigger `log_claim_edit` writes `claim_edits` history inside the same transaction (status-only changes are not logged). The browser insert policy is removed.
  - RPC `archive_and_delete_claim(p_claim_id)`: archive + delete in one transaction, admin only.
  - `ping_logs`: open insert/select policies removed (admins can still read).
- `supabase_seed.sql`: the hardcoded `admin@gmail.com / 12345678` account was removed and replaced with manual instructions.
- Deleted `test_supa.mjs` and `test_supabase.js` (they contained hardcoded keys and a password).
- `.github/workflows/keep-supabase-alive.yml`: no key fallbacks; uses secrets only; read-only GET ping.
- `.github/workflows/ci.yml` (new): `npm ci && npm run build` on every push and PR.
- `src/utils/claimTotals.js` (new): shared totals math with 2-decimal rounding, used by CreateClaim and EditClaimModal.
- `EditClaimModal.jsx`: no client-side history insert (the DB trigger does it now); the empty `catch` now logs a warning.
- `AdminDashboard.jsx`: delete uses the `archive_and_delete_claim` RPC; load errors are shown to the user.
- `Profile.jsx`: `role` removed from the upsert.
- `AuthContext.jsx`: profile errors are logged, `.maybeSingle()` is used, a session failure no longer leaves the spinner stuck.
- `src/lib/supabase.js`: clear error when env vars are missing; `.env.example` added.
- `FullPageSpinner.jsx` (new), shared by AdminRoute and ProtectedRoute.
- `.gitignore`: `.playwright-mcp/` added.

## Not done (on purpose)
- **Splitting CreateClaim.jsx (~1,900 lines):** skipped. It has no tests and shares a lot of state, so splitting it isn't low-risk.
- **Meals stored as JSON in `notes`:** left as is. Moving them to a real column needs a data migration. The server total trusts `dinner` (the meal total) as sent by the client.
- **Claim editing** stays admin-only (same as the app today).

## Manual steps (required)
1. Supabase → SQL Editor: run `supabase/migrations/001_security_hardening.sql`.
2. Supabase → Authentication: **delete `admin@gmail.com` or change its password**. Create your real admin with a strong password, then run
   `update public.profiles set role='admin' where email='YOUR_EMAIL';`
3. Check that nobody has already promoted themselves:
   `select email, role from public.profiles where role='admin';` (demote any you don't recognise).
4. Rotate API keys: Supabase → Settings → API (rotate the JWT secret / anon key). Then update your local `.env` and Vercel env vars.
5. GitHub → Settings → Secrets → Actions: add `SUPABASE_URL` and `SUPABASE_ANON_KEY`.
6. Old keys stay in git history. If the repo is ever made public, step 4 is essential.
