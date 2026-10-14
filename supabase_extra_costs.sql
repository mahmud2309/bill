-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW EXTRA COSTS MIGRATION
-- ─────────────────────────────────────────────────────────────────────────────
-- This script adds the extra_costs JSONB column to claims and deleted_claims
-- Run this in your Supabase SQL Editor.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Add extra_costs to public.claims
alter table public.claims
  add column if not exists extra_costs jsonb default '[]'::jsonb;

-- 2. Add extra_costs to public.deleted_claims (for archive tracking)
alter table public.deleted_claims
  add column if not exists extra_costs jsonb default '[]'::jsonb;

-- 3. Reload schema cache so PostgREST recognizes the new column immediately
notify pgrst, 'reload schema';
