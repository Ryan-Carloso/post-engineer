alter table public.personas
  add column if not exists identity_card jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'personas_identity_card_object_check'
      and conrelid = 'public.personas'::regclass
  ) then
    alter table public.personas
      add constraint personas_identity_card_object_check
      check (identity_card is null or jsonb_typeof(identity_card) = 'object');
  end if;
end $$;
