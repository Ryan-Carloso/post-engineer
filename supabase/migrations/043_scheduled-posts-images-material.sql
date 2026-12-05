alter table public.scheduled_posts
  drop constraint if exists scheduled_posts_faceless_material_check;

alter table public.scheduled_posts
  add constraint scheduled_posts_faceless_material_check
  check (faceless_material in ('broll', 'svg', 'images'));
