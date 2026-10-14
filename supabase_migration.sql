-- Create claim_edits table for audit trail
create table if not exists public.claim_edits (
  id uuid default gen_random_uuid() primary key,
  claim_id uuid references public.claims on delete cascade not null,
  edited_by uuid references auth.users on delete set null,
  editor_email text,
  previous_total numeric default 0,
  new_total numeric default 0,
  changes_summary text,
  previous_data jsonb,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- Enable RLS
alter table public.claim_edits enable row level security;

-- Users can view edit history of their own claims
create policy "Users can view edit history of their own claims" on public.claim_edits
  for select using (
    exists (
      select 1 from public.claims
      where id = claim_edits.claim_id and user_id = auth.uid()
    )
    or
    (select role from public.profiles where id = auth.uid()) = 'admin'
  );

-- Users can insert edit history for their own claims (or admins can insert for any claim)
create policy "Users can insert edit history" on public.claim_edits
  for insert with check (
    exists (
      select 1 from public.claims
      where id = claim_id and user_id = auth.uid()
    )
    or
    (select role from public.profiles where id = auth.uid()) = 'admin'
  );
