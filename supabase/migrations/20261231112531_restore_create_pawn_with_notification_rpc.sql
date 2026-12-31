-- Keep any implementation already installed by an earlier migration.
do $migration$
begin
  if to_regprocedure('public.create_pawn_with_notification(jsonb)') is null then
    create function public.create_pawn_with_notification(p_payload jsonb)
    returns uuid
    language plpgsql
    security invoker
    set search_path = public, pg_temp
    as $$
    declare
      new_pawn_id uuid;
      pawn_amount numeric := (p_payload->>'amount')::numeric;
    begin
      if pawn_amount is null or pawn_amount <= 0 or pawn_amount >= 'Infinity'::numeric then
        raise exception 'Pawn amount must be finite and positive' using errcode = '22023';
      end if;

      insert into public.pawns (
        ticket_no, pawn_date, amount, fund_owner, pawn_slip_url, status, tx_status
      ) values (
        p_payload->>'ticket_no',
        (p_payload->>'pawn_date')::date,
        pawn_amount,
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

    revoke all on function public.create_pawn_with_notification(jsonb) from public, anon, authenticated;
    grant execute on function public.create_pawn_with_notification(jsonb) to service_role;
  end if;
end;
$migration$;

notify pgrst, 'reload schema';
