alter table public.schedules
  add column if not exists publish_mode text not null default 'scheduled';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'schedules_publish_mode_check'
  ) then
    alter table public.schedules
      add constraint schedules_publish_mode_check
      check (publish_mode in ('scheduled', 'asap'));
  end if;
end $$;

comment on column public.schedules.publish_mode is
  'How the post publishes: scheduled (at the slot times) or asap (published the moment generation finishes, no scheduled time).';
