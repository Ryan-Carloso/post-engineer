create table if not exists public.post_captions (
  scheduled_post_id uuid primary key,
  user_id uuid not null,
  video_id text,
  status text not null,
  attempts integer not null,
  next_attempt_at timestamptz,
  track_id text,
  language text,
  fetched_at timestamptz,
  raw_text text,
  text_purge_after timestamptz,
  char_count integer,
  script_similarity real,
  script_mismatch boolean,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint post_captions_scheduled_post_id_fkey
    foreign key (scheduled_post_id) references public.scheduled_posts(id) on delete cascade,
  constraint post_captions_user_id_fkey
    foreign key (user_id) references public.user_profiles(id) on delete cascade,
  constraint post_captions_status_check
    check (status in ('ok', 'not_ready', 'forbidden', 'quota_exceeded', 'scope_missing', 'not_found', 'failed')),
  constraint post_captions_retry_check
    check (next_attempt_at is null or status in ('not_ready', 'quota_exceeded', 'failed')),
  constraint post_captions_attempts_check
    check (attempts between 1 and 5),
  constraint post_captions_video_id_check
    check (case when video_id is null then status = 'not_found' else video_id ~ '^[A-Za-z0-9_-]{11}$' end),
  constraint post_captions_shape_check
    check (
      case
        when status <> 'ok' then num_nonnulls(
          track_id, language, fetched_at, raw_text, text_purge_after, char_count, script_similarity, script_mismatch
        ) = 0
        else track_id is not null
          and language is not null
          and fetched_at is not null
          and char_count is not null
          and text_purge_after is not null
          and text_purge_after > fetched_at
          and text_purge_after <= fetched_at + interval '720 hours'
      end
    ),
  constraint post_captions_text_check
    check (char_count is null or (char_count > 0 and (raw_text is null or char_length(raw_text) = char_count))),
  constraint post_captions_similarity_check
    check (
      (script_similarity is null) = (script_mismatch is null)
      and (script_similarity is null or script_similarity between 0 and 1)
    )
);

create index if not exists post_captions_user_idx
  on public.post_captions (user_id);

create index if not exists post_captions_purge_idx
  on public.post_captions (text_purge_after)
  where raw_text is not null;

create index if not exists post_captions_retry_idx
  on public.post_captions (user_id, next_attempt_at)
  where next_attempt_at is not null;

alter table public.post_captions enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'post_captions'
      and policyname = 'post_captions_select_own'
  ) then
    create policy post_captions_select_own on public.post_captions
      for select to authenticated using (auth.uid() = user_id);
  end if;
end $$;

revoke all on table public.post_captions from public;
revoke all on table public.post_captions from anon, authenticated;
grant select on table public.post_captions to authenticated;

create or replace function public.post_caption_video_url(p_outcomes jsonb)
returns text
language sql
immutable
set search_path = public
as $$
  select o.outcome->>'videoUrl'
  from jsonb_array_elements(case when jsonb_typeof(p_outcomes) = 'array' then p_outcomes else '[]'::jsonb end)
    with ordinality o(outcome, position)
  where o.outcome->>'provider' = 'youtube'
    and (o.outcome->>'status') is distinct from 'failed'
    and jsonb_typeof(o.outcome->'accountId') = 'string'
    and (o.outcome->>'accountId') <> ''
    and (o.outcome->>'videoUrl') ~ '^https?://(www\.|m\.)?(youtube\.com/watch\?((v[A-Za-z0-9_]+|[A-Za-uw-z_][A-Za-z0-9_]*)=[A-Za-z0-9_.~%+-]*&)*v=[A-Za-z0-9_-]{11}(&[A-Za-z0-9_.~%=&+-]*)?|youtube\.com/shorts/[A-Za-z0-9_-]{11}(\?(v[A-Za-z0-9_]+|[A-Za-uw-z_][A-Za-z0-9_]*)=[A-Za-z0-9_.~%+-]*(&(v[A-Za-z0-9_]+|[A-Za-uw-z_][A-Za-z0-9_]*)=[A-Za-z0-9_.~%+-]*)*)?|youtu\.be/[A-Za-z0-9_-]{11}(\?[A-Za-z0-9_.~%=&+-]*)?)(#[A-Za-z0-9_.~%=&+-]*)?$'
  order by o.position
  limit 1;
$$;

