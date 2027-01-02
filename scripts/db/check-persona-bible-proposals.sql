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

insert into public.personas (id, user_id, name, bible, bible_updated_at) values
  ('dddddddd-dddd-dddd-dddd-dddddddddd61', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Ana', '{"version": 1, "tone": "calm"}', '2026-12-01T00:00:00Z'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd62', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Bia', null, null),
  ('dddddddd-dddd-dddd-dddd-dddddddddd63', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'Foreign', null, null);

insert into public.persona_default_accounts (persona_id, provider, provider_account_id) values
  ('dddddddd-dddd-dddd-dddd-dddddddddd61', 'youtube', 'UC-ana'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd62', 'youtube', 'UC-bia');

select pg_temp.expect_value(
  $$select pg_temp.queue('dddddddd-dddd-dddd-dddd-dddddddddd61', 'UC-ana', 'ana')$$,
  'running', 'a queued test starts at once when the slot is free');

select pg_temp.expect_value(
  $$select pg_temp.queue('dddddddd-dddd-dddd-dddd-dddddddddd62', 'UC-bia', 'bia-one')$$,
  'running', 'a test of another persona starts at once too');

select pg_temp.expect_value(
  $$select pg_temp.queue('dddddddd-dddd-dddd-dddd-dddddddddd62', 'UC-bia', 'bia-two')$$,
  'queued', 'a second test queues behind the running one');

select pg_temp.expect_value(
  $$select status || ':' || stopped_by from public.stop_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('bia-two'), 'agent')$$,
  'stopped:agent', 'an agent may withdraw a queued test');

select pg_temp.expect_value(
  $$select status || ':' || stopped_by from public.stop_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('bia-one'), 'owner')$$,
  'stopped:owner', 'the owner stops a running test');

select pg_temp.finish('ana', 'clear');

select pg_temp.expect_value(
  $$select pg_temp.queue('dddddddd-dddd-dddd-dddd-dddddddddd61', 'UC-ana', 'ana-two')$$,
  'running', 'the next test starts once the first finished');

select pg_temp.finish('ana-two', 'indicative');

select pg_temp.expect_state(
  $$select * from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd61',
    pg_temp.id_of('ana-two'), '{"tone": "warm"}', 'style', 'test ana-two')$$,
  'PT422', 'a finished test without a clear result cannot back a proposal');

select pg_temp.expect_state(
  $$select * from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd62',
    pg_temp.id_of('ana'), '{"tone": "warm"}', 'style', 'test ana')$$,
  'PT422', 'a test of another persona cannot back a proposal');

select pg_temp.expect_state(
  $$select * from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd62',
    pg_temp.id_of('bia-one'), '{"tone": "warm"}', 'style', 'test bia')$$,
  'PT422', 'a stopped test cannot back a proposal');

select pg_temp.expect_state(
  $$select * from public.propose_persona_bible_change('cccccccc-cccc-cccc-cccc-cccccccccccc', 'dddddddd-dddd-dddd-dddd-dddddddddd61',
    pg_temp.id_of('ana'), '{"tone": "warm"}', 'style', 'test ana')$$,
  'PT404', 'another user cannot propose for the persona');

select pg_temp.expect_state(
  $$select * from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd61',
    pg_temp.id_of('ana'), '{"version": 1}', 'style', 'test ana')$$,
  '23514', 'a proposal cannot change the bible version');

select pg_temp.expect_state(
  $$select * from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd61',
    pg_temp.id_of('ana'), '{"tone": "warm"}', 'voice', 'test ana')$$,
  '23514', 'the layer is core or style');

select pg_temp.expect_state(
  $$select * from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd61',
    pg_temp.id_of('ana'), '{"summary": "warm"}', 'style', 'test ana')$$,
  '23514', 'a core change labelled style is refused');

select pg_temp.expect_value(
  $$select status from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd61',
    pg_temp.id_of('ana'), '{"tone": "warm"}', 'style', 'test ana')$$,
  'pending', 'a clear finished test of the persona backs a proposal');

select pg_temp.expect_state(
  $$select * from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd61',
    pg_temp.id_of('ana'), '{"tone": "loud"}', 'style', 'test ana')$$,
  'PT409', 'one test backs one proposal');

select pg_temp.expect_state(
  $$select * from public.decide_persona_bible_proposal('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    (select id from public.persona_bible_proposals), 'auto', '{"version": 1, "tone": "warm"}', '2026-11-01T00:00:00Z', 'test ana', null)$$,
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
    (select id from public.persona_bible_proposals), 'auto', '{"version": 1, "tone": "warm"}', '2026-12-01T00:00:00Z', 'test ana',
    array['eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01']::uuid[])$$,
  'applied:auto:1', 'an applied proposal saves a bible version');

select pg_temp.expect_value(
  $$select bible ->> 'tone' from public.personas where id = 'dddddddd-dddd-dddd-dddd-dddddddddd61'$$,
  'warm', 'the persona carries the applied bible');

select pg_temp.expect_value(
  $$select author || ':' || reason || ':' || cardinality(evidence_post_ids) from public.persona_bible_versions
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd61'$$,
  'agent:test ana:1', 'the version cites the test and its posts as the agent');

