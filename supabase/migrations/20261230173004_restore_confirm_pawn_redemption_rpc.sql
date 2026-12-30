-- Keep any implementation already installed by an earlier migration.
do $migration$
begin
  if to_regprocedure('public.confirm_pawn_redemption_atomically(jsonb)') is null then
    create function public.confirm_pawn_redemption_atomically(p_payload jsonb)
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

    revoke all on function public.confirm_pawn_redemption_atomically(jsonb) from public, anon, authenticated;
    grant execute on function public.confirm_pawn_redemption_atomically(jsonb) to service_role;
  end if;
end;
$migration$;

notify pgrst, 'reload schema';
