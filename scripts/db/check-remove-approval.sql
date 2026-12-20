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

alter table public.scheduled_posts drop constraint scheduled_posts_status_check;
alter table public.scheduled_posts drop constraint scheduled_posts_ready_description_check;
alter table public.video_scripts drop constraint video_scripts_status_check;
alter table public.video_scripts rename column release_note to review_note;
alter table public.video_scripts rename constraint video_scripts_release_note_check to video_scripts_review_note_check;

insert into public.personas (id, user_id, name, is_real_person)
values ('dddddddd-dddd-dddd-dddd-dddddddddd46', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Maya', false);

insert into public.schedules (id, user_id, persona_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values ('46000000-0000-0000-0000-0000000000cc', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', null, array['youtube'], array['yt-1'], '{}', '{}', '{}', '{}');

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, publish_not_before, title, description, media_kind, media_ref)
values
  ('46000000-0000-0000-0000-000000000001', '46000000-0000-0000-0000-0000000000cc', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '1 day', 'awaiting_approval', now(), 'held', 'description', 'upload', 'held'),
  ('46000000-0000-0000-0000-000000000002', '46000000-0000-0000-0000-0000000000cc', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() + interval '1 day', 'ready', null, 'queued', 'description', 'upload', 'queued');

insert into public.persona_pipelines (id, user_id, persona_id, version, slug, name, is_default, nodes, edges)
values (
  '46000000-0000-0000-0000-0000000000aa',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'dddddddd-dddd-dddd-dddd-dddddddddd46',
  1, 'default', 'Pipeline', true,
  '[{"id":"ideas","type":"ideas"},{"id":"approve-idea","type":"human_approval"},{"id":"generate","type":"generation"},{"id":"approve-cut","type":"human_approval"},{"id":"schedule","type":"schedule"}]',
  '[{"id":"a","source":"ideas","target":"approve-idea","kind":"forward"},{"id":"b","source":"approve-idea","target":"generate","kind":"forward"},{"id":"c","source":"generate","target":"approve-cut","kind":"forward"},{"id":"d","source":"approve-cut","target":"schedule","kind":"forward"},{"id":"r","source":"approve-cut","target":"generate","kind":"reject"}]'
), (
  '46000000-0000-0000-0000-0000000000bb',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'dddddddd-dddd-dddd-dddd-dddddddddd46',
  1, 'chained', 'Chained', false,
  '[{"id":"ideas","type":"ideas","config":{"tool":"","maxLoops":3}},{"id":"one","type":"human_approval"},{"id":"two","type":"human_approval"},{"id":"schedule","type":"schedule"}]',
  '[{"id":"a","source":"ideas","target":"one","kind":"forward"},{"id":"b","source":"one","target":"two","kind":"forward"},{"id":"c","source":"two","target":"schedule","kind":"forward"}]'
);

insert into public.persona_pipeline_items (id, user_id, persona_id, pipeline_id, pipeline_version, node_id, status, claim_token, claim_expires_at)
values
  ('46000000-0000-0000-0000-000000000011', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'dddddddd-dddd-dddd-dddd-dddddddddd46', '46000000-0000-0000-0000-0000000000aa', 1, 'approve-idea', 'ready', null, null),
  ('46000000-0000-0000-0000-000000000012', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'dddddddd-dddd-dddd-dddd-dddddddddd46', '46000000-0000-0000-0000-0000000000aa', 1, 'approve-cut', 'claimed', gen_random_uuid(), now() + interval '1 hour'),
  ('46000000-0000-0000-0000-000000000013', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'dddddddd-dddd-dddd-dddd-dddddddddd46', '46000000-0000-0000-0000-0000000000aa', 1, 'approve-cut', 'failed', null, null),
  ('46000000-0000-0000-0000-000000000014', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'dddddddd-dddd-dddd-dddd-dddddddddd46', '46000000-0000-0000-0000-0000000000bb', 1, 'one', 'ready', null, null);

insert into public.video_scripts (id, user_id, persona_id, title, hook, body, scene, status, sources, sources_verified_at)
select ('46000000-0000-0000-0000-0000000000' || script.suffix)::uuid, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'dddddddd-dddd-dddd-dddd-dddddddddd46', script.status, 'hook', 'body', '{}', script.status,
  script.sources::jsonb, case when script.sources <> '[]' then now() end
from (values
  ('d1', 'draft', '[{"url":"https://example.com"}]'),
  ('d2', 'approved', '[{"url":"https://example.com"}]'),
  ('d3', 'rejected', '[{"url":"https://example.com"}]'),
  ('d4', 'in_production', '[{"url":"https://example.com"}]'),
  ('d5', 'used', '[{"url":"https://example.com"}]')
) as script(suffix, status, sources);

insert into public.video_scripts (id, user_id, persona_id, title, hook, body, scene, status)
values ('46000000-0000-0000-0000-0000000000d6', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'dddddddd-dddd-dddd-dddd-dddddddddd46', 'unverified', 'hook', 'body', '{}', 'draft');

\ir ../../supabase/migrations/146_remove-approval.sql

select pg_temp.expect_value(
  $$select status || ':' || (publish_not_before is null)::text || ':' || (media_expires_at > now() + interval '6 days')::text || ':' || (error is not null)::text || ':' || (dispatch_at is null)::text
    from public.scheduled_posts where id = '46000000-0000-0000-0000-000000000001'$$,
  'failed:true:true:true:true', 'a held post is never published and keeps its media for a retry');

select pg_temp.expect_value(
  $$select status from public.scheduled_posts where id = '46000000-0000-0000-0000-000000000002'$$,
  'ready', 'a queued post stays queued');

select pg_temp.expect_value(
  $$select string_agg(node->>'id', ',' order by position)
    from public.persona_pipelines, jsonb_array_elements(nodes) with ordinality as element(node, position)
    where id = '46000000-0000-0000-0000-0000000000aa'$$,
  'ideas,generate,schedule', 'every gate node leaves the graph');

select pg_temp.expect_value(
  $$select string_agg((edge->>'source') || '>' || (edge->>'target') || ':' || (edge->>'kind'), ',' order by edge->>'source' desc)
    from public.persona_pipelines, jsonb_array_elements(edges) as edge
    where id = '46000000-0000-0000-0000-0000000000aa'$$,
  'ideas>generate:forward,generate>schedule:forward', 'the neighbours of each gate are joined and reject edges are gone');

select pg_temp.expect_value(
  $$select string_agg((edge->>'source') || '>' || (edge->>'target'), ',')
    from public.persona_pipelines, jsonb_array_elements(edges) as edge
    where id = '46000000-0000-0000-0000-0000000000bb'$$,
  'ideas>schedule', 'two gates in a row collapse into one edge');

select pg_temp.expect_value(
  $$select (nodes->0->'config')::text from public.persona_pipelines where id = '46000000-0000-0000-0000-0000000000bb'$$,
  '{"tool": ""}', 'reject settings leave every saved step');

select pg_temp.expect_value(
  $$select string_agg(node_id || ':' || status || ':' || (claim_token is null)::text, ',' order by id)
    from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd46'$$,
  'generate:ready:true,schedule:ready:true,approve-cut:failed:true,schedule:ready:true', 'items waiting at a gate move to the next step');

select pg_temp.expect_value(
  $$select count(*)::text from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname in ('decide_pipeline_item', 'reject_pipeline_item', 'list_gate_items', 'pipeline_graph_has_gate', 'review_video_script')$$,
  '0', 'the approval functions are gone');

select pg_temp.expect_value(
  $$select string_agg(status, ',' order by id) from public.video_scripts where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd46'$$,
  'ready,ready,discarded,in_production,used,discarded', 'verified drafts are queued, rejected and unverified ones are not');

update public.personas set identity_card = '{"face":"round"}' where id = 'dddddddd-dddd-dddd-dddd-dddddddddd46';

select pg_temp.expect_value(
  $$select status || ':' || (persona_card is not null)::text
    from public.claim_next_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', array['dddddddd-dddd-dddd-dddd-dddddddddd46']::uuid[])$$,
  'in_production:true', 'a queued script is claimed with the persona card of that moment');

rollback;