create or replace function public.find_user_captions_due(p_user_id uuid, p_now timestamptz, p_limit integer)
returns table (
  post_id uuid,
  published_at timestamptz,
  publish_outcomes jsonb,
  attempts integer,
  script_found boolean,
  script_hook text,
  script_body text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    sp.id,
    sp.published_at,
    sp.publish_outcomes,
    coalesce(pc.attempts, 0),
    vs.id is not null,
    vs.hook,
    vs.body
  from public.scheduled_posts sp
  left join public.post_captions pc on pc.scheduled_post_id = sp.id
  left join public.video_scripts vs on vs.id = sp.script_id and vs.user_id = sp.user_id
  where sp.user_id = p_user_id
    and sp.status = 'published'
    and sp.published_at <= p_now - interval '72 hours'
    and sp.published_at > p_now - interval '672 hours'
    and public.post_caption_video_url(sp.publish_outcomes) is not null
    and (pc.scheduled_post_id is null or pc.next_attempt_at <= p_now)
  order by coalesce(pc.next_attempt_at, sp.published_at + interval '72 hours'), sp.id
  limit p_limit;
$$;

create or replace function public.next_caption_event(p_user_id uuid, p_now timestamptz)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select least(
    (
      select min(pc.text_purge_after)
      from public.post_captions pc
      where pc.user_id = p_user_id and pc.raw_text is not null
    ),
    (
      select min(coalesce(pc.next_attempt_at, sp.published_at + interval '72 hours'))
      from public.scheduled_posts sp
      left join public.post_captions pc on pc.scheduled_post_id = sp.id
      where sp.user_id = p_user_id
        and sp.status = 'published'
        and sp.published_at > p_now - interval '672 hours'
        and public.post_caption_video_url(sp.publish_outcomes) is not null
        and (pc.scheduled_post_id is null or pc.next_attempt_at is not null)
    )
  );
$$;

create or replace function public.purge_expired_caption_text(p_now timestamptz, p_user_id uuid)
returns integer
language sql
security definer
set search_path = public
as $$
  with purged as (
    update public.post_captions
    set raw_text = null, updated_at = p_now
    where raw_text is not null
      and text_purge_after <= p_now
      and (p_user_id is null or user_id = p_user_id)
    returning 1
  )
  select count(*)::integer from purged;
$$;

create or replace function public.plan_metrics_alarm(p_user_id uuid, p_now timestamptz, p_fired boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fired_at timestamptz;
  v_version bigint;
  v_next_mark timestamptz;
  v_at timestamptz;
begin
  update public.user_profiles
  set metrics_alarm_fired_at = case when p_fired then p_now else metrics_alarm_fired_at end,
      metrics_alarm_version = metrics_alarm_version + 1
  where id = p_user_id
  returning metrics_alarm_fired_at, metrics_alarm_version into v_fired_at, v_version;

  if not found then
    return jsonb_build_object('outcome', 'missing');
  end if;

  select min(sp.published_at + make_interval(hours => w.start_hours))
  into v_next_mark
  from public.scheduled_posts sp
  cross join (values ('3d', 72), ('7d', 168), ('28d', 672)) w(metrics_window, start_hours)
  where sp.user_id = p_user_id
    and sp.status = 'published'
    and sp.published_at is not null
    and not exists (
      select 1 from public.post_metrics_done pmd
      where pmd.post_id = sp.id and pmd.metrics_window = w.metrics_window
    )
    and jsonb_typeof(sp.publish_outcomes) = 'array'
    and exists (
      select 1 from jsonb_array_elements(sp.publish_outcomes) o(outcome)
      where public.post_metrics_outcome_connected(sp.user_id, o.outcome)
    );

  v_next_mark := least(v_next_mark, public.next_caption_event(p_user_id, p_now));

  if v_next_mark is null then
    v_at := null;
  else
    v_at := greatest(v_next_mark, p_now, coalesce(v_fired_at + interval '24 hours', v_next_mark));
  end if;

  update public.user_profiles
  set metrics_alarm_at = v_at,
      metrics_alarm_set_at = null
  where id = p_user_id;

  return jsonb_build_object('outcome', 'planned', 'at', v_at, 'version', v_version, 'fired_at', v_fired_at);
end;
$$;

alter function public.find_user_captions_due(uuid, timestamptz, integer) set statement_timeout = '30s';
alter function public.next_caption_event(uuid, timestamptz) set statement_timeout = '30s';
alter function public.purge_expired_caption_text(timestamptz, uuid) set statement_timeout = '30s';
alter function public.plan_metrics_alarm(uuid, timestamptz, boolean) set statement_timeout = '30s';

revoke execute on function public.post_caption_video_url(jsonb) from public;
revoke execute on function public.post_caption_video_url(jsonb) from anon;
revoke execute on function public.post_caption_video_url(jsonb) from authenticated;
grant execute on function public.post_caption_video_url(jsonb) to service_role;

revoke execute on function public.find_user_captions_due(uuid, timestamptz, integer) from public;
revoke execute on function public.find_user_captions_due(uuid, timestamptz, integer) from anon;
revoke execute on function public.find_user_captions_due(uuid, timestamptz, integer) from authenticated;
grant execute on function public.find_user_captions_due(uuid, timestamptz, integer) to service_role;

revoke execute on function public.next_caption_event(uuid, timestamptz) from public;
revoke execute on function public.next_caption_event(uuid, timestamptz) from anon;
revoke execute on function public.next_caption_event(uuid, timestamptz) from authenticated;
grant execute on function public.next_caption_event(uuid, timestamptz) to service_role;

revoke execute on function public.purge_expired_caption_text(timestamptz, uuid) from public;
revoke execute on function public.purge_expired_caption_text(timestamptz, uuid) from anon;
revoke execute on function public.purge_expired_caption_text(timestamptz, uuid) from authenticated;
grant execute on function public.purge_expired_caption_text(timestamptz, uuid) to service_role;

revoke execute on function public.plan_metrics_alarm(uuid, timestamptz, boolean) from public;
revoke execute on function public.plan_metrics_alarm(uuid, timestamptz, boolean) from anon;
revoke execute on function public.plan_metrics_alarm(uuid, timestamptz, boolean) from authenticated;
grant execute on function public.plan_metrics_alarm(uuid, timestamptz, boolean) to service_role;
