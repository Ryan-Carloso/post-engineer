do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end $$;

alter table public.user_profiles enable row level security;
drop policy if exists user_profiles_owner_all on public.user_profiles;
drop policy if exists user_profiles_select_own on public.user_profiles;
create policy user_profiles_select_own on public.user_profiles
  for select to authenticated
  using (auth.uid() = id);
revoke all on table public.user_profiles from anon, authenticated;
grant select on table public.user_profiles to authenticated;

alter table public.personas enable row level security;
drop policy if exists personas_owner_all on public.personas;
drop policy if exists personas_select_own on public.personas;
drop policy if exists personas_insert_own on public.personas;
drop policy if exists personas_update_own on public.personas;
drop policy if exists personas_delete_own on public.personas;
create policy personas_select_own on public.personas
  for select to authenticated
  using (auth.uid() = user_id);
revoke all on table public.personas from anon, authenticated;
grant select on table public.personas to authenticated;

alter table public.schedules enable row level security;
drop policy if exists schedules_owner_all on public.schedules;
drop policy if exists schedules_select_own on public.schedules;
drop policy if exists schedules_delete_own on public.schedules;
create policy schedules_select_own on public.schedules
  for select to authenticated
  using (auth.uid() = user_id);
revoke all on table public.schedules from anon, authenticated;
grant select on table public.schedules to authenticated;

alter table public.scheduled_posts enable row level security;
drop policy if exists scheduled_posts_owner_all on public.scheduled_posts;
drop policy if exists scheduled_posts_select_own on public.scheduled_posts;
drop policy if exists scheduled_posts_update_own on public.scheduled_posts;
drop policy if exists scheduled_posts_delete_own on public.scheduled_posts;
create policy scheduled_posts_select_own on public.scheduled_posts
  for select to authenticated
  using (auth.uid() = user_id);
revoke all on table public.scheduled_posts from anon, authenticated;
grant select on table public.scheduled_posts to authenticated;

alter table public.social_accounts enable row level security;
drop policy if exists social_accounts_owner_all on public.social_accounts;
drop policy if exists social_accounts_select_own on public.social_accounts;
drop policy if exists social_accounts_insert_own on public.social_accounts;
drop policy if exists social_accounts_update_own on public.social_accounts;
drop policy if exists social_accounts_delete_own on public.social_accounts;
create policy social_accounts_select_own on public.social_accounts
  for select to authenticated
  using (auth.uid() = user_id);
revoke all on table public.social_accounts from anon, authenticated;
grant select (
  id,
  user_id,
  provider,
  provider_account_id,
  account_name,
  account_metadata,
  token_expires_at,
  created_at,
  updated_at,
  last_used_at
) on table public.social_accounts to authenticated;

alter table public.video_generations enable row level security;
drop policy if exists video_generations_owner_all on public.video_generations;
drop policy if exists video_generations_select_own on public.video_generations;
drop policy if exists video_generations_delete_own on public.video_generations;
create policy video_generations_select_own on public.video_generations
  for select to authenticated
  using (auth.uid() = user_id);
revoke all on table public.video_generations from anon, authenticated;
grant select on table public.video_generations to authenticated;

alter table public.token_transactions enable row level security;
drop policy if exists token_transactions_select_own on public.token_transactions;
create policy token_transactions_select_own on public.token_transactions
  for select to authenticated
  using (auth.uid() = user_id);
revoke all on table public.token_transactions from anon, authenticated;
grant select on table public.token_transactions to authenticated;

alter table public.user_api_keys enable row level security;
alter table public.stripe_webhook_events enable row level security;
alter table public.mcp_oauth_clients enable row level security;
alter table public.oauth_states enable row level security;
alter table public.engine_heartbeat enable row level security;

revoke all on table public.user_api_keys from anon, authenticated;
revoke all on table public.stripe_webhook_events from anon, authenticated;
revoke all on table public.mcp_oauth_clients from anon, authenticated;
revoke all on table public.oauth_states from anon, authenticated;
revoke all on table public.engine_heartbeat from anon, authenticated;

create or replace function public.enforce_persona_image_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from public.personas where id = new.persona_id for update;
  if (select count(*) from public.persona_images where persona_id = new.persona_id) > 10 then
    raise exception 'persona image library is limited to 10 images' using errcode = 'PEL01';
  end if;
  return new;
end;
$$;

create or replace function public.set_primary_persona_image(p_persona_id uuid, p_image_id uuid, p_user_id uuid default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from public.personas
  where id = p_persona_id
    and user_id = coalesce(auth.uid(), p_user_id)
  for update;
  if not found then
    raise exception 'persona % not found for caller', p_persona_id using errcode = 'P0002';
  end if;
  update public.persona_images
  set is_primary = false
  where persona_id = p_persona_id and is_primary;
  update public.persona_images
  set is_primary = true
  where id = p_image_id and persona_id = p_persona_id;
  if not found then
    raise exception 'image % does not belong to persona %', p_image_id, p_persona_id
      using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.set_primary_persona_image(uuid, uuid, uuid) from public;
revoke execute on function public.set_primary_persona_image(uuid, uuid, uuid) from anon;
grant execute on function public.set_primary_persona_image(uuid, uuid, uuid) to authenticated;
grant execute on function public.set_primary_persona_image(uuid, uuid, uuid) to service_role;
