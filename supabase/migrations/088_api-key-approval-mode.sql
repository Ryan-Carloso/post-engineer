alter table public.user_api_keys
  add column if not exists approval_mode text not null default 'approval';

alter table public.user_api_keys
  drop constraint if exists user_api_keys_approval_mode_check;

alter table public.user_api_keys
  add constraint user_api_keys_approval_mode_check
  check (approval_mode in ('yolo', 'approval'));