select pg_temp.expect_state(
  $$select * from public.decide_persona_bible_proposal('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    (select id from public.persona_bible_proposals), 'owner', null, null, null, null)$$,
  'PT409', 'a decided proposal cannot be decided again');

select pg_temp.expect_value(
  $$select origin || ':' || (proposal_id = (select id from public.persona_bible_proposals))::text from public.persona_bible_versions
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd61'$$,
  'proposal_auto:true', 'an automatically applied proposal records its origin and proposal');

select pg_temp.expect_value(
  $$select pg_temp.queue('dddddddd-dddd-dddd-dddd-dddddddddd61', 'UC-ana', 'ana-three')$$,
  'running', 'a third test starts');

select pg_temp.finish('ana-three', 'clear');

select pg_temp.expect_value(
  $$select status from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd61',
    pg_temp.id_of('ana-three'), '{"tone": "calm"}', 'style', 'test ana-three')$$,
  'pending', 'the third clear test backs a proposal');

select pg_temp.expect_value(
  $$select status || ':' || decided_by || ':' || applied_version from public.decide_persona_bible_proposal('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    (select id from public.persona_bible_proposals where experiment_id = pg_temp.id_of('ana-three')), 'owner',
    '{"version": 1, "tone": "calm"}',
    (select bible_updated_at from public.personas where id = 'dddddddd-dddd-dddd-dddd-dddddddddd61'), 'test ana-three', null)$$,
  'applied:owner:2', 'the owner approval applies the proposal as version 2');

select pg_temp.expect_value(
  $$select origin || ':' || (proposal_id = (select id from public.persona_bible_proposals where experiment_id = pg_temp.id_of('ana-three')))::text from public.persona_bible_versions
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd61' and version = 2$$,
  'proposal_owner:true', 'an owner-approved proposal records its origin whatever the reason says');

select pg_temp.expect_value(
  $$select pg_temp.queue('dddddddd-dddd-dddd-dddd-dddddddddd61', 'UC-ana', 'ana-four')$$,
  'running', 'a fourth test starts');

select pg_temp.finish('ana-four', 'clear');

select pg_temp.expect_value(
  $$select status from public.propose_persona_bible_change('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd61',
    pg_temp.id_of('ana-four'), '{"tone": "calm"}', 'style', 'test ana-four')$$,
  'pending', 'the fourth clear test backs a proposal');

select pg_temp.expect_value(
  $$select status || ':' || decided_by || ':' || applied_version from public.decide_persona_bible_proposal('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    (select id from public.persona_bible_proposals where experiment_id = pg_temp.id_of('ana-four')), 'owner',
    '{"version": 1, "tone": "calm"}',
    (select bible_updated_at from public.personas where id = 'dddddddd-dddd-dddd-dddd-dddddddddd61'), null, null)$$,
  'applied:owner:3', 'applying a proposal whose bible matches the newest version still saves its own version');

select pg_temp.expect_value(
  $$select origin || ':' || (proposal_id = (select id from public.persona_bible_proposals where experiment_id = pg_temp.id_of('ana-four')))::text from public.persona_bible_versions
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd61' and version = 3$$,
  'proposal_owner:true', 'the unchanged-bible proposal version records its origin and proposal');

select pg_temp.expect_state(
  $$update public.persona_bible_proposals set decided_by = 'auto', layer = 'core'$$,
  '23514', 'a core change is never applied automatically');

select pg_temp.expect_state(
  $$update public.persona_bible_proposals set applied_version = null$$,
  '23514', 'an applied proposal carries its applied version');

insert into auth.sessions (id, user_id) values
  ('bbbbbbbb-0000-0000-0000-0000000000b1', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  ('cccccccc-0000-0000-0000-0000000000c1', 'cccccccc-cccc-cccc-cccc-cccccccccccc');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-cccc-cccc-cccccccccccc', true);
select set_config('request.jwt.claim.session_id', 'cccccccc-0000-0000-0000-0000000000c1', true);

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_bible_proposals$$,
  '0', 'another user sees no proposal');

select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select set_config('request.jwt.claim.session_id', 'bbbbbbbb-0000-0000-0000-0000000000b1', true);

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_bible_proposals$$,
  '3', 'the owner sees the proposals');

select pg_temp.expect_state(
  $$update public.persona_bible_proposals set reason = 'x'$$,
  '42501', 'the owner cannot write proposals directly');

select pg_temp.expect_state(
  $$select * from public.decide_persona_bible_proposal('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', gen_random_uuid(), 'owner', null, null, null, null)$$,
  '42501', 'a client cannot call the decision functions');

reset role;

select pg_temp.expect_value(
  $$select string_agg(p.proname, ',' order by p.proname) from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('propose_persona_bible_change', 'decide_persona_bible_proposal', 'queue_experiment')
      and 'statement_timeout=30s' = any(p.proconfig)$$,
  'decide_persona_bible_proposal,propose_persona_bible_change,queue_experiment',
  'the proposal and queue functions keep a 30s statement timeout');

delete from public.personas where id = 'dddddddd-dddd-dddd-dddd-dddddddddd61';

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_bible_proposals$$,
  '0', 'deleting the persona deletes its proposals');

rollback;
