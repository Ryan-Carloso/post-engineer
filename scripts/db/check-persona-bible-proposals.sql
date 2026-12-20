begin;

create function pg_temp.expect_state(p_sql text, p_state text, p_label text)
returns void
language plpgsql
as $$
declare
  v_state text;
begin
  begin
    execute p_sql;
    v_state := 'ok';
  exception
    when others then
      v_state := sqlstate;
  end;
  if v_state is distinct from p_state then
    raise exception '% expected sqlstate % but got %', p_label, p_state, v_state;
  end if;
end;
$$;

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
create function pg_temp.queue(p_persona uuid, p_account text, p_name text)
returns text
language sql
as $$
  select string_agg(status, ',')
  from public.queue_experiment(
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', p_persona, 'youtube', p_account, 'hook', 'retention', 'hypothesis ' || p_name,
    'A ' || p_name, 'do A', 'B ' || p_name, 'do B', null, 6, 5
  );
$$;

create function pg_temp.id_of(p_name text)
returns uuid
language sql
as $$
  select id from public.experiments where hypothesis = 'hypothesis ' || p_name;
$$;

create function pg_temp.status_of(p_name text)
returns text
language sql
as $$
  select status || coalesce(':' || stopped_by, '') from public.experiments where hypothesis = 'hypothesis ' || p_name;
$$;

create function pg_temp.finish(p_name text, p_label text)
returns void
language sql
as $$
  select public.finish_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of(p_name), jsonb_build_object('label', p_label));
$$;

insert into public.user_profiles (id, access_until) values
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2027-06-01T00:00:00Z'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', '2027-06-01T00:00:00Z');

insert into public.personas (id, user_id, name, is_real_person, bible, bible_updated_at) values
  ('dddddddd-dddd-dddd-dddd-dddddddddd61', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Fiction', false, '{"version": 1, "tone": "calm"}', '2026-12-01T00:00:00Z'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd62', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Real', true, null, null),
  ('dddddddd-dddd-dddd-dddd-dddddddddd63', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'Foreign', false, null, null);

insert into public.persona_default_accounts (persona_id, provider, provider_account_id) values
  ('dddddddd-dddd-dddd-dddd-dddddddddd61', 'youtube', 'UC-fiction'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd62', 'youtube', 'UC-real');

select pg_temp.expect_state(
  $$insert into public.personas (user_id, name) values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Nameless')$$,
  '23502', 'a new persona must say whether it is a real person');

select pg_temp.expect_value(
  $$select pg_temp.queue('dddddddd-dddd-dddd-dddd-dddddddddd61', 'UC-fiction', 'fiction')$$,
  'running', 'a test of a fictional persona starts at once');

select pg_temp.expect_value(
  $$select pg_temp.queue('dddddddd-dddd-dddd-dddd-dddddddddd62', 'UC-real', 'real-one')$$,
  'awaiting_owner', 'a test of a real-person persona waits for the owner');

select pg_temp.expect_value(
  $$select pg_temp.queue('dddddddd-dddd-dddd-dddd-dddddddddd62', 'UC-real', 'real-two')$$,
  'awaiting_owner', 'a second test of a real-person persona waits for the owner too');

select pg_temp.expect_state(
  $$select * from public.decide_experiment('cccccccc-cccc-cccc-cccc-cccccccccccc', pg_temp.id_of('real-one'), true)$$,
  'PT404', 'another user cannot approve the test');

select pg_temp.expect_state(
  $$select * from public.decide_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('fiction'), true)$$,
  'PT409', 'a test that is not awaiting the owner cannot be approved');

select pg_temp.expect_value(
  $$select status from public.decide_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('real-one'), true)$$,
  'running', 'an approved test starts when the slot is free');

select pg_temp.expect_value(
  $$select status from public.decide_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('real-two'), true)$$,
  'queued', 'an approved test queues behind the running one');

select pg_temp.expect_value(
  $$select pg_temp.queue('dddddddd-dddd-dddd-dddd-dddddddddd62', 'UC-real', 'real-three')$$,
  'awaiting_owner', 'a third test waits for the owner');

select pg_temp.expect_value(
  $$select status || ':' || stopped_by from public.decide_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('real-three'), false)$$,
  'stopped:owner', 'a rejected test is stopped by the owner');

select pg_temp.expect_state(
  $$select * from public.stop_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('real-one'), 'agent')$$,
  'PT403', 'an agent cannot stop a running test of a real-person persona');

select pg_temp.expect_value(
  $$select pg_temp.status_of('real-one')$$,
  'running', 'the refused stop leaves the test running');

select pg_temp.expect_value(
  $$select status || ':' || stopped_by from public.stop_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('real-two'), 'agent')$$,
  'stopped:agent', 'an agent may still withdraw a queued test of a real-person persona');

