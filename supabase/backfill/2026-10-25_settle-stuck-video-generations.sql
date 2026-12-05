begin;

update public.video_generations v
set status = 'completed',
    error_code = null,
    error_message = null,
    completed_at = now(),
    updated_at = now()
where v.status in ('pending', 'running')
  and (
    exists (
      select 1 from public.engine_task_state t
      where t.task_id = v.engine_task_id
        and t.user_id = v.user_id::text
        and t.state = 1
        and jsonb_array_length(coalesce(t.data->'videos', '[]'::jsonb)) > 0
    )
    or exists (
      select 1 from public.scheduled_posts sp
      where sp.task_id = v.engine_task_id
        and sp.user_id = v.user_id
        and sp.status = 'published'
    )
  );

update public.video_generations v
set status = 'completed',
    error_code = null,
    error_message = null,
    completed_at = now(),
    updated_at = now()
where v.status = 'failed'
  and v.error_code = 'engine_restart'
  and (
    exists (
      select 1 from public.engine_task_state t
      where t.task_id = v.engine_task_id
        and t.user_id = v.user_id::text
        and t.state = 1
        and jsonb_array_length(coalesce(t.data->'videos', '[]'::jsonb)) > 0
    )
    or exists (
      select 1 from public.scheduled_posts sp
      where sp.task_id = v.engine_task_id
        and sp.user_id = v.user_id
        and sp.status = 'published'
    )
  );

commit;
