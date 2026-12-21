create table public.vital_rm_attributions (
  order_id text primary key, job_id uuid not null references public.vital_rm_jobs(id) on delete cascade,
  automation_id text not null references public.vital_rm_automations(id), method text not null check(method in ('order','checkout_token','utm')),
  paid_at timestamptz not null, revenue numeric not null check(revenue>=0), currency text not null,
  created_at timestamptz not null default now()
);
alter table public.vital_rm_attributions enable row level security;
revoke all on public.vital_rm_attributions from public, anon, authenticated;
grant select,insert,update,delete on public.vital_rm_attributions to service_role;
-- Reconcile only unique orders with verifiable identifiers, not merely the same
-- customer. Last accepted qualifying touch wins. Exclude refunded/cancelled orders.
create or replace function public.vital_rm_reconcile()
returns void language plpgsql set search_path=public as $$
begin
  delete from public.vital_rm_attributions a where exists(
    select 1 from public.vital_rm_entities e where e.entity_type='order' and e.entity_id=a.order_id
      and (e.snapshot->>'payment_status'<>'paid' or e.snapshot->>'status'='cancelled'));
  insert into public.vital_rm_attributions(order_id,job_id,automation_id,method,paid_at,revenue,currency)
  select distinct on (o.entity_id) o.entity_id,j.id,j.automation_id,
    case when j.entity_type='order' and j.entity_id=o.entity_id then 'order'
      when o.snapshot->>'token_hash' is not null and o.snapshot->>'token_hash'=source.snapshot->>'token_hash' then 'checkout_token'
      else 'utm' end,
    (o.snapshot->>'paid_at')::timestamptz,(o.snapshot->>'total')::numeric,o.snapshot->>'currency'
  from public.vital_rm_entities o join public.vital_rm_jobs j on o.contact_id=j.contact_id
    join public.vital_rm_automations a on a.id=j.automation_id
    join public.vital_rm_entities source on source.store_id=j.store_id and source.entity_type=j.entity_type and source.entity_id=j.entity_id
  where o.entity_type='order' and o.snapshot->>'payment_status'='paid' and o.snapshot->>'status'<>'cancelled'
    and o.snapshot->>'paid_at' is not null and o.snapshot->>'total' is not null and o.snapshot->>'currency'='BRL'
    and j.state='sent' and j.accepted_at is not null and j.accepted_at<=(o.snapshot->>'paid_at')::timestamptz
    and (o.snapshot->>'paid_at')::timestamptz<=j.accepted_at+interval '7 days'
    and ((a.trigger in ('payment_pending','card_declined') and j.entity_type='order' and j.entity_id=o.entity_id)
      or (a.trigger in ('checkout_abandoned','cart_abandoned') and o.snapshot->>'token_hash' is not null and o.snapshot->>'token_hash'=source.snapshot->>'token_hash')
      or (o.snapshot->>'utm_source'='tide' and o.snapshot->>'utm_campaign'=j.automation_id))
  order by o.entity_id,j.accepted_at desc,j.id
  on conflict(order_id) do update set job_id=excluded.job_id,automation_id=excluded.automation_id,
    method=excluded.method,paid_at=excluded.paid_at,revenue=excluded.revenue,currency=excluded.currency;
end $$;
revoke all on function public.vital_rm_reconcile() from public, anon, authenticated;
grant execute on function public.vital_rm_reconcile() to service_role;
create or replace function public.vital_rm_metrics()
returns table(automation_id text,sent bigint,delivered bigint,opened bigint,clicked bigint,recovered bigint,revenue numeric,uncertain bigint)
language sql stable set search_path=public as $$
  select a.id,coalesce(j.sent,0),coalesce(j.delivered,0),coalesce(j.opened,0),coalesce(j.clicked,0),
    coalesce(r.recovered,0),coalesce(r.revenue,0),coalesce(j.uncertain,0)
  from public.vital_rm_automations a
  left join lateral (
    select count(*) filter(where state='sent') sent,count(*) filter(where delivered_at is not null) delivered,
      count(*) filter(where opened_at is not null) opened,count(*) filter(where clicked_at is not null) clicked,
      count(*) filter(where state in ('uncertain','sending')) uncertain
    from public.vital_rm_jobs where vital_rm_jobs.automation_id=a.id and created_at>=now()-interval '30 days'
  ) j on true
  left join lateral (
    select count(*) recovered,sum(vital_rm_attributions.revenue) revenue
    from public.vital_rm_attributions where vital_rm_attributions.automation_id=a.id and paid_at>=now()-interval '30 days'
  ) r on true;
$$;
revoke all on function public.vital_rm_metrics() from public, anon, authenticated;
grant execute on function public.vital_rm_metrics() to service_role;
-- Rolling minimum retention needed for 90-day reactivation. Suppression hashes
-- persist (no raw destination); avoid recontacting opted-out people.
create or replace function public.vital_rm_purge()
returns void language plpgsql set search_path=public as $$
begin
  delete from public.vital_rm_events where received_at<now()-interval '30 days';
  delete from public.vital_rm_jobs where created_at<now()-interval '120 days' and state not in ('sending','uncertain');
  delete from public.vital_rm_entities where created_at<now()-interval '120 days';
  delete from public.vital_rm_contacts c where updated_at<now()-interval '120 days'
    and not exists(select 1 from public.vital_rm_entities e where e.contact_id=c.id)
    and not exists(select 1 from public.vital_rm_jobs j where j.contact_id=c.id and j.state in ('sending','uncertain'));
end $$;
revoke all on function public.vital_rm_purge() from public, anon, authenticated;
grant execute on function public.vital_rm_purge() to service_role;
create table public.vital_rm_provider_events (
  channel text not null check(channel in ('email','whatsapp')),
  provider_id text not null, kind text not null check(kind in ('delivered','opened','clicked','bounce','complaint','suppressed')),
  happened_at timestamptz not null, received_at timestamptz not null default now(),
  primary key(channel,provider_id,kind)
);
alter table public.vital_rm_provider_events enable row level security;
revoke all on public.vital_rm_provider_events from public, anon, authenticated;
grant select,insert,update,delete on public.vital_rm_provider_events to service_role;
create or replace function public.vital_rm_apply_receipts()
returns void language plpgsql set search_path=public as $$
begin
  update public.vital_rm_jobs j set
    delivered_at=coalesce(j.delivered_at,e.delivered_at),
    opened_at=coalesce(j.opened_at,e.opened_at),
    clicked_at=coalesce(j.clicked_at,e.clicked_at)
  from (
    select channel,provider_id,min(happened_at) filter(where kind='delivered') delivered_at,
      min(happened_at) filter(where kind='opened') opened_at,min(happened_at) filter(where kind='clicked') clicked_at
    from public.vital_rm_provider_events group by channel,provider_id
  ) e where j.channel=e.channel and j.provider_id=e.provider_id;
  insert into public.vital_rm_suppressions(channel,address_hash,reason)
    select distinct on (j.channel,j.address_hash) j.channel,j.address_hash,'provider_'||e.kind
    from public.vital_rm_jobs j join public.vital_rm_provider_events e on j.channel=e.channel and j.provider_id=e.provider_id
    where e.kind in ('bounce','complaint','suppressed') order by j.channel,j.address_hash,e.happened_at desc
    on conflict(channel,address_hash) do nothing;
  delete from public.vital_rm_provider_events where received_at<now()-interval '30 days';
end $$;
revoke all on function public.vital_rm_apply_receipts() from public, anon, authenticated;
grant execute on function public.vital_rm_apply_receipts() to service_role;
