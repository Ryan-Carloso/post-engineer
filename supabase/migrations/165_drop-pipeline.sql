begin;

drop function if exists public.pipeline_item_counts(uuid, uuid, text);
drop function if exists public.enqueue_pipeline_item(uuid, uuid, text, jsonb);
drop function if exists public.claim_next_pipeline_item(uuid, uuid, text, text, timestamptz);
drop function if exists public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz, uuid);
drop function if exists public.save_persona_pipeline(uuid, uuid, text, text, boolean, jsonb, jsonb);

drop table if exists public.persona_pipeline_items;
drop table if exists public.persona_pipelines;

commit;
