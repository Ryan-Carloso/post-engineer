do $$
begin
  perform set_config('lock_timeout', '5s', true);

  execute 'alter table public.user_prompts add column if not exists kind text';
  execute 'alter table public.prompt_versions add column if not exists kind text';

  execute 'alter table public.user_prompts alter column kind set default ''general''';
  execute 'alter table public.prompt_versions alter column kind set default ''general''';

  execute 'alter table public.user_prompts disable trigger user_prompts_touch_updated_at';
  execute 'update public.user_prompts set kind = ''general'' where kind is null';
  execute 'alter table public.user_prompts enable trigger user_prompts_touch_updated_at';

  execute 'update public.prompt_versions set kind = ''general'' where kind is null';

  execute 'alter table public.user_prompts alter column kind set not null';
  execute 'alter table public.prompt_versions alter column kind set not null';

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.user_prompts'::regclass and conname = 'user_prompts_kind_check'
  ) then
    execute 'alter table public.user_prompts add constraint user_prompts_kind_check '
      || 'check (kind in (''script'', ''video'', ''image'', ''general''))';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.prompt_versions'::regclass and conname = 'prompt_versions_kind_check'
  ) then
    execute 'alter table public.prompt_versions add constraint prompt_versions_kind_check '
      || 'check (kind in (''script'', ''video'', ''image'', ''general''))';
  end if;

  execute $func$
    create or replace function public.prompt_versions_guard_update()
    returns trigger
    language plpgsql
    as $body$
    begin
      if new.prompt_id is not null and new.prompt_id is distinct from old.prompt_id then
        raise exception 'prompt_versions rows are immutable' using errcode = '55000';
      end if;
      if (new.id, new.owner_id, new.source, new.slug, new.title, new.version, new.body, new.body_hash, new.kind, new.created_at)
         is distinct from
         (old.id, old.owner_id, old.source, old.slug, old.title, old.version, old.body, old.body_hash, old.kind, old.created_at) then
        raise exception 'prompt_versions rows are immutable' using errcode = '55000';
      end if;
      return new;
    end;
    $body$
  $func$;

  execute $func$
    create or replace function public.user_prompts_record_version()
    returns trigger
    language plpgsql
    security definer
    set search_path = public
    as $body$
    declare
      v_hash text := public.prompt_versions_body_hash(new.body);
      v_latest_hash text;
      v_latest_kind text;
      v_latest_version integer;
    begin
      select pv.body_hash, pv.kind, pv.version
        into v_latest_hash, v_latest_kind, v_latest_version
      from public.prompt_versions pv
      where pv.prompt_id = new.id
      order by pv.version desc
      limit 1;
      if v_latest_hash is not null and v_latest_hash = v_hash and v_latest_kind is not distinct from new.kind then
        return null;
      end if;
      insert into public.prompt_versions (prompt_id, owner_id, source, slug, title, version, body, body_hash, kind)
      values (new.id, new.owner_id, 'user', new.slug, new.title, coalesce(v_latest_version, 0) + 1, new.body, v_hash, new.kind);
      return null;
    end;
    $body$
  $func$;

  execute 'drop trigger if exists user_prompts_record_version on public.user_prompts';
  execute 'create trigger user_prompts_record_version '
    || 'after insert or update of body, kind on public.user_prompts '
    || 'for each row execute function public.user_prompts_record_version()';
end;
$$;
