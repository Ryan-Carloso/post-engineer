alter table public.social_accounts
  add column if not exists needs_reconnect boolean not null default false;

grant select (needs_reconnect) on table public.social_accounts to authenticated;
