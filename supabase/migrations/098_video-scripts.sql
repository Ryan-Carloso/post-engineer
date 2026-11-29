create table if not exists public.video_scripts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  persona_id uuid not null,
  prompt_version_id uuid,
  title text not null check (char_length(title) between 1 and 120),
  hook text not null check (char_length(hook) between 1 and 300),
  body text not null check (char_length(body) between 1 and 20000),
  scene jsonb not null check (jsonb_typeof(scene) = 'object'),
  persona_card jsonb check (persona_card is null or jsonb_typeof(persona_card) = 'object'),
  status text not null default 'draft'
    check (status in ('draft', 'approved', 'rejected', 'in_production', 'used')),
  review_note text check (review_note is null or char_length(review_note) between 1 and 1000),
  reviewed_at timestamptz,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'video_scripts_persona_id_fkey') then
    alter table public.video_scripts
      add constraint video_scripts_persona_id_fkey
      foreign key (persona_id) references public.personas(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'video_scripts_prompt_version_id_fkey') then
    alter table public.video_scripts
      add constraint video_scripts_prompt_version_id_fkey
      foreign key (prompt_version_id) references public.prompt_versions(id) on delete set null;
  end if;
end $$;

create index if not exists video_scripts_user_created_idx
  on public.video_scripts (user_id, created_at desc);

create index if not exists video_scripts_claimable_idx
  on public.video_scripts (user_id, reviewed_at, id)
  where status = 'approved';

create or replace function public.video_scripts_touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists video_scripts_touch_updated_at on public.video_scripts;
create trigger video_scripts_touch_updated_at
  before update on public.video_scripts
  for each row execute function public.video_scripts_touch_updated_at();

alter table public.video_scripts enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'video_scripts'
      and policyname = 'video_scripts_select_own'
  ) then
    create policy video_scripts_select_own on public.video_scripts
      for select to authenticated using (auth.uid() = user_id);
  end if;
end $$;

revoke all on table public.video_scripts from anon, authenticated;
grant select on table public.video_scripts to authenticated;

drop function if exists public.claim_next_video_script(uuid, uuid[]);

create or replace function public.claim_next_video_script(
  p_user_id uuid,
  p_persona_ids uuid[]
)
returns setof public.video_scripts
language sql
volatile
security definer
set search_path = public
as $$
  with next_script as (
    select id
    from public.video_scripts
    where user_id = p_user_id
      and status = 'approved'
      and (p_persona_ids is null or persona_id = any (p_persona_ids))
    order by reviewed_at asc nulls first, id asc
    limit 1
    for update skip locked
  )
  update public.video_scripts as script
  set status = 'in_production', claimed_at = now()
  from next_script
  where script.id = next_script.id and script.status = 'approved'
  returning script.*;
$$;

revoke execute on function public.claim_next_video_script(uuid, uuid[]) from public;
revoke execute on function public.claim_next_video_script(uuid, uuid[]) from anon;
revoke execute on function public.claim_next_video_script(uuid, uuid[]) from authenticated;
grant execute on function public.claim_next_video_script(uuid, uuid[]) to service_role;

drop function if exists public.review_video_script(uuid, uuid, text, text);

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
      (p_decision = 'approve' and script.status in ('draft', 'rejected'))
      or (p_decision = 'reject' and script.status in ('draft', 'approved'))
    )
  returning script.*;
$$;

revoke execute on function public.review_video_script(uuid, uuid, text, text) from public;
revoke execute on function public.review_video_script(uuid, uuid, text, text) from anon;
revoke execute on function public.review_video_script(uuid, uuid, text, text) from authenticated;
grant execute on function public.review_video_script(uuid, uuid, text, text) to service_role;
