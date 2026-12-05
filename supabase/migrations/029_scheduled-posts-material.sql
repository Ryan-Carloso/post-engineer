alter table public.scheduled_posts
  add column if not exists faceless_material text not null default 'broll';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'scheduled_posts_faceless_material_check'
      and conrelid = 'public.scheduled_posts'::regclass
  ) then
    alter table public.scheduled_posts
      add constraint scheduled_posts_faceless_material_check
      check (faceless_material in ('broll', 'svg'));
  end if;
end $$;
