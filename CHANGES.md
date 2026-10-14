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
