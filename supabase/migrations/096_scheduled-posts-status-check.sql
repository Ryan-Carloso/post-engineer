do $$
begin
  if exists (select 1 from pg_constraint where conname = 'scheduled_posts_status_check') then
    alter table public.scheduled_posts drop constraint scheduled_posts_status_check;
  end if;
  alter table public.scheduled_posts
    add constraint scheduled_posts_status_check
    check (
      status in (
        'pending', 'generating', 'ready', 'awaiting_approval',
        'publishing', 'published', 'failed', 'expired', 'cancelled'
      )
    );
end $$;
