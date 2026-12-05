alter table public.social_accounts
  drop constraint if exists social_accounts_user_provider_account_key;

alter table public.social_accounts
  add constraint social_accounts_user_provider_account_key
  unique (user_id, provider, provider_account_id);
