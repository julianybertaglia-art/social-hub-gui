-- Vital-only, server-side ingestion. No browser role may read these tables.
create table public.vital_rm_contacts (
  id uuid primary key default gen_random_uuid(),
  store_id text not null default '7938728' check(store_id='7938728'),
  email text, phone text, customer_id text, name text,
  updated_at timestamptz not null default now(),
  unique(store_id,email), unique(store_id,phone), unique(store_id,customer_id)
);
create table public.vital_rm_entities (
  store_id text not null default '7938728' check(store_id='7938728'),
  entity_type text not null check(entity_type in ('order','checkout','cart')),
  entity_id text not null, contact_id uuid references public.vital_rm_contacts(id) on delete set null,
  source_updated_at timestamptz not null, created_at timestamptz not null,
  first_seen_at timestamptz not null default now(), snapshot jsonb not null,
  primary key(store_id,entity_type,entity_id)
);
create index vital_rm_entity_contact on public.vital_rm_entities(contact_id,created_at desc);
create index vital_rm_entity_token on public.vital_rm_entities(store_id,(snapshot->>'token_hash'));
create table public.vital_rm_events (
  store_id text not null check(store_id='7938728'), event_key text not null,
  event_name text not null, entity_type text not null, entity_id text not null,
  state text not null default 'pending' check(state in ('pending','processed','needs_review')),
  attempts int not null default 0, received_at timestamptz not null default now(), processed_at timestamptz,
  primary key(store_id,event_key)
);
create index vital_rm_events_pending on public.vital_rm_events(state,received_at);
create table public.vital_rm_sync (
  store_id text not null check(store_id='7938728'), resource text not null,
  page int not null default 1, since_at timestamptz, until_at timestamptz,
  primary key(store_id,resource)
);
do $$ declare t text; begin
  foreach t in array array['vital_rm_contacts','vital_rm_entities','vital_rm_events','vital_rm_sync'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select, insert, update, delete on public.%I to service_role',t);
  end loop;
end $$;
-- A transaction serializes contact resolution; ambiguous identities are quarantined
-- by leaving the entity unlinked, not merged or messaged.
create or replace function public.vital_rm_ingest_snapshot(p_snapshot jsonb,p_contact jsonb)
returns void language plpgsql set search_path=public as $$
declare
  ids uuid[]; cid uuid;
  em text:=nullif(p_contact->>'email',''); ph text:=nullif(p_contact->>'phone','');
  cust text:=nullif(p_contact->>'customer_id','');
begin
  perform pg_advisory_xact_lock(hashtext('vital_rm_ingest_7938728'));
  if exists(select 1 from public.vital_rm_entities where store_id='7938728'
    and entity_type=p_snapshot->>'entity_type' and entity_id=p_snapshot->>'entity_id'
    and source_updated_at>(p_snapshot->>'source_updated_at')::timestamptz) then return; end if;
  select array_agg(id) into ids from public.vital_rm_contacts where store_id='7938728'
    and (email=em or phone=ph or customer_id=cust);
  if coalesce(cardinality(ids),0)=1 then
    cid:=ids[1];
    -- Do not silently overwrite an existing distinct identity.
    if exists(select 1 from public.vital_rm_contacts where id=cid and
      ((customer_id is not null and cust is not null and customer_id<>cust)
        or (email is not null and em is not null and email<>em)
        or (phone is not null and ph is not null and phone<>ph))) then
      cid:=null;
    else
      update public.vital_rm_contacts set email=coalesce(email,em),phone=coalesce(phone,ph),
        customer_id=coalesce(customer_id,cust),name=coalesce(nullif(p_contact->>'name',''),name),updated_at=now() where id=cid;
    end if;
  elsif coalesce(cardinality(ids),0)=0 and (em is not null or ph is not null) then
    insert into public.vital_rm_contacts(email,phone,customer_id,name)
      values(em,ph,cust,p_contact->>'name') returning id into cid;
  end if;
  insert into public.vital_rm_entities(entity_type,entity_id,contact_id,created_at,source_updated_at,snapshot)
    values(p_snapshot->>'entity_type',p_snapshot->>'entity_id',cid,(p_snapshot->>'created_at')::timestamptz,
      (p_snapshot->>'source_updated_at')::timestamptz,p_snapshot)
  on conflict(store_id,entity_type,entity_id) do update set
    contact_id=excluded.contact_id,source_updated_at=excluded.source_updated_at,snapshot=excluded.snapshot
    where public.vital_rm_entities.source_updated_at<=excluded.source_updated_at;
end $$;
revoke all on function public.vital_rm_ingest_snapshot(jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.vital_rm_ingest_snapshot(jsonb,jsonb) to service_role;
