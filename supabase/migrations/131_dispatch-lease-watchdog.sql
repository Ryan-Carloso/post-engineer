create or replace function public.scheduled_posts_set_dispatch()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_at timestamptz;
  v_alarm timestamptz;
  v_next timestamptz;
  v_alarm_counts boolean;
begin
  if new.status in ('ready', 'publishing') then
    v_alarm := greatest(new.slot_at, coalesce(new.publish_not_before, new.slot_at));
    begin
      select
        coalesce(bool_or(jsonb_typeof(elem->'native') is distinct from 'object'), true),
        min(
          case
            when elem->>'nextEventAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}'
              then (elem->>'nextEventAt')::timestamptz
          end
        )
        into v_alarm_counts, v_next
      from jsonb_array_elements(new.publish_outcomes) as elem
      where coalesce(elem->>'status', '') not in ('published', 'failed');
    exception
      when invalid_datetime_format or datetime_field_overflow then
        v_alarm_counts := true;
        v_next := null;
    end;
    v_at := greatest(least(case when v_alarm_counts then v_alarm end, v_next), new.publish_not_before);
  else
    v_at := null;
  end if;
  if tg_op = 'INSERT'
    or v_at is distinct from old.dispatch_at
    or new.status is distinct from old.status then
    new.dispatch_at := v_at;
    new.dispatch_version := case when tg_op = 'INSERT' then 1 else old.dispatch_version + 1 end;
    new.dispatch_set_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists scheduled_posts_set_dispatch on public.scheduled_posts;
create trigger scheduled_posts_set_dispatch
  before insert or update of status, slot_at, publish_not_before, publish_outcomes on public.scheduled_posts
  for each row execute function public.scheduled_posts_set_dispatch();
