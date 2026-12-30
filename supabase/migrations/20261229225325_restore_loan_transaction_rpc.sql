create or replace function public.record_loan_transaction_atomically(p_payload jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  current_loan public.loans%rowtype;
  transaction_id uuid;
  transaction_amount numeric;
  transaction_kind text := p_payload->>'type';
begin
  select * into current_loan
  from public.loans
  where id = (p_payload->>'loan_id')::uuid
  for update;

  if not found or current_loan.status is distinct from 'active' then
    raise exception 'Loan is not active' using errcode = 'P0001';
  end if;

  transaction_amount := case
    when transaction_kind = 'close' then current_loan.remaining_principal
    else (p_payload->>'amount')::numeric
  end;

  if transaction_amount is null or transaction_amount <= 0
      or transaction_amount in ('NaN'::numeric, 'Infinity'::numeric) then
    raise exception 'Transaction amount must be finite and positive' using errcode = '22023';
  end if;
  if transaction_kind = 'principal_payment' and transaction_amount > current_loan.remaining_principal then
    raise exception 'Principal payment exceeds remaining principal' using errcode = '22023';
  end if;
  if transaction_kind is null or transaction_kind not in ('interest', 'principal_payment', 'close') then
    raise exception 'Unsupported loan transaction type' using errcode = '22023';
  end if;

  insert into public.loan_transactions (
    loan_id, type, amount, transaction_date, slip_url, note
  ) values (
    current_loan.id,
    transaction_kind,
    transaction_amount,
    (p_payload->>'transaction_date')::date,
    nullif(p_payload->>'slip_url', ''),
    nullif(p_payload->>'note', '')
  )
  returning id into transaction_id;

  if transaction_kind = 'principal_payment' then
    update public.loans set remaining_principal = current_loan.remaining_principal - transaction_amount where id = current_loan.id;
  elsif transaction_kind = 'close' then
    update public.loans set remaining_principal = 0, status = 'closed' where id = current_loan.id;
  end if;

  insert into public.notifications (type, message, action_url)
  values (
    p_payload->>'notification_type',
    p_payload->>'notification_message',
    p_payload->>'action_url'
  );

  return jsonb_build_object(
    'id', transaction_id,
    'loan_id', current_loan.id,
    'type', transaction_kind,
    'transaction_date', p_payload->>'transaction_date',
    'amount', transaction_amount,
    'slip_url', nullif(p_payload->>'slip_url', ''),
    'note', nullif(p_payload->>'note', '')
  );
end;
$$;

revoke all on function public.record_loan_transaction_atomically(jsonb) from public, anon, authenticated;
grant execute on function public.record_loan_transaction_atomically(jsonb) to service_role;

notify pgrst, 'reload schema';