select pg_temp.expect_value(
  $$select status || ':' || stopped_by from public.stop_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('real-one'), 'owner')$$,
  'stopped:owner', 'the owner stops a running test of a real-person persona');

select pg_temp.finish('fiction', 'clear');

select pg_temp.expect_state(
  $$select * from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd62',
    pg_temp.id_of('fiction'), '{"tone": "warm"}', 'style', 'test fiction')$$,
  'PT422', 'a test of another persona cannot back a proposal');

select pg_temp.expect_state(
  $$select * from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd62',
    pg_temp.id_of('real-one'), '{"tone": "warm"}', 'style', 'test real')$$,
  'PT422', 'a stopped test cannot back a proposal');

select pg_temp.expect_state(
  $$select * from public.propose_persona_bible_change('cccccccc-cccc-cccc-cccc-cccccccccccc', 'dddddddd-dddd-dddd-dddd-dddddddddd61',
    pg_temp.id_of('fiction'), '{"tone": "warm"}', 'style', 'test fiction')$$,
  'PT404', 'another user cannot propose for the persona');

select pg_temp.expect_state(
  $$select * from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd61',
    pg_temp.id_of('fiction'), '{"version": 1}', 'style', 'test fiction')$$,
  '23514', 'a proposal cannot change the bible version');

select pg_temp.expect_state(
  $$select * from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd61',
    pg_temp.id_of('fiction'), '{"tone": "warm"}', 'voice', 'test fiction')$$,
  '23514', 'the layer is core or style');

select pg_temp.expect_value(
  $$select status from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd61',
    pg_temp.id_of('fiction'), '{"tone": "warm"}', 'style', 'test fiction')$$,
  'pending', 'a clear finished test of the persona backs a proposal');

select pg_temp.expect_state(
  $$select * from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd61',
    pg_temp.id_of('fiction'), '{"tone": "loud"}', 'style', 'test fiction')$$,
  'PT409', 'one test backs one proposal');

select pg_temp.expect_state(
  $$select * from public.decide_persona_bible_proposal('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    (select id from public.persona_bible_proposals), 'auto', '{"version": 1, "tone": "warm"}', '2026-11-01T00:00:00Z', 'test fiction', null)$$,
  'PT412', 'a bible that changed since it was read is not overwritten');

select pg_temp.expect_state(
  $$select * from public.decide_persona_bible_proposal('cccccccc-cccc-cccc-cccc-cccccccccccc',
    (select id from public.persona_bible_proposals), 'owner', null, null, null, null)$$,
  'PT404', 'another user cannot decide the proposal');

select pg_temp.expect_state(
  $$select * from public.decide_persona_bible_proposal('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    (select id from public.persona_bible_proposals), 'auto', null, null, null, null)$$,
  'PT400', 'only the owner rejects a proposal');

select pg_temp.expect_value(
  $$select status || ':' || decided_by || ':' || applied_version from public.decide_persona_bible_proposal('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    (select id from public.persona_bible_proposals), 'auto', '{"version": 1, "tone": "warm"}', '2026-12-01T00:00:00Z', 'test fiction',
    array['eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01']::uuid[])$$,
  'applied:auto:1', 'an applied proposal saves a bible version');

select pg_temp.expect_value(
  $$select bible ->> 'tone' from public.personas where id = 'dddddddd-dddd-dddd-dddd-dddddddddd61'$$,
  'warm', 'the persona carries the applied bible');

select pg_temp.expect_value(
  $$select author || ':' || reason || ':' || cardinality(evidence_post_ids) from public.persona_bible_versions
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd61'$$,
  'agent:test fiction:1', 'the version cites the test and its posts as the agent');

select pg_temp.expect_state(
  $$select * from public.decide_persona_bible_proposal('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    (select id from public.persona_bible_proposals), 'owner', null, null, null, null)$$,
  'PT409', 'a decided proposal cannot be decided again');

select pg_temp.expect_state(
  $$update public.persona_bible_proposals set decided_by = 'auto', layer = 'core'$$,
  '23514', 'a core change is never applied automatically');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-cccc-cccc-cccccccccccc', true);

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_bible_proposals$$,
  '0', 'another user sees no proposal');

select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_bible_proposals$$,
  '1', 'the owner sees the proposal');

select pg_temp.expect_state(
  $$update public.persona_bible_proposals set reason = 'x'$$,
  '42501', 'the owner cannot write proposals directly');

select pg_temp.expect_state(
  $$select * from public.decide_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('fiction'), true)$$,
  '42501', 'a client cannot call the decision functions');

reset role;

delete from public.personas where id = 'dddddddd-dddd-dddd-dddd-dddddddddd61';

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_bible_proposals$$,
  '0', 'deleting the persona deletes its proposals');

rollback;
