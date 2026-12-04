create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

do $$
declare
  trigram_schema text;
begin
  select nsp.nspname
  into trigram_schema
  from pg_extension ext
  join pg_namespace nsp on nsp.oid = ext.extnamespace
  where ext.extname = 'pg_trgm';

  if trigram_schema is null then
    raise exception 'pg_trgm extension was not installed';
  end if;

  execute format(
    'create index if not exists pawns_ticket_no_trgm_idx on public.pawns using gin (ticket_no %I.gin_trgm_ops)',
    trigram_schema
  );
end;
$$;
