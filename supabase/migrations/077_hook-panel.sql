alter table public.personas
  add column if not exists hook_panel boolean not null default true;

alter table public.schedules
  add column if not exists post_hook_panel boolean;
