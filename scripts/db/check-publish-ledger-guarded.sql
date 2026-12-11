begin;

create function pg_temp.expect_value(p_sql text, p_value text, p_label text)
returns void
language plpgsql
as $$
declare
  v_value text;
begin
  execute p_sql into v_value;
  if v_value is distinct from p_value then
    raise exception '% expected % but got %', p_label, p_value, v_value;
  end if;
end;
$$;

insert into public.user_profiles (id) values ('a0000000-0000-4000-8000-0000000000a1');

select pg_temp.expect_value($$select public.claim_publish_ledger_guarded('k1', 'threads', 'acc', 'a0000000-0000-4000-8000-0000000000a1', 360, 'token-1', false)->>'outcome'$$, 'claimed', 'a new key is claimed');
select pg_temp.expect_value($$select public.claim_publish_ledger_guarded('k1', 'threads', 'acc', 'a0000000-0000-4000-8000-0000000000a1', 360, 'token-2', false)->>'outcome'$$, 'in_progress', 'a live claim held by another token waits');
select pg_temp.expect_value($$select (public.claim_publish_ledger_guarded('k1', 'threads', 'acc', 'a0000000-0000-4000-8000-0000000000a1', 900, 'token-1', false)->>'resumed')$$, 'true', 'the holder of the token resumes its own claim');
select pg_temp.expect_value($$select (lease_until > now() + interval '14 minutes')::text || '/' || claim_token from public.publish_ledger where key = 'k1'$$, 'true/token-1', 'resuming renews the lease and keeps the token');

update public.publish_ledger set lease_until = now() - interval '1 second' where key = 'k1';
select pg_temp.expect_value($$select (public.claim_publish_ledger_guarded('k1', 'threads', 'acc', 'a0000000-0000-4000-8000-0000000000a1', 360, 'token-1', false)->>'outcome')$$, 'claimed', 'the holder resumes even after its lease ran out');

update public.publish_ledger set lease_until = now() - interval '1 second' where key = 'k1';
select pg_temp.expect_value($$select public.claim_publish_ledger_guarded('k1', 'threads', 'acc', 'a0000000-0000-4000-8000-0000000000a1', 360, 'token-3', false)::text$$, '{"expired": true, "outcome": "unknown"}', 'an expired claim without its token is never retried blindly');
select pg_temp.expect_value($$select status || '/' || coalesce(lease_until::text, 'null') from public.publish_ledger where key = 'k1'$$, 'unknown/null', 'the expired claim is marked unknown');
select pg_temp.expect_value($$select public.claim_publish_ledger_guarded('k1', 'threads', 'acc', 'a0000000-0000-4000-8000-0000000000a1', 360, 'token-1', true)->>'outcome'$$, 'unknown', 'an unknown key stays unknown');

select pg_temp.expect_value($$select public.claim_publish_ledger_guarded('k2', 'threads', 'acc', 'a0000000-0000-4000-8000-0000000000a1', 360, 'token-4', false)->>'outcome'$$, 'claimed', 'a second key is claimed');
update public.publish_ledger set lease_until = now() - interval '1 second' where key = 'k2';
select pg_temp.expect_value($$select public.claim_publish_ledger_guarded('k2', 'threads', 'acc', 'a0000000-0000-4000-8000-0000000000a1', 360, 'token-5', true)->>'outcome'$$, 'claimed', 'a caller holding a remote id takes over an expired claim to check it');
select pg_temp.expect_value($$select claim_token || '/' || status from public.publish_ledger where key = 'k2'$$, 'token-5/in_progress', 'the take-over stores the new token');

select pg_temp.expect_value($$select public.record_publish_ledger('k2', 'token-5', 'failed', null, 'boom', 'transient')::text$$, 'true', 'the holder records a failure');
select pg_temp.expect_value($$select public.claim_publish_ledger_guarded('k2', 'threads', 'acc', 'a0000000-0000-4000-8000-0000000000a1', 360, 'token-6', false)->>'outcome'$$, 'claimed', 'a recorded failure may be retried');
select pg_temp.expect_value($$select public.record_publish_ledger('k2', 'token-6', 'published', '{"success": true, "postId": "p1"}'::jsonb, null, null)::text$$, 'true', 'the holder records the post');
select pg_temp.expect_value($$select public.claim_publish_ledger_guarded('k2', 'threads', 'acc', 'a0000000-0000-4000-8000-0000000000a1', 360, 'token-6', true)->>'result'$$, '{"postId": "p1", "success": true}', 'a published key replays its result');
select pg_temp.expect_value($$select public.claim_publish_ledger_guarded('k2', 'threads', 'acc', 'b0000000-0000-4000-8000-0000000000b1', 360, 'token-7', false)->>'outcome'$$, 'forbidden', 'another user never claims the key');

rollback;
