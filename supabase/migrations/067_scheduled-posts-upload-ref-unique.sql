with ranked as (
  select
    id,
    schedule_id,
    row_number() over (
      partition by media_ref
      order by slot_at, created_at, id
    ) as rank
  from public.scheduled_posts
  where media_kind = 'upload' and status in ('pending', 'ready')
),
doomed as (
  select id, schedule_id from ranked where rank > 1
),
removed as (
  delete from public.scheduled_posts slot
  using doomed
  where slot.id = doomed.id
    and slot.media_kind = 'upload'
    and slot.status in ('pending', 'ready')
  returning slot.schedule_id
)
delete from public.schedules schedule
using removed
where schedule.id = removed.schedule_id
  and not exists (
    select 1
    from public.scheduled_posts survivor
    where survivor.schedule_id = schedule.id
      and survivor.id not in (select id from doomed)
  );

create unique index if not exists scheduled_posts_upload_media_ref_key
  on public.scheduled_posts (media_ref)
  where media_kind = 'upload' and status in ('pending', 'ready');
