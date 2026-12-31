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

create function pg_temp.queue(p_user uuid, p_persona uuid, p_account text, p_variable text, p_metric text, p_name text)
returns text
language sql
as $$
  select string_agg(status, ',')
  from public.queue_experiment(
    p_user, p_persona, 'youtube', p_account, p_variable, p_metric, 'hypothesis ' || p_name,
    'A ' || p_name, 'do A', 'B ' || p_name, 'do B', null, 6, 3
  );
$$;

create function pg_temp.assign(p_user uuid, p_persona uuid, p_account text)
returns text
language sql
as $$
  select coalesce(string_agg(arm || arm_index, ','), 'none')
  from public.assign_experiment_variant(p_user, p_persona, 'youtube', p_account, 48);
$$;

create function pg_temp.status_of(p_name text)
returns text
language sql
as $$
  select status from public.experiments where hypothesis = 'hypothesis ' || p_name;
$$;

create function pg_temp.id_of(p_name text)
returns uuid
language sql
as $$
  select id from public.experiments where hypothesis = 'hypothesis ' || p_name;
$$;

create function pg_temp.publish(p_name text, p_arm text, p_index integer, p_post uuid, p_ago interval)
returns void
language sql
as $$
  insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, published_at, title, media_kind, media_ref, experiment_assignment_id)
  select p_post, '55555555-5555-5555-5555-555555555551', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    now() - p_ago, 'published', now() - p_ago, 'title', 'upload', p_post::text, a.id
  from public.experiment_assignments a
  where a.experiment_id = pg_temp.id_of(p_name) and a.arm = p_arm and a.arm_index = p_index;
$$;

create function pg_temp.measure(p_post uuid, p_account text, p_views bigint)
returns void
language sql
as $$
  insert into public.post_metrics (post_id, user_id, provider, account_id, external_id, metrics_window, views, average_view_percentage)
  values (p_post, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'youtube', p_account, 'yt-' || p_post::text, '7d', p_views, 40);
$$;

insert into public.user_profiles (id, access_until) values
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2027-06-01T00:00:00Z'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', '2027-06-01T00:00:00Z');

insert into public.personas (id, user_id, name) values
  ('dddddddd-dddd-dddd-dddd-dddddddddd01', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Ana'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd02', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'Caio');

insert into public.persona_default_accounts (persona_id, provider, provider_account_id) values
  ('dddddddd-dddd-dddd-dddd-dddddddddd01', 'youtube', 'UC-ana'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd01', 'youtube', 'UC-ana-2'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd02', 'youtube', 'UC-caio');

insert into public.schedules (id, user_id, persona_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values ('55555555-5555-5555-5555-555555555551', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01',
  array['youtube'], array['UC-ana'], '{}', '{}', '{}', '{}');

select pg_temp.expect_value(
  $$select pg_temp.queue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana', 'hook', 'retention', 'one')$$,
  'running', 'the first test of a persona and account starts at once');

select pg_temp.expect_value(
  $$select pg_temp.queue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana', 'title', 'views_lift', 'two')$$,
  'queued', 'a second test waits in the queue');

select pg_temp.expect_value(
  $$select pg_temp.queue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana-2', 'title', 'views_lift', 'other-account')$$,
  'running', 'another account of the same persona runs its own test');

select pg_temp.expect_value(
  $$select pg_temp.queue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', ' UC-ana-2 ', 'hook', 'retention', 'padded')$$,
  'queued', 'a padded account id is trimmed before the binding check and queues behind the running test');

select pg_temp.expect_value(
  $$select account_id from public.experiments where hypothesis = 'hypothesis padded'$$,
  'UC-ana-2', 'the test keeps the trimmed account id');

select pg_temp.expect_state(
  $$select pg_temp.queue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd02', 'UC-caio', 'hook', 'retention', 'foreign')$$,
  'PT404', 'a persona of another user is not found');

select pg_temp.expect_state(
  $$select pg_temp.queue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-caio', 'hook', 'retention', 'unbound')$$,
  'PT422', 'an account the persona does not publish to is refused');

select pg_temp.expect_state(
  $$select pg_temp.queue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana', 'hook', 'views_lift', 'wrong-metric')$$,
  '23514', 'the metric must match the variable');

select pg_temp.expect_state(
  $$select * from public.queue_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'youtube', 'UC-ana',
    'title', 'views_lift', 'h', 'A', 'a', 'B', 'b', 'xMark', 6, 3)$$,
  '23514', 'a thumbnail tag needs a thumbnail test');

select pg_temp.expect_state(
  $$select * from public.queue_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'youtube', 'UC-ana',
    'thumbnail', 'views_lift', 'h', 'Same', 'a', 'same', 'b', null, 6, 3)$$,
  '23514', 'the two variants need different names');

select pg_temp.expect_state(
  $$select * from public.queue_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'youtube', 'UC-ana',
    'thumbnail', 'views_lift', 'h', 'A', 'a', 'B', 'b', null, 5, 3)$$,
  '23514', 'fewer than 6 posts per variant is refused, since 5 pairs can never be clear');

