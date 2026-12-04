create or replace function public.create_pawn_with_notification(p_payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  new_pawn_id uuid;
begin
  insert into public.pawns (
    ticket_no, pawn_date, amount, fund_owner, pawn_slip_url, status, tx_status
  ) values (
    p_payload->>'ticket_no',
    (p_payload->>'pawn_date')::date,
    (p_payload->>'amount')::numeric,
    p_payload->>'fund_owner',
    nullif(p_payload->>'pawn_slip_url', ''),
    'active',
    'pending_transfer'
  )
  returning id into new_pawn_id;

  insert into public.notifications (type, message, pawn_id, action_url)
  values (
    'pawn_created',
    p_payload->>'notification_message',
    new_pawn_id,
    coalesce(p_payload->>'action_url',
      (p_payload->>'action_path') || '/' || new_pawn_id::text ||
      '?notify_to=' || replace(p_payload->>'notification_recipients', ',', '%2C'))
  );

  return new_pawn_id;
end;
$$;

create or replace function public.renew_pawn_atomically(p_payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  previous_pawn public.pawns%rowtype;
  new_pawn_id uuid;
  new_date date := (p_payload->>'new_date')::date;
  interest_amount numeric := (p_payload->>'interest')::numeric;
  principal_paid numeric := (p_payload->>'principal_paid')::numeric;
begin
  if interest_amount < 0 or principal_paid < 0 or (p_payload->>'new_amount')::numeric <= 0 then
    raise exception 'Renewal amounts are invalid' using errcode = '22023';
  end if;

  select * into previous_pawn
  from public.pawns
  where id = (p_payload->>'pawn_id')::uuid
  for update;

  if not found or previous_pawn.status <> 'active' or previous_pawn.tx_status <> 'active' then
    raise exception 'Pawn is not available for renewal' using errcode = 'P0001';
  end if;

  insert into public.pawns (
    ticket_no, pawn_date, amount, fund_owner, pawn_slip_url, status, tx_status,
    renewed_from_id, renewal_interest, renewal_principal_paid, notes
  ) values (
    p_payload->>'new_ticket_no',
    new_date,
    (p_payload->>'new_amount')::numeric,
    previous_pawn.fund_owner,
    nullif(p_payload->>'new_ticket_url', ''),
    'active',
    'active',
    previous_pawn.id,
    interest_amount,
    principal_paid,
    'ต่อจากตั๋ว #' || previous_pawn.ticket_no
  )
  returning id into new_pawn_id;

  update public.pawns
  set status = 'redeemed',
      tx_status = 'redeemed',
      notes = coalesce(previous_pawn.notes, '') || case when coalesce(previous_pawn.notes, '') = ''
          then '' else ' | ' end || 'ลดต้น -> ตั๋วใหม่ #' || (p_payload->>'new_ticket_no')
  where id = previous_pawn.id;

  insert into public.redemptions (
    pawn_id, redeem_date, interest_last, interest_total, total_return,
    pawn_slip_url, transfer_slip_url, status
  ) values (
    previous_pawn.id,
    new_date,
    interest_amount,
    interest_amount,
    previous_pawn.amount + interest_amount,
    nullif(p_payload->>'new_ticket_url', ''),
    nullif(p_payload->>'transfer_url', ''),
    'confirmed'
  );

  if nullif(p_payload->>'transfer_url', '') is not null then
    insert into public.transfer_slips (pawn_id, direction, slip_url, amount, confirmed_at)
    values (new_pawn_id, 'me_to_mom', p_payload->>'transfer_url',
      interest_amount + principal_paid, now());
  end if;

  insert into public.notifications (type, message, pawn_id, action_url)
  values ('renewed', p_payload->>'notification_message', new_pawn_id,
    (p_payload->>'action_path') || '/' || new_pawn_id::text ||
    '?notify_to=' || replace(p_payload->>'notification_recipients', ',', '%2C'));

  return new_pawn_id;
end;
$$;

create or replace function public.topup_pawn_atomically(p_payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  previous_pawn public.pawns%rowtype;
  new_pawn_id uuid;
  new_date date := (p_payload->>'new_date')::date;
  interest_amount numeric := (p_payload->>'interest')::numeric;
  topup_amount numeric := (p_payload->>'topup_amount')::numeric;
begin
  if interest_amount < 0 or topup_amount <= 0 or (p_payload->>'new_amount')::numeric <= 0 then
    raise exception 'Top-up amounts are invalid' using errcode = '22023';
  end if;

  select * into previous_pawn
  from public.pawns
  where id = (p_payload->>'pawn_id')::uuid
  for update;

  if not found or previous_pawn.status <> 'active' or previous_pawn.tx_status <> 'active' then
    raise exception 'Pawn is not available for top up' using errcode = 'P0001';
  end if;

  insert into public.pawns (
    ticket_no, pawn_date, amount, fund_owner, pawn_slip_url, status, tx_status,
    renewed_from_id, renewal_interest, renewal_principal_paid, notes
  ) values (
    p_payload->>'new_ticket_no',
    new_date,
    (p_payload->>'new_amount')::numeric,
    previous_pawn.fund_owner,
    nullif(p_payload->>'new_ticket_url', ''),
    'active',
    'pending_transfer',
    previous_pawn.id,
    interest_amount,
    -topup_amount,
    'ต่อจากตั๋ว #' || previous_pawn.ticket_no
  )
  returning id into new_pawn_id;

  update public.pawns
  set status = 'redeemed',
      tx_status = 'redeemed',
      notes = coalesce(previous_pawn.notes, '') || case when coalesce(previous_pawn.notes, '') = ''
          then '' else ' | ' end || 'เพิ่มยอด -> ตั๋วใหม่ #' || (p_payload->>'new_ticket_no')
  where id = previous_pawn.id;

  insert into public.redemptions (
    pawn_id, redeem_date, interest_last, interest_total, total_return,
    pawn_slip_url, transfer_slip_url, status
  ) values (
    previous_pawn.id,
    new_date,
    interest_amount,
    interest_amount,
    previous_pawn.amount + interest_amount,
    nullif(p_payload->>'new_ticket_url', ''),
    nullif(p_payload->>'transfer_url', ''),
    'confirmed'
  );

  if nullif(p_payload->>'transfer_url', '') is not null then
    insert into public.transfer_slips (pawn_id, direction, slip_url, amount, confirmed_at)
    values (new_pawn_id, 'mom_to_me', p_payload->>'transfer_url', topup_amount, now());
  end if;

  insert into public.notifications (type, message, pawn_id, action_url)
  values ('topup', p_payload->>'notification_message', new_pawn_id,
    (p_payload->>'action_path') || '/' || new_pawn_id::text ||
    '?notify_to=' || replace(p_payload->>'notification_recipients', ',', '%2C'));

  return new_pawn_id;
end;
$$;

create or replace function public.request_pawn_redemption_atomically(p_payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  current_pawn public.pawns%rowtype;
  redemption_id uuid;
begin
  select * into current_pawn
  from public.pawns
  where id = (p_payload->>'pawn_id')::uuid
  for update;

  if not found or current_pawn.status <> 'active' or current_pawn.tx_status <> 'active' then
    raise exception 'Pawn is not available for redemption' using errcode = 'P0001';
  end if;
  if (p_payload->>'interest_last')::numeric < 0 or (p_payload->>'interest_total')::numeric < 0 then
    raise exception 'Redemption interest must be non-negative' using errcode = '22023';
  end if;

  insert into public.redemptions (
    pawn_id, redeem_date, interest_last, interest_total, total_return,
    pawn_slip_url, transfer_slip_url, status
  ) values (
    current_pawn.id,
    (p_payload->>'redeem_date')::date,
    (p_payload->>'interest_last')::numeric,
    (p_payload->>'interest_total')::numeric,
    current_pawn.amount + (p_payload->>'interest_total')::numeric,
    nullif(p_payload->>'pawn_slip_url', ''),
    nullif(p_payload->>'transfer_slip_url', ''),
    'pending_confirm'
  )
  returning id into redemption_id;

  update public.pawns set tx_status = 'pending_redeem' where id = current_pawn.id;

  insert into public.notifications (type, message, pawn_id, action_url)
  values (
    'redeem_pending',
    p_payload->>'notification_message',
    current_pawn.id,
    '/redeem/confirm/' || redemption_id::text ||
    '?notify_to=' || replace(p_payload->>'notification_recipients', ',', '%2C')
  );

  return redemption_id;
end;
$$;

create or replace function public.confirm_pawn_redemption_atomically(p_payload jsonb)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  current_pawn public.pawns%rowtype;
begin
  select p.* into current_pawn
  from public.redemptions r
  join public.pawns p on p.id = r.pawn_id
  where r.id = (p_payload->>'redemption_id')::uuid
    and p.id = (p_payload->>'pawn_id')::uuid
    and r.status = 'pending_confirm'
    and p.tx_status = 'pending_redeem'
  for update of r, p;

  if not found then
    raise exception 'Pending redemption was not found' using errcode = 'P0001';
  end if;

  update public.redemptions set status = 'confirmed'
  where id = (p_payload->>'redemption_id')::uuid;
  update public.pawns set status = 'redeemed', tx_status = 'redeemed'
  where id = current_pawn.id;

  insert into public.notifications (type, message, pawn_id, action_url)
  values ('redeemed', p_payload->>'notification_message', current_pawn.id, p_payload->>'action_url');
end;
$$;

create or replace function public.confirm_pawn_transfer_atomically(p_payload jsonb)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  current_pawn public.pawns%rowtype;
begin
  select * into current_pawn
  from public.pawns
  where id = (p_payload->>'pawn_id')::uuid
    and status = 'active'
    and tx_status = 'pending_transfer'
  for update;

  if not found then
    raise exception 'Pawn is not awaiting transfer confirmation' using errcode = 'P0001';
  end if;

  if p_payload->>'action' = 'confirm_transfer' then
    insert into public.transfer_slips (pawn_id, direction, slip_url, amount, confirmed_at)
    values (
      current_pawn.id,
      p_payload->>'direction',
      p_payload->>'slip_url',
      (p_payload->>'amount')::numeric,
      now()
    );
  end if;

  update public.pawns set tx_status = 'active' where id = current_pawn.id;

  insert into public.notifications (type, message, pawn_id, action_url)
  values (
    case when p_payload->>'action' = 'confirm_transfer' then 'transfer_confirmed' else p_payload->>'action' end,
    p_payload->>'notification_message',
    current_pawn.id,
    p_payload->>'action_url'
  );
end;
$$;

create or replace function public.create_loan_atomically(p_payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  new_loan_id uuid;
  principal_amount numeric := (p_payload->>'principal')::numeric;
begin
  insert into public.loans (
    borrower_name, start_date, principal, remaining_principal,
    interest_rate, fund_owner, notes, status
  ) values (
    p_payload->>'borrower_name',
    (p_payload->>'start_date')::date,
    principal_amount,
    principal_amount,
    (p_payload->>'interest_rate')::numeric,
    p_payload->>'fund_owner',
    nullif(p_payload->>'notes', ''),
    'active'
  )
  returning id into new_loan_id;

  insert into public.loan_transactions (
    loan_id, type, amount, transaction_date, note
  ) values (
    new_loan_id, 'principal', principal_amount,
    (p_payload->>'start_date')::date, 'ปล่อยกู้ครั้งแรก'
  );

  insert into public.notifications (type, message, action_url)
  values (
    'loan_created',
    p_payload->>'notification_message',
    '/loans/' || new_loan_id::text || '?notify_to=' ||
      replace(p_payload->>'notification_recipients', ',', '%2C')
  );

  return new_loan_id;
end;
$$;

create or replace function public.record_other_income_atomically(p_payload jsonb)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  insert into public.other_income (income_date, amount, source, note)
  values (
    (p_payload->>'income_date')::date,
    (p_payload->>'amount')::numeric,
    p_payload->>'source',
    nullif(p_payload->>'note', '')
  );

  insert into public.notifications (type, message, action_url)
  values (
    'other_income_added',
    p_payload->>'notification_message',
    p_payload->>'action_url'
  );
end;
$$;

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
  next_remaining numeric;
begin
  select * into current_loan
  from public.loans
  where id = (p_payload->>'loan_id')::uuid
  for update;

  if not found or current_loan.status <> 'active' then
    raise exception 'Loan is not active' using errcode = 'P0001';
  end if;

  transaction_amount := case
    when transaction_kind = 'close' then current_loan.remaining_principal
    else (p_payload->>'amount')::numeric
  end;

  if transaction_amount <= 0 then
    raise exception 'Transaction amount must be positive' using errcode = '22023';
  end if;
  if transaction_kind = 'principal_payment' and transaction_amount > current_loan.remaining_principal then
    raise exception 'Principal payment exceeds remaining principal' using errcode = '22023';
  end if;
  if transaction_kind not in ('interest', 'principal_payment', 'close') then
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
    next_remaining := current_loan.remaining_principal - transaction_amount;
    update public.loans set remaining_principal = next_remaining where id = current_loan.id;
  elsif transaction_kind = 'close' then
    next_remaining := 0;
    update public.loans set remaining_principal = 0, status = 'closed' where id = current_loan.id;
  else
    next_remaining := current_loan.remaining_principal;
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

revoke all on function public.create_pawn_with_notification(jsonb) from public, anon, authenticated;
revoke all on function public.renew_pawn_atomically(jsonb) from public, anon, authenticated;
revoke all on function public.topup_pawn_atomically(jsonb) from public, anon, authenticated;
revoke all on function public.request_pawn_redemption_atomically(jsonb) from public, anon, authenticated;
revoke all on function public.confirm_pawn_redemption_atomically(jsonb) from public, anon, authenticated;
revoke all on function public.confirm_pawn_transfer_atomically(jsonb) from public, anon, authenticated;
revoke all on function public.create_loan_atomically(jsonb) from public, anon, authenticated;
revoke all on function public.record_other_income_atomically(jsonb) from public, anon, authenticated;
revoke all on function public.record_loan_transaction_atomically(jsonb) from public, anon, authenticated;
revoke all on function public.record_interest_payment_atomically(jsonb) from public, anon, authenticated;

grant execute on function public.create_pawn_with_notification(jsonb) to service_role;
grant execute on function public.renew_pawn_atomically(jsonb) to service_role;
grant execute on function public.topup_pawn_atomically(jsonb) to service_role;
grant execute on function public.request_pawn_redemption_atomically(jsonb) to service_role;
grant execute on function public.confirm_pawn_redemption_atomically(jsonb) to service_role;
grant execute on function public.confirm_pawn_transfer_atomically(jsonb) to service_role;
grant execute on function public.create_loan_atomically(jsonb) to service_role;
grant execute on function public.record_other_income_atomically(jsonb) to service_role;
grant execute on function public.record_loan_transaction_atomically(jsonb) to service_role;
grant execute on function public.record_interest_payment_atomically(jsonb) to service_role;
