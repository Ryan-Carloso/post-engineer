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

create function pg_temp.claim(p_key text, p_token text, p_previous_token text, p_reclaim boolean)
returns text
language sql
as $$
  select public.claim_publish_ledger(
    p_key, 'youtube', 'acc-1', 'f0000000-0000-4000-8000-0000000000aa', 360, p_token, p_previous_token, p_reclaim
  )->>'outcome';
$$;

select pg_temp.expect_value($$select pg_temp.claim('publish:slot:s1:video:v.mp4:youtube:acc-1', 'token-a', null, false)$$, 'claimed', 'a fresh key is claimed');

select pg_temp.expect_value($$select status || '/' || claim_token from public.publish_ledger where key = 'publish:slot:s1:video:v.mp4:youtube:acc-1'$$, 'in_progress/token-a', 'the claim holds the row in progress with the token it was given');

select pg_temp.expect_value($$select pg_temp.claim('publish:slot:s1:video:v.mp4:youtube:acc-1', 'token-b', null, false)$$, 'in_progress', 'a live claim is not taken from another invocation');

select pg_temp.expect_value($$select pg_temp.claim('publish:slot:s1:video:v.mp4:youtube:acc-1', 'token-b', 'token-a', false)$$, 'claimed', 'the invocation that holds the token resumes its own claim');

select pg_temp.expect_value($$select claim_token from public.publish_ledger where key = 'publish:slot:s1:video:v.mp4:youtube:acc-1'$$, 'token-b', 'the resume takes the new token');

update public.publish_ledger
set claim_token = 'token-b', lease_until = now() - interval '1 minute'
where key = 'publish:slot:s1:video:v.mp4:youtube:acc-1';

select pg_temp.expect_value($$select pg_temp.claim('publish:slot:s1:video:v.mp4:youtube:acc-1', 'token-c', 'token-b', false)$$, 'claimed', 'a hop resumes the claim its own token left behind');

update public.publish_ledger
set claim_token = 'token-c', lease_until = now() - interval '1 minute'
where key = 'publish:slot:s1:video:v.mp4:youtube:acc-1';

select pg_temp.expect_value($$select pg_temp.claim('publish:slot:s1:video:v.mp4:youtube:acc-1', 'token-d', null, false)$$, 'orphaned', 'a row that expired in progress with no token of ours is not claimed again');

select pg_temp.expect_value($$select status || '/' || claim_token from public.publish_ledger where key = 'publish:slot:s1:video:v.mp4:youtube:acc-1'$$, 'in_progress/token-c', 'an orphaned row is left exactly as it was');

select pg_temp.expect_value($$select pg_temp.claim('publish:slot:s1:video:v.mp4:youtube:acc-1', 'token-d', null, true)$$, 'claimed', 'a row whose stored media state proves nothing was posted is reclaimed');

update public.publish_ledger
set status = 'published', result = '{"accountId": "acc-1", "success": true}'::jsonb, lease_until = null,
    claim_token = null
where key = 'publish:slot:s1:video:v.mp4:youtube:acc-1';

select pg_temp.expect_value($$select pg_temp.claim('publish:slot:s1:video:v.mp4:youtube:acc-1', 'token-e', null, true)$$, 'published', 'a recorded post is replayed, never claimed again');

select pg_temp.expect_value($$select public.claim_publish_ledger('publish:slot:s1:video:v.mp4:youtube:acc-1', 'youtube', 'acc-1', 'f0000000-0000-4000-8000-0000000000aa', 360, 'token-e', null, false)->'result'->>'accountId'$$, 'acc-1', 'the replay carries the recorded result');

update public.publish_ledger
set status = 'unknown', result = null, error = 'lost', error_code = null
where key = 'publish:slot:s1:video:v.mp4:youtube:acc-1';

select pg_temp.expect_value($$select pg_temp.claim('publish:slot:s1:video:v.mp4:youtube:acc-1', 'token-f', null, true)$$, 'unknown', 'a row marked unknown stays unknown even when a reclaim is asked for');

update public.publish_ledger
set status = 'failed', error = 'transient', lease_until = null, claim_token = null
where key = 'publish:slot:s1:video:v.mp4:youtube:acc-1';

select pg_temp.expect_value($$select pg_temp.claim('publish:slot:s1:video:v.mp4:youtube:acc-1', 'token-g', null, false)$$, 'claimed', 'a row whose failure was recorded is claimed again for the retry');

select pg_temp.expect_value($$select public.claim_publish_ledger('publish:slot:s1:video:v.mp4:youtube:acc-1', 'youtube', 'acc-1', 'f0000000-0000-4000-8000-0000000000bb', 360, 'token-h', null, false)->>'outcome'$$, 'forbidden', 'another owner never claims the key');

rollback;
