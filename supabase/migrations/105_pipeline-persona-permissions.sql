-- Pipeline posts and per-persona API key scopes (issue #882).
-- The site does not generate media. Agents store a script and a video on a
-- scheduled_posts row and move pipeline_status; scheduled rows become ready
-- and the existing publisher claims them. api_key_persona_permissions is the
-- grant of scopes for one key on one persona. Service role only, like
-- user_api_keys. Idempotent.

alter table public.scheduled_posts
  add column if not exists pipeline_status text;

alter table public.scheduled_posts
  add column if not exists pipeline_error text;

alter table public.scheduled_posts
  add column if not exists script text;

alter table public.scheduled_posts
  add column if not exists rejected_reason text;

alter table public.scheduled_posts
  add column if not exists created_by_api_key_id uuid;

alter table public.scheduled_posts
  add column if not exists updated_by_api_key_id uuid;

alter table public.scheduled_posts
  drop constraint if exists scheduled_posts_pipeline_status_check;

alter table public.scheduled_posts
  add constraint scheduled_posts_pipeline_status_check
  check (
    pipeline_status is null
    or pipeline_status = any (array[
      'prompt',
      'prompt_failed',
      'script_awaiting_approval',
      'video_generating',
      'video_awaiting_approval',
      'scheduled',
      'rejected'
    ]::text[])
  );

alter table public.scheduled_posts
  drop constraint if exists scheduled_posts_script_length_check;

alter table public.scheduled_posts
  add constraint scheduled_posts_script_length_check
  check (script is null or (char_length(script) >= 1 and char_length(script) <= 20000));

alter table public.scheduled_posts
  drop constraint if exists scheduled_posts_pipeline_error_length_check;

alter table public.scheduled_posts
  add constraint scheduled_posts_pipeline_error_length_check
  check (pipeline_error is null or (char_length(pipeline_error) >= 1 and char_length(pipeline_error) <= 1000));

alter table public.scheduled_posts
  drop constraint if exists scheduled_posts_rejected_reason_length_check;

alter table public.scheduled_posts
  add constraint scheduled_posts_rejected_reason_length_check
  check (rejected_reason is null or (char_length(rejected_reason) >= 1 and char_length(rejected_reason) <= 1000));

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'scheduled_posts_created_by_api_key_id_fkey'
  ) then
    alter table public.scheduled_posts
      add constraint scheduled_posts_created_by_api_key_id_fkey
      foreign key (created_by_api_key_id) references public.user_api_keys (id) on delete set null;
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'scheduled_posts_updated_by_api_key_id_fkey'
  ) then
    alter table public.scheduled_posts
      add constraint scheduled_posts_updated_by_api_key_id_fkey
      foreign key (updated_by_api_key_id) references public.user_api_keys (id) on delete set null;
  end if;
end $$;

create index if not exists scheduled_posts_pipeline_status_idx
  on public.scheduled_posts (user_id, pipeline_status)
  where pipeline_status is not null;

create table if not exists public.api_key_persona_permissions (
  api_key_id uuid not null,
  persona_id uuid not null,
  scopes text[] not null,
  primary key (api_key_id, persona_id)
);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'api_key_persona_permissions_api_key_id_fkey'
  ) then
    alter table public.api_key_persona_permissions
      add constraint api_key_persona_permissions_api_key_id_fkey
      foreign key (api_key_id) references public.user_api_keys (id) on delete cascade;
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'api_key_persona_permissions_persona_id_fkey'
  ) then
    alter table public.api_key_persona_permissions
      add constraint api_key_persona_permissions_persona_id_fkey
      foreign key (persona_id) references public.personas (id) on delete cascade;
  end if;
end $$;

alter table public.api_key_persona_permissions
  drop constraint if exists api_key_persona_permissions_scopes_check;

alter table public.api_key_persona_permissions
  add constraint api_key_persona_permissions_scopes_check
  check (
    scopes <@ array['scripts:create', 'videos:upload', 'approve', 'schedule', 'publish']::text[]
  );

alter table public.api_key_persona_permissions enable row level security;

revoke all on table public.api_key_persona_permissions from anon, authenticated;

update public.user_api_keys as key
set persona_ids = granted.ids
from (
  select key_row.id, array_agg(persona.id order by persona.created_at) as ids
  from public.user_api_keys as key_row
  join public.personas as persona on persona.user_id = key_row.user_id
  where key_row.persona_ids is null
  group by key_row.id
) as granted
where key.id = granted.id
  and key.persona_ids is null;

insert into public.api_key_persona_permissions (api_key_id, persona_id, scopes)
select key.id,
       persona.id,
       case
         when key.approval_mode = 'yolo'
           then array['scripts:create', 'videos:upload', 'approve', 'schedule', 'publish']::text[]
         else array['scripts:create', 'videos:upload', 'schedule']::text[]
       end
from public.user_api_keys as key
join public.personas as persona
  on persona.user_id = key.user_id
 and (key.persona_ids is null or persona.id = any (key.persona_ids))
on conflict (api_key_id, persona_id) do nothing;
