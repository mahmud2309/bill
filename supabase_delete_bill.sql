-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW DELETE BILL MIGRATION
-- ─────────────────────────────────────────────────────────────────────────────
-- This script will:
-- 1. Add DELETE policy on public.claims for admin users
-- 2. Create the public.deleted_claims table to log deleted bills
-- 3. Set Row Level Security (RLS) on public.deleted_claims
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. ADD DELETE POLICY ON CLAIMS
DROP POLICY IF EXISTS "Admins can delete claims" ON public.claims;
CREATE POLICY "Admins can delete claims" ON public.claims
  FOR DELETE USING (
    (SELECT role FROM public.profiles WHERE id = auth.uid()) = 'admin'
  );

-- 2. CREATE DELETED CLAIMS TABLE
CREATE TABLE IF NOT EXISTS public.deleted_claims (
  id             uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  original_id    uuid,
  user_id        uuid,
  employee_name  text NOT null,
  employee_id    text,
  department     text,
  designation    text,
  claim_date     date NOT null,
  purpose        text NOT null,
  itinerary      jsonb DEFAULT '[]'::jsonb,
  total_km       numeric DEFAULT 0,
  rate_per_km    numeric DEFAULT 0,
  dinner         numeric DEFAULT 0,
  advance_bill   numeric DEFAULT 0,
  due_amount     numeric DEFAULT 0,
  total_amount   numeric DEFAULT 0,
  status         text,
  extra_costs    jsonb DEFAULT '[]'::jsonb,
  notes          text,
  deleted_at     timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT null,
  deleted_by     uuid REFERENCES auth.users ON DELETE SET NULL
);

ALTER TABLE public.deleted_claims
  ADD COLUMN IF NOT EXISTS extra_costs jsonb DEFAULT '[]'::jsonb;

-- 3. ENABLE RLS & DEFINE POLICIES
ALTER TABLE public.deleted_claims ENABLE ROW LEVEL SECURITY;

-- Policy to allow admins to view deleted claims list
DROP POLICY IF EXISTS "Admins can view deleted claims" ON public.deleted_claims;
CREATE POLICY "Admins can view deleted claims" ON public.deleted_claims
  FOR SELECT USING (
    (SELECT role FROM public.profiles WHERE id = auth.uid()) = 'admin'
  );

-- Policy to allow admins to insert deleted claims
DROP POLICY IF EXISTS "Admins can insert deleted claims" ON public.deleted_claims;
CREATE POLICY "Admins can insert deleted claims" ON public.deleted_claims
  FOR INSERT WITH CHECK (
    (SELECT role FROM public.profiles WHERE id = auth.uid()) = 'admin'
  );

-- Notify schema cache reload
NOTIFY pgrst, 'reload schema';
