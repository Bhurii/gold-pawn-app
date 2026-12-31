-- Keep any implementation already installed by an earlier migration.
do $migration$
begin
  if to_regprocedure('public.topup_pawn_atomically(jsonb)') is null then
    create function public.topup_pawn_atomically(p_payload jsonb)
    returns uuid
    language plpgsql
    security invoker
    set search_path = public, pg_temp
    as $$
    declare
      previous_pawn public.pawns%rowtype;
      new_pawn_id uuid;
      new_amount numeric := (p_payload->>'new_amount')::numeric;
      new_date date := (p_payload->>'new_date')::date;
      interest_amount numeric := (p_payload->>'interest')::numeric;
      topup_amount numeric := (p_payload->>'topup_amount')::numeric;
      lifetime_interest numeric;
      transfer_proof text := nullif(btrim(p_payload->>'transfer_url'), '');
    begin
      if interest_amount is null or interest_amount < 0 or interest_amount >= 'Infinity'::numeric
          or topup_amount is null or topup_amount <= 0 or topup_amount >= 'Infinity'::numeric
          or new_amount is null or new_amount <= 0 or new_amount >= 'Infinity'::numeric then
        raise exception 'Top-up amounts are invalid' using errcode = '22023';
      end if;

      select * into previous_pawn
      from public.pawns
      where id = (p_payload->>'pawn_id')::uuid
      for update;

      if not found or previous_pawn.status is distinct from 'active' or previous_pawn.tx_status is distinct from 'active' then
        raise exception 'Pawn is not available for top up' using errcode = 'P0001';
      end if;

      select coalesce(sum(amount), 0) + interest_amount
      into lifetime_interest
      from public.interest_payments
      where pawn_id = previous_pawn.id;

      insert into public.pawns (
        ticket_no, pawn_date, amount, fund_owner, pawn_slip_url, status, tx_status,
        renewed_from_id, renewal_interest, renewal_principal_paid, notes
      ) values (
        p_payload->>'new_ticket_no',
        new_date,
        previous_pawn.amount + topup_amount,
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

      -- The old ticket closes by rollover. Only final interest is settlement income.
      insert into public.redemptions (
        pawn_id, redeem_date, interest_last, interest_total, total_return,
        pawn_slip_url, transfer_slip_url, status
      ) values (
        previous_pawn.id,
        new_date,
        interest_amount,
        lifetime_interest,
        previous_pawn.amount + lifetime_interest,
        nullif(p_payload->>'new_ticket_url', ''),
        transfer_proof,
        'confirmed'
      );

      if transfer_proof is not null then
        insert into public.transfer_slips (pawn_id, direction, slip_url, amount, confirmed_at)
        values (new_pawn_id, 'mom_to_me', transfer_proof, topup_amount, null);
      end if;

      insert into public.notifications (type, message, pawn_id, action_url)
      values ('topup', p_payload->>'notification_message', new_pawn_id,
        (p_payload->>'action_path') || '/' || new_pawn_id::text ||
        '?notify_to=' || replace(p_payload->>'notification_recipients', ',', '%2C'));

      return new_pawn_id;
    end;
    $$;

    revoke all on function public.topup_pawn_atomically(jsonb) from public, anon, authenticated;
    grant execute on function public.topup_pawn_atomically(jsonb) to service_role;
  end if;
end;
$migration$;

notify pgrst, 'reload schema';
