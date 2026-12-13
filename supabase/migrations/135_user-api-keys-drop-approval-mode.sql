alter table public.user_api_keys
  drop constraint if exists user_api_keys_approval_mode_check;

alter table public.user_api_keys
  drop column if exists approval_mode;
