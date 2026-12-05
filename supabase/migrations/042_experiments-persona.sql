alter table public.experiments drop column if exists schedule_id;

alter table public.experiments add column if not exists persona_id uuid;

create or replace function public.create_experiment(
  p_user_id uuid,
  p_name text,
  p_variable text,
  p_persona_id uuid,
  p_target_pairs integer,
  p_variants jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if jsonb_typeof(p_variants) <> 'array' or jsonb_array_length(p_variants) <> 2 then
    raise exception 'create_experiment: exactly two variants are required' using errcode = '22023';
  end if;
  insert into public.experiments (user_id, name, variable, persona_id, target_pairs)
  values (p_user_id, p_name, p_variable, p_persona_id, p_target_pairs)
  returning id into v_id;
  insert into public.experiment_variants (experiment_id, variant_id, position, name, description)
  select v_id, v.value ->> 'variant_id', (v.ordinality - 1)::integer, v.value ->> 'name', v.value ->> 'description'
  from jsonb_array_elements(p_variants) with ordinality as v(value, ordinality);
  return v_id;
end;
$$;

revoke execute on function public.create_experiment(uuid, text, text, uuid, integer, jsonb) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.create_experiment(uuid, text, text, uuid, integer, jsonb) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.create_experiment(uuid, text, text, uuid, integer, jsonb) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.create_experiment(uuid, text, text, uuid, integer, jsonb) to service_role;
  end if;
end $$;
