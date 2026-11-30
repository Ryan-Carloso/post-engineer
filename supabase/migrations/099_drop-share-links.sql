-- Public read-only metrics links are gone. Existing tokens stop resolving,
-- and the rows are deleted with the table. Idempotent.

drop function if exists public.create_share_link(uuid, text, uuid[], timestamptz, integer);
drop function if exists public.share_week_posts(uuid, uuid[], timestamptz, timestamptz, integer);
drop table if exists public.share_links;
