alter table public.post_metrics add column if not exists persona_id uuid;
alter table public.post_metrics add column if not exists script_angle text;

create index if not exists post_metrics_user_persona_idx
  on public.post_metrics (user_id, persona_id);

create or replace function public.post_metrics_set_persona()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.persona_id is null then
    select s.persona_id into new.persona_id
    from public.scheduled_posts sp
    join public.schedules s on s.id = sp.schedule_id
    where sp.id = new.post_id;
  end if;
  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'post_metrics_set_persona_trg'
      and tgrelid = 'public.post_metrics'::regclass
  ) then
    create trigger post_metrics_set_persona_trg
      before insert on public.post_metrics
      for each row execute function public.post_metrics_set_persona();
  end if;
end $$;

update public.post_metrics pm
set persona_id = s.persona_id
from public.scheduled_posts sp
join public.schedules s on s.id = sp.schedule_id
where pm.post_id = sp.id and pm.persona_id is null;
