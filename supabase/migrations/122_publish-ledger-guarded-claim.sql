create or replace function public.claim_publish_ledger_guarded(
  p_key text,
  p_provider text,
  p_account_id text,
  p_user_id uuid,
  p_lease_seconds integer,
  p_token text,
  p_take_expired boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.publish_ledger%rowtype;
  v_attempt integer;
begin
  for v_attempt in 1..3 loop
    select * into v_row from public.publish_ledger where key = p_key for update;

    if found then
      if v_row.user_id <> p_user_id then
        return jsonb_build_object('outcome', 'forbidden');
      end if;
      exit;
    end if;

    insert into public.publish_ledger (key, provider, account_id, user_id, status, lease_until, claim_token)
    values (p_key, p_provider, p_account_id, p_user_id, 'in_progress', now() + make_interval(secs => p_lease_seconds), p_token)
    on conflict (key) do nothing;
    if found then
      return jsonb_build_object('outcome', 'claimed');
    end if;
  end loop;
  if not found then
    raise exception 'claim_publish_ledger_guarded: key % never materialized', p_key;
  end if;

  if v_row.status = 'published' then
    return jsonb_build_object('outcome', 'published', 'result', v_row.result);
  end if;

  if v_row.status = 'unknown' then
    return jsonb_build_object('outcome', 'unknown');
  end if;

  if v_row.status = 'in_progress' and v_row.claim_token is not distinct from p_token then
    update public.publish_ledger
    set lease_until = now() + make_interval(secs => p_lease_seconds), updated_at = now()
    where key = p_key;
    return jsonb_build_object('outcome', 'claimed', 'resumed', true);
  end if;

  if v_row.status = 'in_progress' and v_row.lease_until > now() then
    return jsonb_build_object('outcome', 'in_progress');
  end if;

  if v_row.status = 'in_progress' and not p_take_expired then
    update public.publish_ledger
    set status = 'unknown', lease_until = null,
        error = 'publish attempt expired without a recorded result', updated_at = now()
    where key = p_key;
    return jsonb_build_object('outcome', 'unknown', 'expired', true);
  end if;

  update public.publish_ledger
  set status = 'in_progress', lease_until = now() + make_interval(secs => p_lease_seconds),
      claim_token = p_token, result = null, error = null, error_code = null,
      updated_at = now()
  where key = p_key;
  return jsonb_build_object('outcome', 'claimed');
end;
$$;

alter function public.claim_publish_ledger_guarded(text, text, text, uuid, integer, text, boolean) set statement_timeout = '30s';

do $$
begin
  revoke execute on function public.claim_publish_ledger_guarded(text, text, text, uuid, integer, text, boolean) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.claim_publish_ledger_guarded(text, text, text, uuid, integer, text, boolean) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.claim_publish_ledger_guarded(text, text, text, uuid, integer, text, boolean) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.claim_publish_ledger_guarded(text, text, text, uuid, integer, text, boolean) to service_role;
  end if;
end $$;
