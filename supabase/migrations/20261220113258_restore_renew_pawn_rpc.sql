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

revoke all on function public.renew_pawn_atomically(jsonb) from public, anon, authenticated;
grant execute on function public.renew_pawn_atomically(jsonb) to service_role;
notify pgrst, 'reload schema';
