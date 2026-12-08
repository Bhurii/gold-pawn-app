alter table public.notifications
  add column if not exists action_url text;

create or replace function public.record_interest_payment_atomically(p_payload jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  current_pawn public.pawns%rowtype;
  payment_id uuid;
  payment_amount numeric := (p_payload->>'amount')::numeric;
  payment_date date := (p_payload->>'payment_date')::date;
begin
  select * into current_pawn
  from public.pawns
  where id = (p_payload->>'pawn_id')::uuid
  for update;

  if not found or current_pawn.status <> 'active' then
    raise exception 'Pawn is not active' using errcode = 'P0001';
  end if;
  if payment_amount <= 0 then
    raise exception 'Interest amount must be positive' using errcode = '22023';
  end if;

  insert into public.interest_payments (
    pawn_id, payment_date, amount, slip_url, note
  ) values (
    current_pawn.id,
    payment_date,
    payment_amount,
    nullif(p_payload->>'slip_url', ''),
    nullif(p_payload->>'note', '')
  )
  returning id into payment_id;

  insert into public.notifications (type, message, pawn_id, action_url)
  values (
    'interest_paid',
    p_payload->>'notification_message',
    current_pawn.id,
    p_payload->>'action_url'
  );

  return jsonb_build_object(
    'id', payment_id,
    'pawn_id', current_pawn.id,
    'payment_date', payment_date,
    'amount', payment_amount,
    'slip_url', nullif(p_payload->>'slip_url', ''),
    'note', nullif(p_payload->>'note', '')
  );
end;
$$;

revoke all on function public.record_interest_payment_atomically(jsonb) from public, anon, authenticated;
grant execute on function public.record_interest_payment_atomically(jsonb) to service_role;

notify pgrst, 'reload schema';
