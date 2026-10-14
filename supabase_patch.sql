-- Run this in your Supabase SQL Editor to fix the missing column errors!
alter table public.claim_edits 
  add column if not exists edited_by uuid references auth.users on delete set null,
  add column if not exists editor_email text,
  add column if not exists previous_total numeric default 0,
  add column if not exists new_total numeric default 0,
  add column if not exists changes_summary text,
  add column if not exists previous_data jsonb;

-- Also, if you manually created a 'changed_fields' column with a NOT NULL constraint, let's relax it so our new schema works!
alter table public.claim_edits alter column changed_fields drop not null;
alter table public.claim_edits alter column snapshot drop not null;

-- Also reload the schema cache so the API recognizes it immediately
NOTIFY pgrst, 'reload schema';
