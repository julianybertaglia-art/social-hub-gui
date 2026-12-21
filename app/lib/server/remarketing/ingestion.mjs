import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { recoveryUrl } from '../vital-payment-recovery.mjs';

export const STORE_ID = '7938728';
export const ORDER_EVENTS = ['order/created','order/paid','order/pending','order/voided','order/updated','order/cancelled'];
const EVENTS = new Set([...ORDER_EVENTS,'checkout/created','checkout/updated']);
export const sha = value => createHash('sha256').update(String(value)).digest('hex');
export const validId = value => /^\d{1,20}$/.test(String(value ?? ''));
export const iso = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
export function secureEqual(a,b) {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length > 0 && x.length === y.length && timingSafeEqual(x,y);
}
export function signed(raw,header,secret) {
  return Boolean(secret && /^[a-f0-9]{64}$/i.test(header || '') &&
    secureEqual(createHmac('sha256',secret).update(raw).digest('hex'),header.toLowerCase()));
}
export function cronAuthorized(request,env=process.env) {
  return secureEqual(request.headers.get('authorization'),env.VITAL_REMARKETING_CRON_SECRET ? 'Bearer '+env.VITAL_REMARKETING_CRON_SECRET : '');
}
export function parseEvent(payload) {
  const { event, id, store_id, event_launch_ts, event_id } = payload || {};
  if (String(store_id) !== STORE_ID || !EVENTS.has(event) || !validId(id)) return null;
  // id is the RESOURCE id, not a unique delivery id. Use the signed event id or launch timestamp.
  // No timestamp/id: persist independently; snapshot reconciliation remains idempotent.
  const key = event_id ? sha(STORE_ID+':'+event+':'+id+':'+event_id)
    : event_launch_ts ? sha(STORE_ID+':'+event+':'+id+':'+event_launch_ts) : randomUUID();
  return { store_id:STORE_ID,event_key:key,event_name:event,entity_type:event.startsWith('order/')?'order':'checkout',entity_id:String(id) };
}
export function brPhone(input) {
  const raw=String(input || '').trim();
  if (!raw || !/^[+\d\s().-]+$/.test(raw)) return null;
  let digits=raw.replace(/\D/g,'');
  if (raw.startsWith('+') && !digits.startsWith('55')) return null;
  if (digits.length===12 || digits.length===13) {
    if (!digits.startsWith('55')) return null;
    digits=digits.slice(2);
  }
  if (!/^[1-9]\d(?:[2-5]\d{7}|9\d{8})$/.test(digits)) return null;
  return '+55'+digits;
}
export function emailAddress(input) {
  const x=String(input||'').trim().toLowerCase();
  return x.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x) ? x : null;
}
export function paymentInfo(order) {
  const transactions=Array.isArray(order?.transactions)?order.transactions:[];
  const method=String(order?.payment_details?.method || '').toLowerCase();
  const methods=transactions.map(t=>String(t?.payment_method?.type||'').toLowerCase());
  const card=method==='credit_card' || methods.includes('credit_card');
  const pending=['pix','boleto','bank_slip'].includes(method) || methods.some(x=>['pix','boleto','bank_slip'].includes(x));
  const failedCard=transactions.some(t=>t?.payment_method?.type==='credit_card' && t.status==='failed');
  // A failed card transaction is not proof of an antifraud decision. No generic voided => declined mapping.
  const rejected=transactions.some(t=>t?.payment_method?.type==='credit_card'&&t.status==='failed'&&
    /^card_rejected(?:_[a-z_]+)?$/.test(String(t.failure_code||''))&&
    !['card_rejected_duplicated_payment','card_rejected_max_attemps','card_rejected_fraud_high_risk','card_rejected_deny_list'].includes(t.failure_code));
  const failure=order?.payment_status==='voided'&&card&&failedCard?(rejected?'card_declined_confirmed':'card_failure_candidate'):null;
  const expiries=transactions.filter(t=>t?.status==='pending'&&['pix','boleto','bank_slip'].includes(t?.payment_method?.type))
    .map(t=>iso(t?.info?.external_resource_expires_at)).filter(Boolean).sort();
  return {method:method||methods[0]||null, pending_method:pending, failure, expires_at:expiries[0]||null};
}
export function normalizeEntity(type,entity) {
  if (!['order','checkout'].includes(type) || !validId(entity?.id)) throw new Error('invalid_entity');
  if (entity.store_id != null && String(entity.store_id)!==STORE_ID) throw new Error('wrong_store');
  const created=iso(entity.created_at), updated=iso(entity.updated_at)||created;
  if (!created || !updated) throw new Error('invalid_dates');
  const email=emailAddress(entity.contact_email||entity.customer?.email);
  const phone=brPhone(entity.contact_phone||entity.customer?.phone);
  const customerId=validId(entity.customer?.id)?String(entity.customer.id):null;
  const amount=Number(entity.total);
  const payment=type==='order'?paymentInfo(entity):{};
  // Deliberate allowlist: never retain CPF, street addresses, card data, raw transaction payloads.
  const snapshot={
    entity_type:type,entity_id:String(entity.id),created_at:created,source_updated_at:updated,
    token_hash:entity.token?sha(entity.token):null,status:String(entity.status||'').slice(0,50),
    payment_status:String(entity.payment_status||'').slice(0,50),
    payment_method:payment.method||null,pending_method:payment.pending_method||false,
    payment_failure:payment.failure||null,payment_expires_at:payment.expires_at||null,
    paid_at:iso(entity.paid_at),completed_at:iso(entity.completed_at),
    order_number:validId(entity.number)?String(entity.number):null,
    total:Number.isFinite(amount)&&amount>=0?amount:null,currency:String(entity.currency||'BRL').slice(0,3),
    recovery_url:recoveryUrl(entity,type==='checkout'?'checkout':'payment')||null,
    product_ids:(Array.isArray(entity.products)?entity.products:[]).map(p=>p.product_id).filter(validId).map(String).slice(0,100),
    utm_source:typeof entity.utm_source==='string'?entity.utm_source.slice(0,100):null,
    utm_campaign:typeof entity.utm_campaign==='string'?entity.utm_campaign.slice(0,100):null
  };
  return {snapshot,contact:{email,phone,customer_id:customerId,name:String(entity.contact_name||entity.customer?.name||'').trim().slice(0,100)||null}};
}
export function nuvemApi({env=process.env,fetcher=fetch}={}) {
  if (env.NUVEMSHOP_VITAL_STORE_ID!==STORE_ID || !env.NUVEMSHOP_VITAL_ACCESS_TOKEN) throw new Error('store_not_ready');
  return async (path,query={})=>{
    if (!/^(orders|checkouts|coupons)(\/\d+)?$/.test(path)) throw new Error('bad_resource');
    const url=new URL('https://api.nuvemshop.com.br/2025-03/'+STORE_ID+'/'+path);
    for(const [k,v] of Object.entries(query)) url.searchParams.set(k,String(v));
    const res=await fetcher(url,{headers:{Authorization:'Bearer '+env.NUVEMSHOP_VITAL_ACCESS_TOKEN,'User-Agent':env.NUVEMSHOP_VITAL_USER_AGENT||'TidePlace Vital CRM',Accept:'application/json'},cache:'no-store',signal:AbortSignal.timeout(8000)});
    if(!res.ok) throw Object.assign(new Error('nuvemshop_http'),{status:res.status});
    return res.json();
  };
}
export async function persistSnapshot(db,type,entity) {
  const normalized=normalizeEntity(type,entity);
  const result=await db.rpc('vital_rm_ingest_snapshot',{p_snapshot:normalized.snapshot,p_contact:normalized.contact});
  if(result.error) throw new Error('snapshot_persist_failed');
}
export async function enqueueEvent(db,event) {
  const result=await db.from('vital_rm_events').upsert(event,{onConflict:'store_id,event_key',ignoreDuplicates:true});
  if(result.error) throw new Error('event_persist_failed');
}
export async function syncBatch({db,api,now=new Date(),deadline=Date.now()+45000}) {
  const counts={events:0,orders:0,checkouts:0,errors:0};
  const pending=await db.from('vital_rm_events').select('event_key,entity_type,entity_id,attempts').eq('store_id',STORE_ID).eq('state','pending').order('received_at').limit(10);
  if(pending.error) throw new Error('event_read_failed');
  for(const e of pending.data||[]) {
    if(Date.now()>deadline) return {...counts,incomplete:true};
    try {
      const path=e.entity_type==='order'?'orders':'checkouts';
      const item=await api(path+'/'+e.entity_id,e.entity_type==='order'?{aggregates:'transactions'}:{});
      await persistSnapshot(db,e.entity_type,Array.isArray(item)?item[0]:item);
      const done=await db.from('vital_rm_events').update({state:'processed',processed_at:now.toISOString()}).eq('store_id',STORE_ID).eq('event_key',e.event_key);
      if(done.error) throw new Error('event_update_failed');
      counts.events++;
    } catch {
      counts.errors++;
      const attempts=e.attempts+1;
      await db.from('vital_rm_events').update({attempts,state:attempts>=8?'needs_review':'pending'}).eq('store_id',STORE_ID).eq('event_key',e.event_key).eq('state','pending');
    }
  }
  // Full pagination across consecutive cron calls. Orders use a frozen update window;
  // checkouts lack updated_at_min and are re-scanned, not assumed to be instant.
  for(const type of ['order','checkout']) {
    if(Date.now()>deadline) return {...counts,incomplete:true};
    const resource=type==='order'?'orders':'checkouts';
    const cursor=await db.from('vital_rm_sync').select('*').eq('store_id',STORE_ID).eq('resource',resource).maybeSingle();
    if(cursor.error) throw new Error('cursor_read_failed');
    const page=cursor.data?.page||1;
    const since=cursor.data?.since_at||new Date(now.getTime()-100*86400000).toISOString();
    const until=cursor.data?.until_at||now.toISOString();
    const query={page,per_page:50,...(type==='order'?{updated_at_min:since,updated_at_max:until,aggregates:'transactions'}:{created_at_max:until})};
    let records;
    try { records=await api(resource,query); }
    catch { counts.errors++; continue; }
    if(!Array.isArray(records)) throw new Error('invalid_list');
    for(const item of records) {
      if(Date.now()>deadline) return {...counts,incomplete:true};
      await persistSnapshot(db,type,item); counts[resource]++;
    }
    const complete=records.length<50;
    const save=await db.from('vital_rm_sync').upsert({store_id:STORE_ID,resource,page:complete?1:page+1,
      since_at:type==='order'&&complete?new Date(Date.parse(until)-300000).toISOString():since,
      until_at:complete?null:until},{onConflict:'store_id,resource'});
    if(save.error) throw new Error('cursor_update_failed');
  }
  return counts;
}
