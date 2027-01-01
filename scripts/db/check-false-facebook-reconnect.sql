begin;

insert into public.social_accounts (user_id, provider, provider_account_id, account_metadata, encrypted_tokens, token_expires_at, needs_reconnect)
select 'cccccccc-0000-4000-8000-000000000190', provider, account, metadata::jsonb, 'x', expires_at, true
from (values
  ('facebook', 'works', '{"profileSyncFailedReason": "unauthorized", "kept": "yes"}', null::timestamptz),
  ('facebook', 'works-in-progress', '{"profileSyncFailedReason": "unauthorized"}', null),
  ('facebook', 'refused-later', '{"profileSyncFailedReason": "unauthorized"}', null),
  ('facebook', 'published-before', '{"profileSyncFailedReason": "unauthorized"}', null),
  ('facebook', 'never-published', '{"profileSyncFailedReason": "unauthorized"}', null),
  ('facebook', 'other-reason', '{"profileSyncFailedReason": "insufficient_scopes"}', null),
  ('facebook', 'expires', '{"profileSyncFailedReason": "unauthorized"}', now()),
  ('threads', 'other-network', '{"profileSyncFailedReason": "unauthorized"}', null)
) as rows (provider, account, metadata, expires_at);

insert into public.publish_ledger (key, provider, account_id, user_id, status, updated_at)
select 'check-190:' || account || ':' || status, provider, account, 'cccccccc-0000-4000-8000-000000000190', status, at::timestamptz
from (values
  ('facebook', 'works', 'failed', '2026-12-31 14:00+00'),
  ('facebook', 'works', 'published', '2026-12-31 16:00+00'),
  ('facebook', 'works-in-progress', 'published', '2026-12-31 16:00+00'),
  ('facebook', 'works-in-progress', 'in_progress', '2026-12-31 17:00+00'),
  ('facebook', 'refused-later', 'published', '2026-12-31 16:00+00'),
  ('facebook', 'refused-later', 'failed', '2026-12-31 17:00+00'),
  ('facebook', 'published-before', 'published', '2026-12-15 19:00+00'),
  ('facebook', 'other-reason', 'published', '2026-12-31 16:00+00'),
  ('facebook', 'expires', 'published', '2026-12-31 16:00+00'),
  ('threads', 'other-network', 'published', '2026-12-31 16:00+00')
) as rows (provider, account, status, at);

\i supabase/migrations/190_clear-false-facebook-reconnect.sql
\i supabase/migrations/190_clear-false-facebook-reconnect.sql

do $$
declare
  v_cleared text;
  v_metadata jsonb;
begin
  select string_agg(provider_account_id, ',' order by provider_account_id)
    into v_cleared
    from public.social_accounts
   where user_id = 'cccccccc-0000-4000-8000-000000000190' and not needs_reconnect;
  if v_cleared is distinct from 'works,works-in-progress' then
    raise exception 'cleared % instead of only the Pages proven to work', v_cleared;
  end if;
  select account_metadata into v_metadata
    from public.social_accounts
   where user_id = 'cccccccc-0000-4000-8000-000000000190' and provider_account_id = 'works';
  if v_metadata is distinct from '{"kept": "yes"}'::jsonb then
    raise exception 'metadata of a cleared Page is %', v_metadata;
  end if;
end;
$$;

rollback;
