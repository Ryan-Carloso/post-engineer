create or replace function public.user_prompts_enforce_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total integer;
  v_public integer;
begin
  if new.verified then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('user_prompts:' || new.owner_id::text, 0));

  if tg_op = 'INSERT'
     or old.owner_id is distinct from new.owner_id
     or (old.verified and not new.verified) then
    select count(*)::integer
      into v_total
      from public.user_prompts
     where owner_id = new.owner_id
       and not verified
       and id <> new.id;
    if v_total >= 200 then
      raise exception 'user_prompts: owner already has the maximum of 200 prompts'
        using errcode = 'PLM01';
    end if;
  end if;

  if new.visibility = 'public'
     and (tg_op = 'INSERT'
          or old.visibility is distinct from 'public'
          or old.owner_id is distinct from new.owner_id
          or old.verified is distinct from new.verified) then
    select count(*)::integer
      into v_public
      from public.user_prompts
     where owner_id = new.owner_id
       and visibility = 'public'
       and not verified
       and id <> new.id;
    if v_public >= 50 then
      raise exception 'user_prompts: owner already has the maximum of 50 public prompts'
        using errcode = 'PLM02';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists user_prompts_enforce_limit on public.user_prompts;
create trigger user_prompts_enforce_limit
  before insert or update of visibility, owner_id, verified on public.user_prompts
  for each row execute function public.user_prompts_enforce_limit();

create index if not exists user_prompts_public_verified_created_idx
  on public.user_prompts (verified desc, created_at desc, slug asc)
  where visibility = 'public';
