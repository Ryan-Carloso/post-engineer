create table if not exists public.persona_prompts (
  persona_id uuid not null,
  prompt_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (persona_id, prompt_id)
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'persona_prompts_persona_id_fkey') then
    alter table public.persona_prompts
      add constraint persona_prompts_persona_id_fkey
      foreign key (persona_id) references public.personas(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_prompts_prompt_id_fkey') then
    alter table public.persona_prompts
      add constraint persona_prompts_prompt_id_fkey
      foreign key (prompt_id) references public.user_prompts(id) on delete cascade;
  end if;
end $$;

create index if not exists persona_prompts_prompt_idx
  on public.persona_prompts (prompt_id);

alter table public.persona_prompts enable row level security;

revoke all on table public.persona_prompts from anon, authenticated;

drop function if exists public.set_prompt_personas(uuid, uuid, uuid[]);

create or replace function public.set_prompt_personas(
  p_user_id uuid,
  p_prompt_id uuid,
  p_persona_ids uuid[]
)
returns table (id uuid, name text, linked boolean)
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_persona_ids uuid[] := array(
    select distinct candidate.id from unnest(coalesce(p_persona_ids, '{}'::uuid[])) as candidate(id)
  );
  v_owned integer;
begin
  if not exists (
    select 1 from public.user_prompts as prompt
    where prompt.id = p_prompt_id and prompt.owner_id = p_user_id
  ) then
    raise exception 'prompt not found' using errcode = 'PT404';
  end if;

  select count(*) into v_owned
  from public.personas as persona
  where persona.id = any (v_persona_ids) and persona.user_id = p_user_id;

  if v_owned <> cardinality(v_persona_ids) then
    raise exception 'persona not found' using errcode = 'PT400';
  end if;

  delete from public.persona_prompts as link
  where link.prompt_id = p_prompt_id
    and not (link.persona_id = any (v_persona_ids));

  insert into public.persona_prompts (persona_id, prompt_id)
  select candidate.id, p_prompt_id
  from unnest(v_persona_ids) as candidate(id)
  on conflict (persona_id, prompt_id) do nothing;

  return query
    select persona.id, persona.name, (link.persona_id is not null)
    from public.personas as persona
    left join public.persona_prompts as link
      on link.persona_id = persona.id and link.prompt_id = p_prompt_id
    where persona.user_id = p_user_id
    order by persona.created_at desc, persona.id;
end;
$$;

revoke execute on function public.set_prompt_personas(uuid, uuid, uuid[]) from public;
revoke execute on function public.set_prompt_personas(uuid, uuid, uuid[]) from anon;
revoke execute on function public.set_prompt_personas(uuid, uuid, uuid[]) from authenticated;
grant execute on function public.set_prompt_personas(uuid, uuid, uuid[]) to service_role;
