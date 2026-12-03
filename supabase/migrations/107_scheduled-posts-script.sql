-- Link a scheduled post back to the video script that generated its video.
-- script_id points at the video_scripts row the agent claimed with
-- scripts next and passed as scriptId to publish_existing. NULL means the
-- post was not made from a script (or predates this column): the server
-- never guesses a script. When the post publishes, the publisher moves the
-- script to used; a cancelled or failed post leaves it in_production.
-- Idempotent.

alter table public.scheduled_posts
  add column if not exists script_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'scheduled_posts_script_id_fkey') then
    alter table public.scheduled_posts
      add constraint scheduled_posts_script_id_fkey
      foreign key (script_id) references public.video_scripts(id) on delete set null;
  end if;
end $$;

create index if not exists scheduled_posts_script_id_idx
  on public.scheduled_posts (script_id)
  where script_id is not null;