select pg_temp.queue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana', 'thumbnail', 'views_lift', 'three');
select pg_temp.queue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana', 'title', 'views_lift', 'four');

select pg_temp.expect_state(
  $$select pg_temp.queue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana', 'title', 'views_lift', 'five')$$,
  'PT409', 'a full queue refuses another test');

select pg_temp.expect_state(
  $$update public.experiments set status = 'running', started_at = now() where hypothesis = 'hypothesis two'$$,
  '23505', 'two tests never run at once on one persona and account');

select pg_temp.expect_value(
  $$select string_agg(pg_temp.assign('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana'), ',' order by n)
    from generate_series(1, 6) as n$$,
  'a1,b1,b2,a2,a3,b3', 'variants alternate in balanced pairs');

select pg_temp.expect_state(
  $$select pg_temp.assign('cccccccc-cccc-cccc-cccc-cccccccccccc', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana')$$,
  'PT404', 'another user gets no variant of this test');

select pg_temp.expect_state(
  $$select pg_temp.assign('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-caio')$$,
  'PT422', 'an account the persona does not publish to gets no variant');

select pg_temp.expect_state(
  $$select * from public.assign_experiment_variant('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'youtube', 'UC-ana', 0)$$,
  'PT400', 'an assignment is held for at least an hour');

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, published_at, title, media_kind, media_ref, experiment_assignment_id)
select '40000000-0000-0000-0000-000000000001', '55555555-5555-5555-5555-555555555551', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  '2026-12-01T00:00:00Z', 'published', now(), 'title', 'upload', 'a', a.id
from public.experiment_assignments a
where a.experiment_id = pg_temp.id_of('one') and a.arm = 'a' and a.arm_index = 1;

select pg_temp.expect_state(
  $$insert into public.scheduled_posts (schedule_id, user_id, slot_at, status, title, media_kind, media_ref, experiment_assignment_id)
    select '55555555-5555-5555-5555-555555555551', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-02T00:00:00Z', 'published', 'title', 'upload', 'b', a.id
    from public.experiment_assignments a where a.experiment_id = pg_temp.id_of('one') and a.arm = 'a' and a.arm_index = 1$$,
  '23505', 'one assignment carries one post');

update public.experiment_assignments
   set reserved_at = now() - interval '3 days', expires_at = now() - interval '1 day'
 where experiment_id = pg_temp.id_of('one') and arm = 'b' and arm_index = 1;

select pg_temp.expect_value(
  $$select pg_temp.assign('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana')$$,
  'b4', 'a lapsed assignment is never handed out again: its arm gets a new one');

update public.scheduled_posts set status = 'failed' where id = '40000000-0000-0000-0000-000000000001';

select pg_temp.expect_value(
  $$select pg_temp.assign('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana')$$,
  'a4', 'a failed post frees its arm for a new assignment');

select pg_temp.expect_value(
  $$select string_agg(pg_temp.assign('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana'), ',' order by n)
    from generate_series(1, 7) as n$$,
  'b5,a5,a6,b6,b7,a7,none', 'no variant is handed out once both arms reach the target');

select pg_temp.expect_state(
  $$insert into public.scheduled_posts (schedule_id, user_id, slot_at, status, title, media_kind, media_ref, experiment_assignment_id)
    select '55555555-5555-5555-5555-555555555551', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-03T00:00:00Z', 'pending', 'title', 'upload', 'c', a.id
    from public.experiment_assignments a where a.experiment_id = pg_temp.id_of('one') and a.arm = 'b' and a.arm_index = 1$$,
  'ok', 'a post still claims a lapsed assignment that carries no post');

select pg_temp.expect_value(
  $$select pg_temp.assign('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana')$$,
  'none', 'a late claim only overshoots its arm, which evaluation cuts back to the target');

select pg_temp.expect_value(
  $$select string_agg(pg_temp.assign('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana-2'), ',' order by n)
    from generate_series(1, 13) as n$$,
  'a1,b1,b2,a2,a3,b3,b4,a4,a5,b5,b6,a6,none', 'the views test of the second account fills both arms');

select pg_temp.publish('other-account', 'a', 1, '40000000-0000-0000-0000-000000000011', interval '11 days');

select pg_temp.expect_value(
  $$select pg_temp.assign('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana-2')$$,
  'a7', 'a post still unmeasured 10 days after publishing frees its arm');

select pg_temp.publish('other-account', 'b', 1, '40000000-0000-0000-0000-000000000012', interval '11 days');
select pg_temp.measure('40000000-0000-0000-0000-000000000012', 'UC-ana-2', 100);

select pg_temp.expect_value(
  $$select pg_temp.assign('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana-2')$$,
  'none', 'a post measured at 7d on the account of the test keeps its arm filled');

select pg_temp.publish('other-account', 'a', 2, '40000000-0000-0000-0000-000000000013', interval '11 days');
select pg_temp.measure('40000000-0000-0000-0000-000000000013', 'UC-ana', 100);

select pg_temp.expect_value(
  $$select pg_temp.assign('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana-2')$$,
  'a8', 'metrics of another account do not count for the test');

select pg_temp.publish('other-account', 'b', 2, '40000000-0000-0000-0000-000000000014', interval '2 days');

select pg_temp.expect_value(
  $$select pg_temp.assign('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana-2')$$,
  'none', 'a recent post keeps its arm filled while it waits for its 7d metrics');

select pg_temp.publish('other-account', 'b', 3, '40000000-0000-0000-0000-000000000015', interval '11 days');
select pg_temp.measure('40000000-0000-0000-0000-000000000015', 'UC-ana-2', null);

select pg_temp.expect_value(
  $$select pg_temp.assign('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddd01', 'UC-ana-2')$$,
  'b7', 'a 7d row without the metric of the test does not fill the arm');

select pg_temp.expect_state(
  $$select * from public.stop_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('one'), 'robot')$$,
  'PT400', 'stopping names who stops');

