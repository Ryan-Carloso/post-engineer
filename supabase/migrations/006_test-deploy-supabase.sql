create table if not exists public.test_deploy_supabase (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  note text
);

alter table public.test_deploy_supabase enable row level security;

comment on table public.test_deploy_supabase is
  'Pipeline live test. Dropped by 007 after verification.';
