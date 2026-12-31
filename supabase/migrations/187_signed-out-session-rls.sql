create or replace function public.has_active_auth_session()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_session_id uuid;
  v_raw text;
  v_claims text;
begin
  v_claims := pg_catalog.current_setting('request.jwt.claims', true);
  if v_claims is not null and v_claims <> '' then
    begin
      v_raw := v_claims::jsonb ->> 'session_id';
    exception
      when invalid_text_representation then
        v_raw := null;
    end;
  end if;
  if v_raw is null or v_raw = '' then
    v_raw := pg_catalog.current_setting('request.jwt.claim.session_id', true);
  end if;
  if v_raw is null or v_raw = '' then
    return false;
  end if;
  begin
    v_session_id := v_raw::uuid;
  exception
    when invalid_text_representation then
      return false;
  end;
  return exists (
    select 1
    from auth.sessions s
    where s.id = v_session_id
      and s.user_id = auth.uid()
  );
end;
$$;

revoke execute on function public.has_active_auth_session() from public;
revoke execute on function public.has_active_auth_session() from anon;
grant execute on function public.has_active_auth_session() to authenticated;
grant execute on function public.has_active_auth_session() to service_role;

drop policy if exists attention_mutes_require_active_session on public.attention_mutes;
create policy attention_mutes_require_active_session on public.attention_mutes
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists experiment_assignments_require_active_session on public.experiment_assignments;
create policy experiment_assignments_require_active_session on public.experiment_assignments
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists experiments_require_active_session on public.experiments;
create policy experiments_require_active_session on public.experiments
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists persona_bible_proposals_require_active_session on public.persona_bible_proposals;
create policy persona_bible_proposals_require_active_session on public.persona_bible_proposals
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists persona_bible_versions_require_active_session on public.persona_bible_versions;
create policy persona_bible_versions_require_active_session on public.persona_bible_versions
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists persona_default_accounts_require_active_session on public.persona_default_accounts;
create policy persona_default_accounts_require_active_session on public.persona_default_accounts
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists personas_require_active_session on public.personas;
create policy personas_require_active_session on public.personas
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists post_captions_require_active_session on public.post_captions;
create policy post_captions_require_active_session on public.post_captions
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists post_comment_notices_require_active_session on public.post_comment_notices;
create policy post_comment_notices_require_active_session on public.post_comment_notices
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists post_metrics_require_active_session on public.post_metrics;
create policy post_metrics_require_active_session on public.post_metrics
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists post_metrics_daily_require_active_session on public.post_metrics_daily;
create policy post_metrics_daily_require_active_session on public.post_metrics_daily
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists post_metrics_latest_require_active_session on public.post_metrics_latest;
create policy post_metrics_latest_require_active_session on public.post_metrics_latest
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists post_metrics_snapshots_require_active_session on public.post_metrics_snapshots;
create policy post_metrics_snapshots_require_active_session on public.post_metrics_snapshots
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists post_thumbnail_tags_require_active_session on public.post_thumbnail_tags;
create policy post_thumbnail_tags_require_active_session on public.post_thumbnail_tags
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists scheduled_posts_require_active_session on public.scheduled_posts;
create policy scheduled_posts_require_active_session on public.scheduled_posts
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists schedules_require_active_session on public.schedules;
create policy schedules_require_active_session on public.schedules
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists slot_attention_dismissals_require_active_session on public.slot_attention_dismissals;
create policy slot_attention_dismissals_require_active_session on public.slot_attention_dismissals
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists social_accounts_require_active_session on public.social_accounts;
create policy social_accounts_require_active_session on public.social_accounts
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists user_profiles_require_active_session on public.user_profiles;
create policy user_profiles_require_active_session on public.user_profiles
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists video_scripts_require_active_session on public.video_scripts;
create policy video_scripts_require_active_session on public.video_scripts
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));

drop policy if exists video_uploads_require_active_session on public.video_uploads;
create policy video_uploads_require_active_session on public.video_uploads
  as restrictive for all to authenticated
  using ((select public.has_active_auth_session()))
  with check ((select public.has_active_auth_session()));
