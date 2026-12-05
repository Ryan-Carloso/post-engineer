drop function if exists public.create_share_link(uuid, text, uuid[], timestamptz, integer);
drop function if exists public.share_week_posts(uuid, uuid[], timestamptz, timestamptz, integer);
drop table if exists public.share_links;
