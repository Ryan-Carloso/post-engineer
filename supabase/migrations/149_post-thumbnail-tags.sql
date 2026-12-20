create or replace function public.post_thumbnail_tags_valid(p_tags jsonb)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(
    jsonb_typeof(p_tags) = 'object'
      and (p_tags - array['face', 'expression', 'text', 'arrow', 'xMark', 'circle', 'background']) = '{}'::jsonb
      and p_tags->>'face' in ('real_person', 'persona', 'none')
      and p_tags->>'expression' in ('neutral', 'happy', 'surprised', 'angry', 'sad', 'none')
      and p_tags->>'text' in ('none', 'short', 'long')
      and jsonb_typeof(p_tags->'arrow') = 'boolean'
      and jsonb_typeof(p_tags->'xMark') = 'boolean'
      and jsonb_typeof(p_tags->'circle') = 'boolean'
      and p_tags->>'background' in ('dark', 'light', 'red', 'yellow', 'green', 'blue', 'mixed')
      and ((p_tags->>'face' = 'none') = (p_tags->>'expression' = 'none')),
    false
  );
$$;

create table if not exists public.post_thumbnail_tags (
  scheduled_post_id uuid primary key,
  user_id uuid not null,
  tags jsonb not null,
  source text not null,
  updated_at timestamptz not null default now(),
  constraint post_thumbnail_tags_scheduled_post_id_fkey
    foreign key (scheduled_post_id) references public.scheduled_posts(id) on delete cascade,
  constraint post_thumbnail_tags_user_id_fkey
    foreign key (user_id) references public.user_profiles(id) on delete cascade,
  constraint post_thumbnail_tags_source_check
    check (source in ('agent', 'owner')),
  constraint post_thumbnail_tags_tags_check
    check (public.post_thumbnail_tags_valid(tags))
);

create index if not exists post_thumbnail_tags_user_idx
  on public.post_thumbnail_tags (user_id);

alter table public.post_thumbnail_tags enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'post_thumbnail_tags'
      and policyname = 'post_thumbnail_tags_select_own'
  ) then
    create policy post_thumbnail_tags_select_own on public.post_thumbnail_tags
      for select to authenticated using (auth.uid() = user_id);
  end if;
end $$;

revoke all on table public.post_thumbnail_tags from public;
revoke all on table public.post_thumbnail_tags from anon, authenticated;
grant select on table public.post_thumbnail_tags to authenticated;

create or replace function public.set_post_thumbnail_tags(
  p_user_id uuid,
  p_post_id uuid,
  p_tags jsonb,
  p_source text
)
returns table (tags jsonb, source text, updated_at timestamptz)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if p_source is null or p_source not in ('agent', 'owner') then
    raise exception 'source must be agent or owner' using errcode = 'PT400';
  end if;
  if not exists (select 1 from public.scheduled_posts sp where sp.id = p_post_id and sp.user_id = p_user_id) then
    raise exception 'post not found' using errcode = 'PT404';
  end if;
  return query
    insert into public.post_thumbnail_tags as t (scheduled_post_id, user_id, tags, source, updated_at)
    values (p_post_id, p_user_id, p_tags, p_source, now())
    on conflict (scheduled_post_id) do update
      set tags = excluded.tags, source = excluded.source, updated_at = excluded.updated_at
      where t.user_id = excluded.user_id and (excluded.source = 'owner' or t.source = 'agent')
    returning t.tags, t.source, t.updated_at;
  if not found and exists (
    select 1 from public.post_thumbnail_tags t
    where t.scheduled_post_id = p_post_id and t.user_id <> p_user_id
  ) then
    raise exception 'post not found' using errcode = 'PT404';
  end if;
end;
$$;

alter function public.set_post_thumbnail_tags(uuid, uuid, jsonb, text) set statement_timeout = '30s';

revoke execute on function public.post_thumbnail_tags_valid(jsonb) from public;
revoke execute on function public.post_thumbnail_tags_valid(jsonb) from anon;
revoke execute on function public.post_thumbnail_tags_valid(jsonb) from authenticated;
grant execute on function public.post_thumbnail_tags_valid(jsonb) to service_role;

revoke execute on function public.set_post_thumbnail_tags(uuid, uuid, jsonb, text) from public;
revoke execute on function public.set_post_thumbnail_tags(uuid, uuid, jsonb, text) from anon;
revoke execute on function public.set_post_thumbnail_tags(uuid, uuid, jsonb, text) from authenticated;
grant execute on function public.set_post_thumbnail_tags(uuid, uuid, jsonb, text) to service_role;
