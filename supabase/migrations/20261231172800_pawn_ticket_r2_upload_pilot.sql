-- Durable upload attempts. An entry can outlive its pawn so failed uploads stay traceable.
create table public.pawn_ticket_uploads (
  id uuid primary key,
  pawn_id uuid not null,
  actor_id text not null,
  actor_key text not null check (actor_key in ('tony', 'louise')),
  fund_owner text not null check (fund_owner in ('tony', 'louise', 'phat')),
  previous_reference text,
  object_key text not null unique check (
    object_key ~ '^documents/v1/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$'
  ),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  byte_size integer not null check (byte_size between 1 and 4194304),
  created_at timestamptz not null default now(),
  verified_at timestamptz,
  attached_at timestamptz,
  check (attached_at is null or verified_at is not null)
);

alter table public.pawn_ticket_uploads enable row level security;
revoke all on public.pawn_ticket_uploads from public, anon, authenticated, service_role;
grant select, insert, update (verified_at, attached_at) on public.pawn_ticket_uploads to service_role;

-- Commit the attachment and journal entry together. Legacy writes skip the trigger.
create function public.record_pawn_ticket_upload_attachment()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    raise exception 'Private pawn documents require an authorized upload' using errcode = '23514';
  end if;

  if current_user <> 'service_role' then
    raise exception 'Private document references must be attached by the application' using errcode = '42501';
  end if;

  update public.pawn_ticket_uploads
  set attached_at = statement_timestamp()
  where pawn_id = new.id
    and fund_owner = new.fund_owner
    and object_key = substring(new.pawn_slip_url from 4)
    and previous_reference is not distinct from old.pawn_slip_url
    and verified_at is not null
    and attached_at is null;

  if not found then
    raise exception 'Private document upload does not match the pawn' using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function public.record_pawn_ticket_upload_attachment() from public, anon, authenticated;
grant execute on function public.record_pawn_ticket_upload_attachment() to service_role;

create trigger record_pawn_ticket_upload_attachment
after update of pawn_slip_url on public.pawns
for each row
when (new.pawn_slip_url like 'r2:%' and old.pawn_slip_url is distinct from new.pawn_slip_url)
execute function public.record_pawn_ticket_upload_attachment();

-- A raw database client cannot create a pawn carrying a private key.
create trigger reject_inserted_private_pawn_ticket
before insert on public.pawns
for each row
when (new.pawn_slip_url like 'r2:%')
execute function public.record_pawn_ticket_upload_attachment();
