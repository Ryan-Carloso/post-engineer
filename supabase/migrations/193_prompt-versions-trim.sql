create index if not exists scheduled_posts_prompt_version_id_idx
  on public.scheduled_posts (prompt_version_id) where prompt_version_id is not null;
create index if not exists scheduled_posts_prompt_ref_idx
  on public.scheduled_posts (lower(prompt_ref)) where prompt_ref is not null;
create index if not exists video_scripts_prompt_version_id_idx
  on public.video_scripts (prompt_version_id) where prompt_version_id is not null;
create index if not exists video_scripts_prompt_ref_idx
  on public.video_scripts (lower(prompt_ref)) where prompt_ref is not null;
create index if not exists post_metrics_prompt_version_id_idx
  on public.post_metrics (prompt_version_id) where prompt_version_id is not null;
create index if not exists post_metrics_prompt_ref_idx
  on public.post_metrics (lower(prompt_ref)) where prompt_ref is not null;

create or replace function public.prompt_version_in_use(p_version_id uuid)
returns boolean
language sql
volatile
set search_path = public
as $$
  select exists (select 1 from public.scheduled_posts where prompt_version_id = p_version_id)
      or exists (select 1 from public.scheduled_posts where lower(prompt_ref) = 'legacy:' || p_version_id::text)
      or exists (select 1 from public.video_scripts where prompt_version_id = p_version_id)
      or exists (select 1 from public.video_scripts where lower(prompt_ref) = 'legacy:' || p_version_id::text)
      or exists (select 1 from public.post_metrics where prompt_version_id = p_version_id)
      or exists (select 1 from public.post_metrics where lower(prompt_ref) = 'legacy:' || p_version_id::text)
$$;

create or replace function public.remove_unused_prompt_versions(p_prompt_id uuid, p_keep integer)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_candidates uuid[];
begin
  select array_agg(locked.id)
    into v_candidates
  from (
    select pv.id
      from public.prompt_versions pv
     where pv.id in (
       select older.id
         from public.prompt_versions older
        where older.prompt_id = p_prompt_id
        order by older.version desc
       offset p_keep
     )
       for update skip locked
  ) locked;

  delete from public.prompt_versions pv
   where pv.id = any (v_candidates)
     and not public.prompt_version_in_use(pv.id);
end;
$$;

create or replace function public.prompt_versions_trim()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.remove_unused_prompt_versions(new.prompt_id, 50);
  return null;
end;
$$;

create or replace function public.user_prompts_remove_versions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.remove_unused_prompt_versions(old.id, 0);
  return old;
end;
$$;

revoke execute on function public.prompt_version_in_use(uuid) from public;
revoke execute on function public.remove_unused_prompt_versions(uuid, integer) from public;
revoke execute on function public.prompt_versions_trim() from public;
revoke execute on function public.user_prompts_remove_versions() from public;

do $$
declare
  v_signature text;
begin
  foreach v_signature in array array[
    'public.prompt_version_in_use(uuid)',
    'public.remove_unused_prompt_versions(uuid, integer)',
    'public.prompt_versions_trim()',
    'public.user_prompts_remove_versions()'
  ] loop
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke execute on function %s from anon', v_signature);
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('revoke execute on function %s from authenticated', v_signature);
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', v_signature);
    end if;
  end loop;
end;
$$;

drop trigger if exists prompt_versions_trim on public.prompt_versions;
create trigger prompt_versions_trim
  after insert on public.prompt_versions
  for each row when (new.prompt_id is not null)
  execute function public.prompt_versions_trim();

drop trigger if exists user_prompts_remove_versions on public.user_prompts;
create trigger user_prompts_remove_versions
  before delete on public.user_prompts
  for each row execute function public.user_prompts_remove_versions();

delete from public.prompt_versions pv
 where pv.id in (
   select locked.id
     from public.prompt_versions locked
    where locked.source = 'user'
      and locked.prompt_id is null
      and not public.prompt_version_in_use(locked.id)
      for update skip locked
 )
   and not public.prompt_version_in_use(pv.id);
