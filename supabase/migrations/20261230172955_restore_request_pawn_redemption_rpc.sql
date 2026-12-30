alter table public.redemptions
  add column if not exists remark text;

-- Keep any implementation already installed by an earlier migration.
do $migration$
begin
  if to_regprocedure('public.request_pawn_redemption_atomically(jsonb)') is null then
    create function public.request_pawn_redemption_atomically(p_payload jsonb)
    returns uuid
    language plpgsql
    security invoker
    set search_path = public, pg_temp
    as $$
    declare
      current_pawn public.pawns%rowtype;
      redemption_id uuid;
      interest_last_amount numeric := (p_payload->>'interest_last')::numeric;
      reported_interest_total numeric := (p_payload->>'interest_total')::numeric;
      interest_total_amount numeric;
    begin
      select * into current_pawn
      from public.pawns
      where id = (p_payload->>'pawn_id')::uuid
      for update;

      if not found or current_pawn.status is distinct from 'active' or current_pawn.tx_status is distinct from 'active' then
        raise exception 'Pawn is not available for redemption' using errcode = 'P0001';
      end if;
      if interest_last_amount is null or interest_last_amount < 0 or interest_last_amount >= 'Infinity'::numeric
          or reported_interest_total is null or reported_interest_total < 0 or reported_interest_total >= 'Infinity'::numeric then
        raise exception 'Redemption interest must be finite and non-negative' using errcode = '22023';
      end if;

      -- Snapshot lifetime interest from the ledger while holding the pawn lock.
      select coalesce(sum(amount), 0) + interest_last_amount
      into interest_total_amount
      from public.interest_payments
      where pawn_id = current_pawn.id;

      insert into public.redemptions (
        pawn_id, redeem_date, interest_last, interest_total, total_return,
        pawn_slip_url, transfer_slip_url, remark, status
      ) values (
        current_pawn.id,
        (p_payload->>'redeem_date')::date,
        interest_last_amount,
        interest_total_amount,
        current_pawn.amount + interest_total_amount,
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

    revoke all on function public.request_pawn_redemption_atomically(jsonb) from public, anon, authenticated;
    grant execute on function public.request_pawn_redemption_atomically(jsonb) to service_role;
  end if;
end;
$migration$;

notify pgrst, 'reload schema';
