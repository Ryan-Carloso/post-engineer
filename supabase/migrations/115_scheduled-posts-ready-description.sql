do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'scheduled_posts_ready_description_check'
  ) and not exists (
    select 1
    from public.scheduled_posts
    where status in ('ready', 'awaiting_approval', 'publishing')
      and char_length(btrim(coalesce(description, ''))) = 0
  ) then
    alter table public.scheduled_posts
      add constraint scheduled_posts_ready_description_check
      check (
        status not in ('ready', 'awaiting_approval', 'publishing')
        or char_length(btrim(coalesce(description, ''))) > 0
      );
  end if;
end $$;
