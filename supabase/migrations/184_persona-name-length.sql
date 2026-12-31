do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.personas'::regclass
      and conname = 'personas_name_length_check'
  ) then
    alter table public.personas
      add constraint personas_name_length_check
      check (char_length(name) <= 100) not valid;
  end if;

  if not exists (
    select 1
    from public.personas
    where char_length(name) > 100
  ) then
    alter table public.personas
      validate constraint personas_name_length_check;
  end if;
end
$$;
