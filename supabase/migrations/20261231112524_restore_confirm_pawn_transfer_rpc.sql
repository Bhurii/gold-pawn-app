-- Keep any implementation already installed by an earlier migration.
do $migration$
begin
  if to_regprocedure('public.confirm_pawn_transfer_atomically(jsonb)') is null then
    create function public.confirm_pawn_transfer_atomically(p_payload jsonb)
    returns void
    language plpgsql
    security invoker
    set search_path = public, pg_temp
    as $$
    declare
      current_pawn public.pawns%rowtype;
      transfer_action text := p_payload->>'action';
      transfer_amount numeric;
      transfer_proof text := nullif(btrim(p_payload->>'slip_url'), '');
      transfer_direction text := p_payload->>'direction';
      saved_proof public.transfer_slips%rowtype;
    begin
      if transfer_action is null or transfer_action not in ('confirm_transfer', 'bypass_cash', 'bypass_prepaid') then
        raise exception 'Unsupported transfer action' using errcode = '22023';
      end if;

      select * into current_pawn
      from public.pawns
      where id = (p_payload->>'pawn_id')::uuid
        and status = 'active'
        and tx_status = 'pending_transfer'
      for update;

      if not found then
        raise exception 'Pawn is not awaiting transfer confirmation' using errcode = 'P0001';
      end if;

      if transfer_action = 'confirm_transfer' then
        transfer_amount := (p_payload->>'amount')::numeric;
        if transfer_amount is null or transfer_amount < 0 or transfer_amount >= 'Infinity'::numeric then
          raise exception 'Transfer amount must be finite and non-negative' using errcode = '22023';
        end if;
        if transfer_proof is null or transfer_direction is null
            or transfer_direction not in ('mom_to_me', 'me_to_mom') then
          raise exception 'Transfer slip and direction are required' using errcode = '22023';
        end if;

        if current_pawn.renewed_from_id is not null and current_pawn.renewal_principal_paid < 0 then
          if transfer_amount <> -current_pawn.renewal_principal_paid or transfer_direction <> 'mom_to_me' then
            raise exception 'Confirm only the additional top-up principal' using errcode = '22023';
          end if;

          select * into saved_proof
          from public.transfer_slips
          where pawn_id = current_pawn.id
          order by id
          limit 1
          for update;

          if found and (
              saved_proof.amount is distinct from transfer_amount
              or saved_proof.direction is distinct from transfer_direction
              or saved_proof.slip_url is distinct from transfer_proof
              or exists (select 1 from public.transfer_slips where pawn_id = current_pawn.id and id <> saved_proof.id)
          ) then
            raise exception 'Top-up transfer proof must match the existing record' using errcode = '22023';
          end if;
        end if;

        if saved_proof.id is not null then
          update public.transfer_slips
          set confirmed_at = now()
          where id = saved_proof.id and confirmed_at is null;
        else
          insert into public.transfer_slips (pawn_id, direction, slip_url, amount, confirmed_at)
          values (current_pawn.id, transfer_direction, transfer_proof, transfer_amount, now());
        end if;
      end if;

      update public.pawns set tx_status = 'active' where id = current_pawn.id;

      insert into public.notifications (type, message, pawn_id, action_url)
      values (
        case when transfer_action = 'confirm_transfer' then 'transfer_confirmed' else transfer_action end,
        p_payload->>'notification_message',
        current_pawn.id,
        p_payload->>'action_url'
      );
    end;
    $$;

    revoke all on function public.confirm_pawn_transfer_atomically(jsonb) from public, anon, authenticated;
    grant execute on function public.confirm_pawn_transfer_atomically(jsonb) to service_role;
  end if;
end;
$migration$;

notify pgrst, 'reload schema';
