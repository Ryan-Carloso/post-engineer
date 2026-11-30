alter table public.video_scripts
  add column if not exists sources jsonb not null default '[]'::jsonb;

alter table public.video_scripts
  add column if not exists sources_verified_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'video_scripts_sources_shape') then
    alter table public.video_scripts
      add constraint video_scripts_sources_shape
      check (jsonb_typeof(sources) = 'array' and jsonb_array_length(sources) <= 10);
  end if;
end $$;

create or replace function public.review_video_script(
  p_user_id uuid,
  p_script_id uuid,
  p_decision text,
  p_note text
)
returns setof public.video_scripts
language sql
volatile
security definer
set search_path = public
as $$
  update public.video_scripts as script
  set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
      review_note = p_note,
      reviewed_at = now(),
      persona_card = case
        when p_decision = 'approve' then (select persona.identity_card from public.personas as persona where persona.id = script.persona_id)
        else script.persona_card
      end
  where script.id = p_script_id
    and script.user_id = p_user_id
    and p_decision in ('approve', 'reject')
    and (
      (
        p_decision = 'approve'
        and script.status in ('draft', 'rejected')
        and jsonb_array_length(script.sources) > 0
        and script.sources_verified_at is not null
      )
      or (p_decision = 'reject' and script.status in ('draft', 'approved'))
    )
  returning script.*;
$$;

revoke execute on function public.review_video_script(uuid, uuid, text, text) from public;
revoke execute on function public.review_video_script(uuid, uuid, text, text) from anon;
revoke execute on function public.review_video_script(uuid, uuid, text, text) from authenticated;
grant execute on function public.review_video_script(uuid, uuid, text, text) to service_role;
