create table if not exists public.user_tool_configs (
  user_id uuid primary key,
  search_tool text check (search_tool in ('tavily', 'exa')),
  stock_sources text[] not null default '{}',
  encrypted_keys text,
  updated_at timestamptz not null default now(),
  check (stock_sources <@ array['pexels', 'pixabay', 'coverr']::text[])
);

alter table public.user_tool_configs enable row level security;

revoke all on table public.user_tool_configs from anon, authenticated;
