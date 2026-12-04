alter table public.redemptions
  add column if not exists remark text;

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
    pawn_slip_url, transfer_slip_url, remark, status
  ) values (
    current_pawn.id,
    (p_payload->>'redeem_date')::date,
    (p_payload->>'interest_last')::numeric,
    (p_payload->>'interest_total')::numeric,
    current_pawn.amount + (p_payload->>'interest_total')::numeric,
    nullif(p_payload->>'pawn_slip_url', ''),
    nullif(p_payload->>'transfer_slip_url', ''),
    nullif(left(btrim(coalesce(p_payload->>'remark', '')), 1000), ''),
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
