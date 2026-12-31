-- Keep any implementation already installed by an earlier migration.
do $migration$
begin
  if to_regprocedure('public.record_other_income_atomically(jsonb)') is null then
    create function public.record_other_income_atomically(p_payload jsonb)
    returns void
    language plpgsql
    security invoker
    set search_path = public, pg_temp
    as $$
    declare
      income_amount numeric := (p_payload->>'amount')::numeric;
    begin
      if income_amount is null or income_amount <= 0 or income_amount >= 'Infinity'::numeric then
        raise exception 'Income amount must be finite and positive' using errcode = '22023';
      end if;

      insert into public.other_income (income_date, amount, source, note)
      values (
        (p_payload->>'income_date')::date,
        income_amount,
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

    revoke all on function public.record_other_income_atomically(jsonb) from public, anon, authenticated;
    grant execute on function public.record_other_income_atomically(jsonb) to service_role;
  end if;
end;
$migration$;

notify pgrst, 'reload schema';
