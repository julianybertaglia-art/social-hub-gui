create table public.vital_rm_automations (
  id text primary key,
  name text not null, trigger text not null check(trigger in ('cart_abandoned','checkout_abandoned','payment_pending','card_declined','post_purchase','repurchase','reactivation')),
  wait_minutes integer not null check(wait_minutes>=0), exit_filter text not null,
  channel text not null check(channel in ('email','whatsapp')),
  category text not null check(category in ('marketing','utility')),
  template_id text not null, enabled boolean not null default false, approved_at timestamptz,
  max_age_minutes integer not null default 10080, priority integer not null default 100,
  coupon boolean not null default false,
  check(not coupon or (trigger='cart_abandoned' and wait_minutes=4320 and channel='email')),
  check(not enabled or approved_at is not null)
);
create table public.vital_rm_consents (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.vital_rm_contacts(id) on delete cascade,
  channel text not null check(channel in ('email','whatsapp','all')),
  purpose text not null check(purpose in ('marketing','utility')),
  granted boolean not null, address_hash text,
  source text not null, recorded_at timestamptz not null default now(),
  evidence text
);
create index vital_rm_consent_latest on public.vital_rm_consents(contact_id,channel,purpose,recorded_at desc);
create table public.vital_rm_suppressions (
  channel text not null check(channel in ('email','whatsapp')),
  address_hash text not null, reason text not null, created_at timestamptz not null default now(),
  primary key(channel,address_hash)
);
create table public.vital_rm_jobs (
  id uuid primary key default gen_random_uuid(),
  automation_id text not null references public.vital_rm_automations(id),
  contact_id uuid references public.vital_rm_contacts(id) on delete set null,
  store_id text not null default '7938728' check(store_id='7938728'),
  entity_type text not null, entity_id text not null,
  channel text not null, category text not null, address_hash text not null,
  state text not null check(state in ('sending','sent','skipped','uncertain')),
  provider_id text, reason text, coupon_code text, coupon_id text, coupon_expires_at timestamptz,
  accepted_at timestamptz, delivered_at timestamptz, opened_at timestamptz, clicked_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(store_id,entity_type,entity_id,automation_id)
);
create unique index vital_rm_provider_id on public.vital_rm_jobs(channel,provider_id) where provider_id is not null;
create index vital_rm_contact_history on public.vital_rm_jobs(contact_id,created_at desc);
do $$ declare t text; begin
  foreach t in array array['vital_rm_automations','vital_rm_consents','vital_rm_suppressions','vital_rm_jobs'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select, insert, update, delete on public.%I to service_role',t);
  end loop;
end $$;
-- Atomically enforce caps across BOTH channels before calling any provider.
-- In-flight and uncertain jobs count, to avoid retrying an ambiguous send.
create or replace function public.vital_rm_claim(p_rule text,p_contact uuid,p_type text,p_entity text,p_address_hash text)
returns uuid language plpgsql set search_path=public as $$
declare
  rule public.vital_rm_automations%rowtype; jid uuid; accepted boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_contact::text,0));
  select * into rule from public.vital_rm_automations where id=p_rule and enabled and approved_at is not null;
  if not found then return null; end if;
  if extract(hour from now() at time zone 'America/Sao_Paulo') not between 8 and 20 then return null; end if;
  if not exists(select 1 from public.vital_rm_entities where store_id='7938728' and entity_type=p_type and entity_id=p_entity and contact_id=p_contact) then return null; end if;
  if exists(select 1 from public.vital_rm_suppressions where channel=rule.channel and address_hash=p_address_hash) then return null; end if;
  -- Require recorded affirmative permission for all automated sends (conservative).
  select granted into accepted from public.vital_rm_consents
    where contact_id=p_contact and channel in (rule.channel,'all') and purpose=rule.category
      and (channel='all' or address_hash=p_address_hash)
    order by recorded_at desc,id desc limit 1;
  if not coalesce(accepted,false) then return null; end if;
  if rule.category='marketing' and (
    exists(select 1 from public.vital_rm_jobs where contact_id=p_contact and category='marketing'
      and state in ('sending','sent','uncertain') and created_at>now()-interval '24 hours')
    or (select count(*) from public.vital_rm_jobs where contact_id=p_contact and category='marketing'
      and state in ('sending','sent','uncertain') and created_at>now()-interval '7 days')>=3
  ) then return null; end if;
  insert into public.vital_rm_jobs(automation_id,contact_id,entity_type,entity_id,channel,category,address_hash,state)
    values(rule.id,p_contact,p_type,p_entity,rule.channel,rule.category,p_address_hash,'sending')
    on conflict(store_id,entity_type,entity_id,automation_id) do nothing returning id into jid;
  return jid;
end $$;
revoke all on function public.vital_rm_claim(text,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.vital_rm_claim(text,uuid,text,text,text) to service_role;
