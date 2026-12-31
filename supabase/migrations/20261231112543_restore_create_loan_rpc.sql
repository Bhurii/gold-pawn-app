-- Keep any implementation already installed by an earlier migration.
do $migration$
begin
  if to_regprocedure('public.create_loan_atomically(jsonb)') is null then
    create function public.create_loan_atomically(p_payload jsonb)
    returns uuid
    language plpgsql
    security invoker
    set search_path = public, pg_temp
    as $$
    declare
      new_loan_id uuid;
      principal_amount numeric := (p_payload->>'principal')::numeric;
      loan_interest_rate numeric := (p_payload->>'interest_rate')::numeric;
    begin
      if principal_amount is null or principal_amount <= 0 or principal_amount >= 'Infinity'::numeric then
        raise exception 'Loan principal must be finite and positive' using errcode = '22023';
      end if;
      if loan_interest_rate is null or loan_interest_rate < 0 or loan_interest_rate >= 'Infinity'::numeric then
        raise exception 'Loan interest rate must be finite and non-negative' using errcode = '22023';
      end if;

      insert into public.loans (
        borrower_name, start_date, principal, remaining_principal,
        interest_rate, fund_owner, notes, status
      ) values (
        p_payload->>'borrower_name',
        (p_payload->>'start_date')::date,
        principal_amount,
        principal_amount,
        loan_interest_rate,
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

    revoke all on function public.create_loan_atomically(jsonb) from public, anon, authenticated;
    grant execute on function public.create_loan_atomically(jsonb) to service_role;
  end if;
end;
$migration$;

notify pgrst, 'reload schema';
