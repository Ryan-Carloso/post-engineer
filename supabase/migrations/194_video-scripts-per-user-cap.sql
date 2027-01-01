create or replace function public.video_scripts_enforce_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('video_scripts:' || new.user_id::text, 0));

  select count(*)::integer
    into v_total
    from public.video_scripts vs
   where vs.user_id = new.user_id
     and not exists (select 1 from public.scheduled_posts sp where sp.script_id = vs.id);
  if v_total >= 500 then
    raise exception 'video_scripts: user already has the maximum of 500 scripts'
      using errcode = 'VSL01';
  end if;

  return new;
end;
$$;

revoke execute on function public.video_scripts_enforce_limit() from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.video_scripts_enforce_limit() from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.video_scripts_enforce_limit() from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.video_scripts_enforce_limit() to service_role;
  end if;
end;
$$;

drop trigger if exists video_scripts_enforce_limit on public.video_scripts;
create trigger video_scripts_enforce_limit
  before insert on public.video_scripts
  for each row execute function public.video_scripts_enforce_limit();
