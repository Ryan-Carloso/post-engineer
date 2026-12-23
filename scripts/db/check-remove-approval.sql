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

select pg_temp.expect_value(
  $$select count(*)::text from information_schema.columns
    where table_schema = 'public' and table_name = 'scheduled_posts' and column_name = 'rejected_reason'$$,
  '0', 'approval removal dropped scheduled_posts.rejected_reason');

select pg_temp.expect_value(
  $$select count(*)::text from information_schema.columns
    where table_schema = 'public' and table_name = 'video_scripts'
      and column_name in ('reviewed_at', 'review_note')$$,
  '0', 'approval removal left no old review columns on video_scripts');

select pg_temp.expect_value(
  $$select count(*)::text from information_schema.columns
    where table_schema = 'public' and table_name = 'video_scripts' and column_name = 'release_note'$$,
  '1', 'video_scripts keeps release_note');

select pg_temp.expect_value(
  $$select (position('awaiting_approval' in pg_get_constraintdef(oid)) = 0
           and position('failed' in pg_get_constraintdef(oid)) > 0)::text
    from pg_constraint where conname = 'scheduled_posts_status_check'$$,
  'true', 'scheduled_posts can no longer enter awaiting_approval');

select pg_temp.expect_value(
  $$select (position('ready' in pg_get_constraintdef(oid)) > 0
           and position('discarded' in pg_get_constraintdef(oid)) > 0
           and position('approved' in pg_get_constraintdef(oid)) = 0
           and position('rejected' in pg_get_constraintdef(oid)) = 0
           and position('draft' in pg_get_constraintdef(oid)) = 0)::text
    from pg_constraint where conname = 'video_scripts_status_check'$$,
  'true', 'video_scripts only allows post-approval-removal statuses');

select pg_temp.expect_value(
  $$select count(*)::text from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname in ('decide_pipeline_item', 'reject_pipeline_item', 'list_gate_items', 'pipeline_graph_has_gate', 'review_video_script')$$,
  '0', 'the approval functions are gone');

insert into public.personas (id, user_id, name)
values ('dddddddd-dddd-dddd-dddd-dddddddddd46', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Maya');

insert into public.video_scripts (id, user_id, persona_id, title, hook, body, scene, status)
values ('46000000-0000-0000-0000-0000000000d1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'dddddddd-dddd-dddd-dddd-dddddddddd46', 'ready script', 'hook', 'body', '{}', 'ready');

update public.personas set identity_card = '{"face":"round"}' where id = 'dddddddd-dddd-dddd-dddd-dddddddddd46';

select pg_temp.expect_value(
  $$select status || ':' || (persona_card is not null)::text
    from public.claim_next_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', array['dddddddd-dddd-dddd-dddd-dddddddddd46']::uuid[])$$,
  'in_production:true', 'a queued script is claimed with the persona card of that moment');

rollback;
