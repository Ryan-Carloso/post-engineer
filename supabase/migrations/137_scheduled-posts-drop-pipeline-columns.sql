do $$
declare
  v_unmoved integer;
begin
  select count(*) into v_unmoved
  from public.scheduled_posts as post
  where (post.pipeline_status is not null or post.pipeline_error is not null
         or post.rejected_reason is not null)
    and not exists (
      select 1
      from public.persona_pipeline_items as item
      where item.legacy_post_id = post.id
    );
  if v_unmoved > 0 then
    raise exception 'pipeline posts not migrated into items: % row(s) keep pipeline_status/pipeline_error',
      v_unmoved;
  end if;
end;
$$;

alter table public.scheduled_posts
  drop constraint if exists scheduled_posts_pipeline_status_check;

drop index if exists public.scheduled_posts_pipeline_status_idx;

alter table public.scheduled_posts
  drop column if exists pipeline_status;

alter table public.scheduled_posts
  drop column if exists pipeline_error;
