create table if not exists public.user_prompts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '' check (char_length(description) <= 500),
  body text not null check (char_length(body) between 1 and 20000),
  visibility text not null default 'private'
    check (visibility in ('private', 'public')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_prompts_owner_slug_unique unique (owner_id, slug)
);

create unique index if not exists user_prompts_public_slug_unique
  on public.user_prompts (slug)
  where visibility = 'public';

create index if not exists user_prompts_owner_created_idx
  on public.user_prompts (owner_id, created_at desc);

create index if not exists user_prompts_public_created_idx
  on public.user_prompts (created_at desc)
  where visibility = 'public';

create or replace function public.user_prompts_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists user_prompts_touch_updated_at on public.user_prompts;
create trigger user_prompts_touch_updated_at
  before update on public.user_prompts
  for each row execute function public.user_prompts_touch_updated_at();

alter table public.user_prompts enable row level security;

revoke all on table public.user_prompts from anon, authenticated;
