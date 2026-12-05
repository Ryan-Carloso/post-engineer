do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'schedules'
      and column_name = 'post_script_prompt'
  ) then
    execute 'alter table public.schedules drop column post_script_prompt';
  end if;
end $$;
