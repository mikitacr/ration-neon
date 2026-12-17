create table if not exists public.ration_records (
  user_id uuid not null references neon_auth."user" (id) on delete cascade,
  record_id text not null check (record_id ~ '^(product|entry|settings):[a-zA-Z0-9_-]{1,80}$'),
  payload jsonb check (payload is null or (
    jsonb_typeof(payload) = 'object' and pg_column_size(payload) < 32768
  )),
  primary key (user_id, record_id)
);

alter table public.ration_records enable row level security;
revoke all on public.ration_records from public, anonymous, authenticated;
grant select, insert, update on public.ration_records to authenticated;

create policy ration_select_own on public.ration_records
  for select to authenticated using ((select auth.uid()) = user_id);

create policy ration_insert_own on public.ration_records
  for insert to authenticated with check ((select auth.uid()) = user_id);

create policy ration_update_own on public.ration_records
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create schema if not exists ration_private;
revoke all on schema ration_private from public, anonymous, authenticated;
create table if not exists ration_private.imports (
  owner_hash text primary key check (owner_hash ~ '^[0-9a-f]{64}$'),
  records jsonb not null check (jsonb_typeof(records) = 'object')
);

create or replace function public.claim_ration_copy()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  owner uuid := auth.uid();
  verified_hash text;
  snapshot jsonb;
  imported integer;
begin
  select encode(sha256(convert_to(lower(trim(u.email)), 'UTF8')), 'hex')
  into verified_hash
  from neon_auth."user" as u
  where u.id = owner and u."emailVerified";

  if verified_hash is null then
    return 0;
  end if;

  delete from ration_private.imports as i
  where i.owner_hash = verified_hash
  returning i.records into snapshot;

  if snapshot is null then
    return 0;
  end if;

  insert into public.ration_records (user_id, record_id, payload)
  select owner, record.key, nullif(record.value, 'null'::jsonb)
  from jsonb_each(snapshot) as record
  on conflict (user_id, record_id) do nothing;

  get diagnostics imported = row_count;
  return imported;
end;
$$;

revoke all on function public.claim_ration_copy() from public, anonymous;
grant execute on function public.claim_ration_copy() to authenticated;
