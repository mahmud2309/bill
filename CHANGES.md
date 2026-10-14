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

---

# Redesign (commit "redesign")
- Light SaaS theme (indigo accent, Inter), left sidebar layout, restyled every screen.
- `src/utils/format.js`: `৳ 1,86,400.00` formatting (lakh grouping).
- `supabase/migrations/002_owner_edit_pending.sql`: employees can edit their own *pending* claims (the UI already offered this but RLS blocked it).

# Phase 1 — multi-tenancy, roles, policy engine, multi-level approvals (commit "phase 1")

## Database (run in order in Supabase → SQL Editor, after 001 and 002)
1. `supabase/migrations/003_multitenancy_roles.sql`
   - `organizations`, `org_invites`; `org_id` on profiles, claims, claim_edits, deleted_claims.
   - **Data migration:** all existing users/claims are moved into an org named "Default Organization" (rename it in SQL or later in the app).
   - Roles: `user` (employee), `manager`, `finance`, `admin`; `profiles.manager_id` (reports to) and `profiles.grade`.
   - Every RLS policy is now org-scoped. Members see their org only; managers see their direct reports' claims; finance/admin see all org claims.
   - Role/org/manager/grade can only be changed by an org admin through `update_member()`; signup can't pick a role.
   - RPCs: `create_organization`, `invite_member` (returns token), `accept_invite`, `update_member`, `remove_member`.
2. `supabase/migrations/004_policy_engine.sql`
   - `travel_policies` (per org; optional grade / city tier 1-3 / trip type; caps: breakfast, lunch, dinner, per-diem, hotel/night, ৳/km, max claim).
   - Claims get `trip_type`, `city_tier`, `grade` (snapshot), `policy_id`, `policy_flags`.
   - Trigger `zz_evaluate_claim_policy` checks every claim against the most specific active policy and **flags** violations (it does not block submission).
   - Seeds a "Standard outstation" policy for each existing org.
3. `supabase/migrations/005_multilevel_approvals.sql`
   - `claim_approvals` chain created on submit: Manager step (if the employee has a manager) → Finance step.
   - `act_on_claim(claim, 'approve'|'reject', comment)` is the **only** way to approve or reject. Nobody can approve their own claim, and rejecting requires a reason.
   - Direct status changes are limited to approved → paid (finance/admin).
   - `approval_delegations`: an approver can delegate to a colleague until a date.
   - `my_approval_queue()` RPC; `pending_approval_reminders` view (steps waiting > 24h) for the email phase.
   - When an owner edits a pending claim, its chain restarts. Existing pending claims get chains backfilled.

All three were tested on a local PostgreSQL 17 with a Supabase-like `auth` stub. They covered: data migration, cross-org isolation, blocked self-promotion, blocked self-approval, blocked direct status edits, the manager → finance flow, delegation, rejection with a reason, policy flags, and re-running the migrations (idempotent).

## App
- `/onboarding`: signed-in users without an org create one (becoming admin) or paste an invite link.
- `/team` (admin): roles, reports-to, grade; create invite links (copy and send manually; email comes in a later phase); revoke invites; remove members.
- `/policies` (finance/admin): CRUD for travel policies.
- `/approvals` (manager/finance/admin): queue with stage dots, policy flags, a detail panel with the chain, approve/reject with a comment, and delegation.
- New claim: trip type and city tier selectors, plus a live "within policy / will be flagged" check.
- Dashboard: approval progress and flags for your latest pending claim.
- All claims (finance/admin): "Approve step" goes through the chain.
- Sidebar shows the org, your role, role-based nav, and an approvals count badge.

## Manual steps for Phase 1
1. Run 003, 004, 005 (in order) in the Supabase SQL Editor.
2. Rename the default org if you like: `update organizations set name='Your Co' where name='Default Organization';`
3. In the app, as admin, open **Team** to set each employee's *Reports to* (manager) and *Grade*. Give your accounts people `finance`.
4. Open **Policies** and adjust the starter caps.
5. In Supabase → Authentication → URL configuration, make sure your site URL is set. Invite links use `<site>/onboarding?invite=…`.

---

