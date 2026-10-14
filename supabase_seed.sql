-- ─────────────────────────────────────────────────────────────────────────────
-- BILLFLOW SUPABASE SEEDER
-- ─────────────────────────────────────────────────────────────────────────────
-- This script will:
-- 1. Enable required extensions (pgcrypto)
-- 2. Create the tables (profiles, claims)
-- 3. Set up Auth syncing triggers
-- 4. Create the Admin account (admin@gmail.com / 12345678)
-- 5. Set Row Level Security (RLS) policies
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. EXTENSIONS
create extension if not exists pgcrypto;

-- 2. TABLES
-- Profiles Table (to store user roles and employee profile details)
create table if not exists public.profiles (
  id            uuid references auth.users on delete cascade primary key,
  email         text unique,
  role          text default 'user',
  employee_name text,
  employee_id   text,
  designation   text,
  department    text,
  updated_at    timestamp with time zone default timezone('utc'::text, now()),
  created_at    timestamp with time zone default timezone('utc'::text, now()) not null
);

-- Migration query for existing databases:
alter table public.profiles
  add column if not exists employee_name text,
  add column if not exists employee_id text,
  add column if not exists designation text,
  add column if not exists department text,
  add column if not exists updated_at timestamp with time zone default timezone('utc'::text, now());


-- Claims Table
create table if not exists public.claims (
  id             uuid default gen_random_uuid() primary key,
  user_id        uuid references auth.users on delete cascade not null,
  employee_name  text not null,
  employee_id    text,
  department     text,
  designation    text,
  claim_date     date not null,
  purpose        text not null,
  itinerary      jsonb default '[]'::jsonb,
  total_km       numeric default 0,
  rate_per_km    numeric default 0,
  dinner         numeric default 0,
  advance_bill   numeric default 0,
  due_amount     numeric default 0,
  total_amount   numeric default 0,
  status         text default 'pending' check (status in ('pending', 'approved', 'paid', 'rejected')),
  extra_costs    jsonb default '[]'::jsonb,
  notes          text,
  ai_input       text,
  created_at     timestamp with time zone default timezone('utc'::text, now()) not null
);

alter table public.claims
  add column if not exists extra_costs jsonb default '[]'::jsonb;

-- 3. AUTH SYNC TRIGGER
-- This automatically creates a profile when a new user signs up via Supabase Auth
create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, email, role)
  values (new.id, new.email, 'user');
  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 4. CREATE ADMIN ACCOUNT
-- Note: This uses the crypt function from pgcrypto to hash the password '12345678'
do $$
declare
  new_user_id uuid := gen_random_uuid();
begin
  -- Check if admin already exists to avoid errors
  if not exists (select 1 from auth.users where email = 'admin@gmail.com') then
    -- Insert into auth.users
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, 
      email_confirmed_at, recovery_sent_at, last_sign_in_at, 
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, 
      confirmation_token, email_change, email_change_token_new, recovery_token
    )
    values (
      '00000000-0000-0000-0000-000000000000',
      new_user_id,
      'authenticated',
      'authenticated',
      'admin@gmail.com',
      extensions.crypt('12345678', extensions.gen_salt('bf')),
      now(),
      now(),
      now(),
      '{"provider":"email","providers":["email"]}',
      '{}',
      now(),
      now(),
      '', '', '', ''
    );

    -- Ensure the identity is also created (required for some Supabase versions)
    insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
    values (
      gen_random_uuid(),
      new_user_id,
      format('{"sub":"%s","email":"admin@gmail.com"}', new_user_id)::jsonb,
      'email',
      new_user_id,
      now(),
      now(),
      now()
    );

    -- Update the profile role to admin
    -- (The trigger handle_new_user will have already inserted a 'user' profile)
    update public.profiles 
    set role = 'admin' 
    where id = new_user_id;
  end if;
end $$;

-- 5. RLS POLICIES (Security)
alter table public.profiles enable row level security;
alter table public.claims enable row level security;

-- Profiles Policies
drop policy if exists "Public profiles are viewable by everyone" on public.profiles;
create policy "Public profiles are viewable by everyone" on public.profiles
  for select using (true);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile" on public.profiles
  for update using (auth.uid() = id);

drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile" on public.profiles
  for insert with check (auth.uid() = id);

-- Claims Policies
drop policy if exists "Users can view their own claims" on public.claims;
create policy "Users can view their own claims" on public.claims
  for select using (auth.uid() = user_id or (select role from public.profiles where id = auth.uid()) = 'admin');

drop policy if exists "Users can insert their own claims" on public.claims;
create policy "Users can insert their own claims" on public.claims
  for insert with check (auth.uid() = user_id);

drop policy if exists "Admins can update claim status" on public.claims;
create policy "Admins can update claim status" on public.claims
  for update using ((select role from public.profiles where id = auth.uid()) = 'admin');

-- ─────────────────────────────────────────────────────────────────────────────
-- ─────────────────────────────────────────────────────────────────────────────
