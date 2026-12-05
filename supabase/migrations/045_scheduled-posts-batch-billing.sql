alter table public.scheduled_posts
  add column if not exists charged_tokens integer;

update public.scheduled_posts sp
set charged_tokens = case
  when sp.faceless is true then 1
  when sp.full_lipsync is true and q.face_quality = 'very_good' then 15
  when sp.full_lipsync is true then 8
  when q.face_quality = 'very_good' then 3
  else 2
end
from (
  select s.id as schedule_id,
    coalesce(nullif(s.post_face_quality, ''), p.face_quality::text) as face_quality
  from public.schedules s
  left join public.personas p on p.id = s.persona_id
) q
where q.schedule_id = sp.schedule_id
  and sp.charged_tokens is null;

update public.scheduled_posts sp
set charged_tokens = case
  when sp.faceless is true then 1
  when sp.full_lipsync is true then 8
  else 2
end
where sp.charged_tokens is null;

alter table public.scheduled_posts
  alter column charged_tokens set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'scheduled_posts_charged_tokens_check'
      and conrelid = 'public.scheduled_posts'::regclass
  ) then
    alter table public.scheduled_posts
      add constraint scheduled_posts_charged_tokens_check
      check (charged_tokens >= 0);
  end if;
end $$;

alter table public.scheduled_posts
  add column if not exists batch_id uuid;

alter table public.scheduled_posts
  add column if not exists discount_tokens integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'scheduled_posts_discount_tokens_check'
      and conrelid = 'public.scheduled_posts'::regclass
  ) then
    alter table public.scheduled_posts
      add constraint scheduled_posts_discount_tokens_check
      check (discount_tokens >= 0);
  end if;
end $$;

create index if not exists scheduled_posts_batch_id_idx
  on public.scheduled_posts (batch_id)
  where batch_id is not null;
