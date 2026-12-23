alter table public.scheduled_posts add column if not exists prompt_ref text;
alter table public.video_scripts add column if not exists prompt_ref text;
alter table public.post_metrics add column if not exists prompt_ref text;

update public.scheduled_posts
set prompt_ref = 'legacy:' || prompt_version_id::text
where prompt_ref is null and prompt_version_id is not null;

update public.video_scripts
set prompt_ref = 'legacy:' || prompt_version_id::text
where prompt_ref is null and prompt_version_id is not null;

update public.post_metrics pm
set prompt_ref = coalesce(
  (select sp.prompt_ref from public.scheduled_posts sp where sp.id = pm.post_id),
  case when pm.prompt_version_id is null then null else 'legacy:' || pm.prompt_version_id::text end
)
where pm.prompt_ref is null
  and (pm.prompt_version_id is not null or exists (
    select 1 from public.scheduled_posts sp where sp.id = pm.post_id and sp.prompt_ref is not null
  ));

create index if not exists post_metrics_user_prompt_ref_idx
  on public.post_metrics (user_id, prompt_ref)
  where prompt_ref is not null;

create or replace function public.post_metrics_set_prompt_ref()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.prompt_ref is null then
    select coalesce(sp.prompt_ref, case when sp.prompt_version_id is null then null else 'legacy:' || sp.prompt_version_id::text end)
      into new.prompt_ref
    from public.scheduled_posts sp
    where sp.id = new.post_id;
    if new.prompt_ref is null and new.prompt_version_id is not null then
      new.prompt_ref := 'legacy:' || new.prompt_version_id::text;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists post_metrics_set_prompt_ref_trg on public.post_metrics;
create trigger post_metrics_set_prompt_ref_trg
  before insert on public.post_metrics
  for each row execute function public.post_metrics_set_prompt_ref();
