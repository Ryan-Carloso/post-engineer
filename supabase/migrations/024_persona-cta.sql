alter table public.personas add column if not exists cta_text text;

alter table public.schedules add column if not exists post_cta_text text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'personas_cta_text_length_check'
  ) then
    alter table public.personas
      add constraint personas_cta_text_length_check
      check (cta_text is null or char_length(cta_text) <= 200);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'schedules_post_cta_text_length_check'
  ) then
    alter table public.schedules
      add constraint schedules_post_cta_text_length_check
      check (post_cta_text is null or char_length(post_cta_text) <= 200);
  end if;
end $$;