# Phase 2: receipts, fraud flags, mileage, travel requests, cash advances

No online payments. Cash advances are **records only**.

## Database (run in order in the Supabase SQL Editor)
- `006_receipts_fraud.sql`
  - Private Storage bucket `receipts` (10 MB; JPG/PNG/WEBP/HEIC/PDF). Files go to `<org_id>/<user_id>/<uuid>.<ext>`.
  - Storage policies: upload only into your own folder. Read: your own files, your direct reports' (manager), anything in your org (finance/admin), or files on a claim whose pending step you can act on (covers delegates). Delete: your own.
  - `claim_receipts` table (file metadata, SHA-256, OCR amount/date/vendor), org-scoped RLS.
  - `claims.fraud_flags` (flags only, never blocks): `dup_receipt` (same file hash on another claim), `dup_vendor` (same amount + date + vendor on another claim), `dup_dates` (same employee, overlapping claim dates). Recomputed when a claim or its receipts change.
- `007_mileage.sql`: `total_km × rate_per_km` now counts toward the total (`claims.mileage_amount`). An empty rate uses the matched policy's `per_km_rate`. A rate above the cap is flagged (`km_rate`, from 004).
- `008_travel_requests_advances.sql`
  - `travel_requests`: pre-trip approval through the same manager → finance chain. `claim_approvals` now holds either a `claim_id` or a `request_id`. Approve or reject with `act_on_request`. `my_approval_queue()` returns both, tagged with `kind`.
  - `cash_advances`: finance/admin record an advance that was handed out (cash, bank transfer, cheque). The employee links it to a claim: `advance_bill` is set to the recorded amount, the advance is marked **settled** when that claim is paid, and it is released if the claim is rejected. Each advance can be linked to only one claim.
  - `claims.travel_request_id` (must be your own approved request).
- `009_org_settings.sql`: `update_org_settings(name, require_manager_step, finance_step_min_amount)`, admin only.
- 005 now drops and recreates the `pending_approval_reminders` view, so all of 001–009 can be re-run.

All of the above was tested on local Postgres 17 with auth and storage stubs:
- storage folder isolation and cross-org isolation
- duplicate receipt and date-overlap flags
- the mileage total
- the request chain (blocked self-approval, then manager → finance)
- advance record → claim → paid → settled
- employees blocked from recording advances
- non-admins blocked from settings
- a full re-run of every migration

## App
- **New claim** has a Mileage / Trip & advance / Receipts strip:
  - km and ৳/km fields, with the policy cap shown and a warning when over the cap
  - pick an approved trip and an outstanding advance (fills in the advance amount)
  - upload receipts by click, drag or phone camera. Each file is hashed in the browser; a warning appears if the same file was uploaded before
  - **tesseract.js OCR** runs in the browser and pre-fills vendor, amount and date (all editable). "+" adds the receipt as an extra cost
  - receipts are attached to the claim on submit
- **My claims:** each row shows approval step dots plus policy and duplicate flags (desktop and mobile).
- **Travel requests** (`/requests`, everyone): create a request, see approval progress, cancel.
- **Cash advances** (`/advances`): finance/admin record or void advances and see what is outstanding. Employees see their own.
- **Approvals:** pre-trip requests appear in the queue (new "Trips" tab). Duplicate flags are shown next to policy flags. Receipts open through short-lived signed links.
- **All claims:** the Delete button is now shown to **admins only** (finance no longer sees it). Duplicate flags are shown under the purpose.
- **Settings** (`/settings`, admin): rename the org, turn the manager step on or off, set the finance-review threshold.

## Manual steps for Phase 2
1. Run `006`, `007`, `008`, `009` in order in the SQL Editor. 006 creates the `receipts` bucket. If your project blocks SQL inserts into `storage.buckets`, create a **private** bucket named `receipts` in Dashboard → Storage first, then re-run 006.
2. `npm install` (adds `tesseract.js`).
3. Optional: set a `per_km_rate` in **Policies** so mileage has a cap and a default rate.
4. OCR downloads its English language data (~10 MB) from the jsDelivr CDN the first time someone uses it. If you use a Content-Security-Policy, allow `cdn.jsdelivr.net`.
