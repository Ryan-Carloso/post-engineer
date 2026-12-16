alter table public.social_accounts
  drop constraint if exists social_accounts_provider_check;
alter table public.social_accounts
  add constraint social_accounts_provider_check
  check (provider in ('youtube', 'instagram', 'bluesky', 'linkedin', 'threads', 'facebook', 'pinterest', '3speak', 'rumble', 'fanvue', 'telegram', 'kick'));

alter table public.live_destinations
  drop constraint if exists live_destinations_provider_check;
alter table public.live_destinations
  add constraint live_destinations_provider_check
  check (provider in ('youtube', 'facebook', 'rumble', 'kick'));
