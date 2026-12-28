alter table public.user_profiles
  add column if not exists comments_checked_at timestamptz;

create table if not exists public.post_comment_notices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  post_id uuid not null,
  provider text not null,
  account_id text not null,
  external_id text not null,
  seen_at timestamptz not null,
  new_count integer not null default 0,
  latest_comment_at timestamptz,
  constraint post_comment_notices_user_id_fkey
    foreign key (user_id) references public.user_profiles(id) on delete cascade,
  constraint post_comment_notices_post_id_fkey
    foreign key (post_id) references public.scheduled_posts(id) on delete cascade,
  constraint post_comment_notices_target_key unique (post_id, provider, external_id),
  constraint post_comment_notices_new_count_check check (new_count >= 0)
);

create index if not exists post_comment_notices_pending_idx
  on public.post_comment_notices (user_id, latest_comment_at desc)
  where new_count > 0;

alter table public.post_comment_notices enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'post_comment_notices'
      and policyname = 'post_comment_notices_select_own'
  ) then
    create policy post_comment_notices_select_own on public.post_comment_notices
      for select to authenticated using (auth.uid() = user_id);
  end if;
end $$;

revoke all on table public.post_comment_notices from public, anon, authenticated;
grant select on table public.post_comment_notices to authenticated;
grant select, insert, update, delete on table public.post_comment_notices to service_role;
