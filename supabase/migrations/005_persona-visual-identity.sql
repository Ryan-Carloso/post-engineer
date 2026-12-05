update public.personas
   set avatar_url = null
 where photo_path is not null
   and avatar_url is not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.personas'::regclass
      and conname = 'personas_visual_identity_check'
  ) then
    alter table public.personas
      add constraint personas_visual_identity_check
      check (photo_path is null or avatar_url is null) not valid;
  end if;
end
$$;
