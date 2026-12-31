-- Per-user prompt caps (issue #1454): at most 200 prompts per owner in
-- total and at most 50 of them public. Verified prompts (the Post Engineer
-- system owner's official prompts) are exempt. The caps live in triggers
-- so no writer can bypass them; the per-owner advisory lock (the pattern
-- from 080) serialises concurrent inserts/flips by the same owner, so the
-- count cannot race past a cap. Passing a cap raises errcode UPL01, which
-- the web layer maps to a 409 instead of a 500.

create or replace function public.user_prompts_enforce_limits()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.verified then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('user_prompts:' || new.owner_id::text, 0));
  if tg_op = 'INSERT' then
    if (select count(*) from public.user_prompts up where up.owner_id = new.owner_id) >= 200 then
      raise exception 'user prompt limit reached: % already has 200 prompts', new.owner_id
        using errcode = 'UPL01';
    end if;
    if new.visibility = 'public'
      and (select count(*) from public.user_prompts up
           where up.owner_id = new.owner_id and up.visibility = 'public') >= 50 then
      raise exception 'user prompt limit reached: % already has 50 public prompts', new.owner_id
        using errcode = 'UPL01';
    end if;
  elsif tg_op = 'UPDATE' then
    if new.visibility = 'public'
      and (select count(*) from public.user_prompts up
           where up.owner_id = new.owner_id and up.visibility = 'public' and up.id <> new.id) >= 50 then
      raise exception 'user prompt limit reached: % already has 50 public prompts', new.owner_id
        using errcode = 'UPL01';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists user_prompts_enforce_limits_insert on public.user_prompts;
create trigger user_prompts_enforce_limits_insert
  before insert on public.user_prompts
  for each row execute function public.user_prompts_enforce_limits();

drop trigger if exists user_prompts_enforce_limits_update on public.user_prompts;
create trigger user_prompts_enforce_limits_update
  before update of visibility on public.user_prompts
  for each row execute function public.user_prompts_enforce_limits();
