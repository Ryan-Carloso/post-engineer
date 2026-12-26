create or replace view public.scheduled_posts_by_persona
with (security_invoker = true)
as
  select
    sp.id,
    sp.user_id,
    sp.schedule_id,
    s.persona_id,
    sp.slot_at,
    sp.status,
    sp.title,
    sp.error,
    sp.published_at,
    sp.publish_outcomes,
    sp.publish_not_before,
    sp.media_kind,
    sp.media_ref,
    sp.media_content_type,
    sp.media_expires_at
  from public.scheduled_posts sp
  join public.schedules s on s.id = sp.schedule_id and s.user_id = sp.user_id;

revoke all on table public.scheduled_posts_by_persona from public, anon, authenticated, service_role;
grant select on table public.scheduled_posts_by_persona to authenticated, service_role;
