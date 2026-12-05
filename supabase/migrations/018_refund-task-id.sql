drop function if exists public.refund_batch_tokens(uuid, text, text, numeric, text);

create function public.refund_batch_tokens(
  p_user_id uuid,
  p_batch_generation_id text,
  p_refund_key text,
  p_amount numeric,
  p_reason text,
  p_engine_task_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  charge_amount numeric;
  charge_free numeric;
  refunded_total numeric;
  free_restored numeric;
  credit numeric;
  free_part numeric;
  paid_part numeric;
  refund_id uuid;
begin
  if p_amount <= 0 then
    raise exception 'Token amount must be positive';
  end if;

  perform 1
  from public.user_profiles
  where id = p_user_id
  for update;

  if exists (
    select 1 from public.token_transactions
    where user_id = p_user_id
      and reference_id = p_refund_key
      and type = 'generation_refund'
  ) then
    return jsonb_build_object('refunded', false, 'already_refunded', true);
  end if;

  select abs(amount), coalesce(free_amount, 0)
  into charge_amount, charge_free
  from public.token_transactions
  where user_id = p_user_id
    and generation_id = p_batch_generation_id
    and type = 'video_generation'
  order by created_at asc
  limit 1;

  if charge_amount is null then
    return jsonb_build_object('refunded', false, 'missing_charge', true);
  end if;

  select coalesce(sum(amount), 0)
  into refunded_total
  from public.token_transactions
  where user_id = p_user_id
    and generation_id = p_batch_generation_id
    and type = 'generation_refund';

  if refunded_total >= charge_amount then
    return jsonb_build_object('refunded', false, 'nothing_to_refund', true);
  end if;
  credit := least(p_amount, charge_amount - refunded_total);

  select coalesce(sum(free_amount), 0)
  into free_restored
  from public.token_transactions
  where user_id = p_user_id
    and generation_id = p_batch_generation_id
    and type = 'generation_refund';

  free_part := least(credit, greatest(charge_free - free_restored, 0));
  paid_part := credit - free_part;

  update public.user_profiles
  set tokens_balance = tokens_balance + paid_part,
      free_tokens_balance = free_tokens_balance + free_part
  where id = p_user_id;

  insert into public.token_transactions
    (user_id, amount, type, reason, description, generation_id, reference_id,
     free_amount, engine_task_id)
  values
    (p_user_id, credit, 'generation_refund', p_reason, p_reason,
     p_batch_generation_id, p_refund_key, free_part, p_engine_task_id)
  returning id into refund_id;

  return jsonb_build_object('refunded', true, 'transaction_id', refund_id, 'amount', credit);
end;
$$;
