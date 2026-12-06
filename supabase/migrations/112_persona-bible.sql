alter table public.personas
  add column if not exists bible jsonb;

alter table public.personas
  add column if not exists bible_updated_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'personas_bible_object_check'
      and conrelid = 'public.personas'::regclass
  ) then
    alter table public.personas
      add constraint personas_bible_object_check
      check (bible is null or jsonb_typeof(bible) = 'object');
  end if;
end $$;
