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
