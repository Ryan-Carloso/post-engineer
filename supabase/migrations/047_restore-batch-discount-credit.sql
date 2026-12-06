create or replace function public.restore_batch_discount_credit(
  p_user_id uuid,
  p_batch_generation_id text,
  p_refund_key text,
  p_amount numeric
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  charge_amount numeric;
  charge_free numeric;
  refunded_total numeric;
  free_restored numeric;
  row_id uuid;
  row_amount numeric;
  row_free numeric;
  need numeric;
  credit numeric;
  free_part numeric;
  paid_part numeric;
begin
  if p_user_id is null then
    raise exception 'batch discount restore requires a user';
  end if;
  if p_amount <= 0 or p_amount <> trunc(p_amount) then
    raise exception 'Token amount must be a positive whole number';
  end if;

  perform 1
  from public.user_profiles
  where id = p_user_id
  for update;
  if not found then
    raise exception 'batch discount restore user balance is missing';
  end if;

  select id, amount, coalesce(free_amount, 0)
  into row_id, row_amount, row_free
  from public.token_transactions
  where user_id = p_user_id
    and reference_id = p_refund_key
    and type = 'generation_refund'
  for update;
  if not found or row_amount is null then
    return jsonb_build_object('held', false, 'missing_credit', true);
  end if;

  if row_amount >= p_amount then
    return jsonb_build_object('held', true, 'restored', false);
  end if;

  select coalesce(sum(abs(amount)), 0), coalesce(sum(coalesce(free_amount, 0)), 0)
  into charge_amount, charge_free
  from public.token_transactions
  where user_id = p_user_id
    and generation_id = p_batch_generation_id
    and type = 'video_generation';
  if charge_amount = 0 then
    return jsonb_build_object('held', false, 'missing_charge', true);
  end if;

  select coalesce(sum(amount), 0)
  into refunded_total
  from public.token_transactions
  where user_id = p_user_id
    and generation_id = p_batch_generation_id
    and type = 'generation_refund';

  need := p_amount - row_amount;
  if refunded_total + need > charge_amount then
    return jsonb_build_object('held', false, 'nothing_to_refund', true);
  end if;
  credit := need;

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

  update public.token_transactions
  set amount = row_amount + credit,
      free_amount = least(row_free + free_part, row_amount + credit)
  where id = row_id;

  return jsonb_build_object('held', true, 'restored', true, 'amount', row_amount + credit);
end;
$$;
