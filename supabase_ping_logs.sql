-- Run this script in your Supabase SQL Editor:
-- Go to Supabase Dashboard -> SQL Editor -> New Query -> Run

-- 1. Create ping_logs table to record keep-alive pings
create table if not exists public.ping_logs (
  id uuid default gen_random_uuid() primary key,
  pinged_at timestamp with time zone default timezone('utc'::text, now()) not null,
  source text default 'github_action',
  status text default 'active'
);

-- 2. Enable Row Level Security (RLS)
alter table public.ping_logs enable row level security;

-- 3. Policy: Allow inserting ping records (used by GitHub Actions ping workflow)
drop policy if exists "Allow insert ping logs" on public.ping_logs;
create policy "Allow insert ping logs" on public.ping_logs
  for insert with check (true);

-- 4. Policy: Allow reading ping records (so admins or users can view ping history)
drop policy if exists "Allow view ping logs" on public.ping_logs;
create policy "Allow view ping logs" on public.ping_logs
  for select using (true);

-- 5. Notify PostgREST to reload schema immediately
notify pgrst, 'reload schema';