select pg_temp.expect_state(
  $$select * from public.stop_experiment('cccccccc-cccc-cccc-cccc-cccccccccccc', pg_temp.id_of('one'), 'owner')$$,
  'PT404', 'another user cannot stop the test');

select pg_temp.expect_value(
  $$select status || '/' || stopped_by from public.stop_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('one'), 'agent')$$,
  'stopped/agent', 'the agent stops the running test');

select pg_temp.expect_value(
  $$select pg_temp.status_of('two')$$,
  'running', 'stopping the running test starts the next queued one');

select pg_temp.expect_state(
  $$select * from public.stop_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('one'), 'owner')$$,
  'PT409', 'an ended test cannot be stopped again');

select pg_temp.expect_value(
  $$select status from public.stop_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('three'), 'owner')$$,
  'stopped', 'the owner removes a queued test from the queue');

select pg_temp.expect_value(
  $$select public.finish_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('two'), '{"label":"clear"}'::jsonb)::text$$,
  'true', 'the running test finishes with its result');

select pg_temp.expect_value(
  $$select pg_temp.status_of('two') || ',' || pg_temp.status_of('four')$$,
  'finished,running', 'finishing starts the next queued test, skipping stopped ones');

select pg_temp.expect_value(
  $$select public.finish_experiment('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', pg_temp.id_of('two'), '{"label":"clear"}'::jsonb)::text$$,
  'false', 'a test that is not running does not finish again');

select pg_temp.expect_state(
  $$update public.experiments set result = null where hypothesis = 'hypothesis two'$$,
  '23514', 'a finished test keeps its result');

select pg_temp.expect_value(
  $$select (has_table_privilege('authenticated', 'public.experiments', 'select')
        and not has_table_privilege('authenticated', 'public.experiments', 'insert')
        and not has_table_privilege('authenticated', 'public.experiments', 'update')
        and not has_table_privilege('anon', 'public.experiments', 'select')
        and has_table_privilege('authenticated', 'public.experiment_assignments', 'select')
        and not has_table_privilege('authenticated', 'public.experiment_assignments', 'insert')
        and not has_table_privilege('anon', 'public.experiment_assignments', 'select')
        and not has_function_privilege('authenticated', 'public.queue_experiment(uuid, uuid, text, text, text, text, text, text, text, text, text, text, integer, integer)', 'execute')
        and not has_function_privilege('authenticated', 'public.assign_experiment_variant(uuid, uuid, text, text, integer)', 'execute')
        and not has_function_privilege('authenticated', 'public.stop_experiment(uuid, uuid, text)', 'execute')
        and not has_function_privilege('authenticated', 'public.finish_experiment(uuid, uuid, jsonb)', 'execute')
        and not has_function_privilege('anon', 'public.experiment_start_next(uuid, text, text)', 'execute')
        and has_function_privilege('service_role', 'public.assign_experiment_variant(uuid, uuid, text, text, integer)', 'execute'))::text$$,
  'true', 'owners only read tests and every write is for the service role only');

insert into auth.sessions (id, user_id) values
  ('bbbbbbbb-0000-0000-0000-0000000000b1', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  ('cccccccc-0000-0000-0000-0000000000c1', 'cccccccc-cccc-cccc-cccc-cccccccccccc');

set local role authenticated;
set local request.jwt.claim.sub = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
set local request.jwt.claim.session_id = 'bbbbbbbb-0000-0000-0000-0000000000b1';

select pg_temp.expect_value(
  $$select ((select count(*) from public.experiments) > 0 and (select count(*) from public.experiment_assignments) > 0)::text$$,
  'true', 'an owner reads their own tests and assignments');

set local request.jwt.claim.sub = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
set local request.jwt.claim.session_id = 'cccccccc-0000-0000-0000-0000000000c1';

select pg_temp.expect_value(
  $$select (select count(*) from public.experiments)::text || '/' || (select count(*) from public.experiment_assignments)::text$$,
  '0/0', 'an owner never sees the tests of another user');

reset role;

delete from public.personas where id = 'dddddddd-dddd-dddd-dddd-dddddddddd01';

select pg_temp.expect_value(
  $$select (select count(*) from public.experiments)::text || '/' || (select count(*) from public.experiment_assignments)::text
    || '/' || (select count(*) from public.scheduled_posts where experiment_assignment_id is not null)::text$$,
  '0/0/0', 'deleting the persona deletes its tests and unlinks their posts');

rollback;
