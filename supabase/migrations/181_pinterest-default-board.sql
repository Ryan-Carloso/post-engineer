alter table public.social_accounts
  add column if not exists pinterest_board_id text,
  add column if not exists pinterest_board_name text;

grant select (pinterest_board_id, pinterest_board_name) on table public.social_accounts to authenticated;
