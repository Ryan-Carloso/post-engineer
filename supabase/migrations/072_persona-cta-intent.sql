alter table public.personas add column if not exists cta_type text not null default 'follow';
alter table public.personas add column if not exists cta_url text;
alter table public.personas add column if not exists cta_instruction text;

alter table public.schedules add column if not exists post_cta_type text not null default 'follow';
alter table public.schedules add column if not exists post_cta_url text;
alter table public.schedules add column if not exists post_cta_instruction text;

alter table public.personas drop column if exists cta_text;
alter table public.schedules drop column if exists post_cta_text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'personas_cta_type_check'
  ) then
    alter table public.personas
      add constraint personas_cta_type_check
      check (cta_type in ('follow', 'comment', 'share', 'save', 'link', 'buy', 'other'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'schedules_post_cta_type_check'
  ) then
    alter table public.schedules
      add constraint schedules_post_cta_type_check
      check (post_cta_type in ('follow', 'comment', 'share', 'save', 'link', 'buy', 'other'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'personas_cta_url_length_check'
  ) then
    alter table public.personas
      add constraint personas_cta_url_length_check
      check (cta_url is null or char_length(cta_url) <= 2048);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'personas_cta_instruction_length_check'
  ) then
    alter table public.personas
      add constraint personas_cta_instruction_length_check
      check (cta_instruction is null or char_length(cta_instruction) <= 500);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'schedules_post_cta_url_length_check'
  ) then
    alter table public.schedules
      add constraint schedules_post_cta_url_length_check
      check (post_cta_url is null or char_length(post_cta_url) <= 2048);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'schedules_post_cta_instruction_length_check'
  ) then
    alter table public.schedules
      add constraint schedules_post_cta_instruction_length_check
      check (post_cta_instruction is null or char_length(post_cta_instruction) <= 500);
  end if;
end $$;
