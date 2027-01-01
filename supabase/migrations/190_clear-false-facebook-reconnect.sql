update public.social_accounts a
set needs_reconnect = false,
    account_metadata = coalesce(a.account_metadata, '{}'::jsonb) - 'profileSyncFailedReason',
    updated_at = now()
where a.provider = 'facebook'
  and a.needs_reconnect
  and a.token_expires_at is null
  and coalesce(a.account_metadata->>'profileSyncFailedReason', 'unauthorized') = 'unauthorized'
  and (
    select l.status = 'published' and l.updated_at > timestamptz '2026-12-31 13:04:37+00'
    from public.publish_ledger l
    where l.provider = 'facebook'
      and l.account_id = a.provider_account_id
      and l.user_id = a.user_id
      and l.status <> 'in_progress'
    order by l.updated_at desc
    limit 1
  );
