import { createHmac } from 'node:crypto';
import {STORE_ID,brPhone,emailAddress,normalizeEntity,nuvemApi,sha} from './ingestion.mjs';
const MIN=60000, DAY=86400000;
const ACTIVE_PAYMENT=new Set(['paid','authorized','partially_paid']);
export function liveEnabled(env=process.env) {
  return env.VITAL_RM_MODE==='live' && env.VITAL_RM_SEND_ENABLED==='true' &&
    env.VITAL_PAYMENT_RECOVERY_ENABLED!=='true' && env.VITAL_RM_INGEST_ENABLED==='true';
}
export function sendWindow(now=new Date()) {
  const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'}).format(now));
  return hour>=8&&hour<21;
}
export function destinationFor(contact,channel) {
  return channel==='email'?emailAddress(contact?.email):brPhone(contact?.phone);
}
export function destinationHash(channel,destination,env=process.env) {
  if(!env.VITAL_RM_IDENTITY_SECRET)return null;
  return createHmac('sha256',env.VITAL_RM_IDENTITY_SECRET).update(channel+':'+destination).digest('hex');
}
export function couponPayload(jobId,now=new Date()) {
  if(!/^[a-f0-9-]{36}$/i.test(jobId))throw new Error('invalid_job');
  const end=new Date(now.getTime()+48*60*MIN);
  return {code:'VITAL'+sha(jobId).slice(0,16).toUpperCase(),type:'percentage',value:5,
    max_uses:1,includes_shipping:false,combines_with_other_discounts:false,
    start_date:now.toISOString(),end_date:end.toISOString()};
}
export function eligible(rule,entity,now=new Date()) {
  const s=entity?.snapshot;
  if(!s || !entity.contact_id || !Number.isFinite(now.getTime()))return false;
  const created=Date.parse(s.created_at), first=Date.parse(entity.first_seen_at), paid=Date.parse(s.paid_at);
  let anchor;
  if(rule.trigger==='cart_abandoned') {
    // Storefront SDK is not integrated yet; no invented cart identity or abandonment signal.
    if(entity.entity_type!=='cart'||!s.abandoned_at||s.completed_at||!s.recovery_url)return false;
    anchor=Date.parse(s.abandoned_at);
  }else if(rule.trigger==='checkout_abandoned'){
    if(entity.entity_type!=='checkout'||s.completed_at||!s.recovery_url)return false;
    // Delay measured from first confirmed visibility, not a fabricated abandonment time.
    if(now.getTime()-created>DAY*3)return false;
    anchor=first;
  }else if(rule.trigger==='payment_pending'){
    if(entity.entity_type!=='order'||s.status!=='open'||s.payment_status!=='pending'||!s.pending_method)return false;
    // Do not guess a PIX/boleto due date. Requires verified provider expiry.
    const expiry=Date.parse(s.payment_expires_at);
    if(!Number.isFinite(expiry)||expiry<=now.getTime())return false;
    anchor=expiry-rule.wait_minutes*MIN;
    return now.getTime()>=anchor && now.getTime()-anchor<=rule.max_age_minutes*MIN;
  }else if(rule.trigger==='card_declined'){
    // candidate is NOT sufficient: explicit provider-confirmed reason required.
    if(entity.entity_type!=='order'||s.status!=='open'||s.payment_status!=='voided'||s.payment_failure!=='card_declined_confirmed')return false;
    anchor=Date.parse(s.source_updated_at);
  }else if(['post_purchase','repurchase','reactivation'].includes(rule.trigger)){
    if(entity.entity_type!=='order'||s.status==='cancelled'||s.payment_status!=='paid')return false;
    anchor=paid;
  }else return false;
  const age=now.getTime()-anchor;
  return Number.isFinite(created)&&Number.isFinite(anchor)&&age>=rule.wait_minutes*MIN&&age<=(rule.wait_minutes+rule.max_age_minutes)*MIN;
}
async function checked(query) {
  const result=await query;if(result.error)throw new Error('db_unavailable');return result.data;
}
export async function latestEligible({api,rule,entity,contact,now=new Date()}) {
  // No storefront integration or verified current cart lookup yet.
  if(entity.entity_type==='cart')return false;
  const resource=entity.entity_type==='order'?'orders':'checkouts';
  const exact=await api(resource+'/'+entity.entity_id,resource==='orders'?{aggregates:'transactions'}:{});
  const fresh=normalizeEntity(entity.entity_type,Array.isArray(exact)?exact[0]:exact);
  const candidate={...entity,snapshot:fresh.snapshot};
  if(!eligible(rule,candidate,now))return false;
  const dest=destinationFor(contact,rule.channel);
  if(!dest||destinationFor(fresh.contact,rule.channel)!==dest)return false;
  if(rule.trigger==='checkout_abandoned'||rule.trigger==='repurchase'||rule.trigger==='reactivation') {
    // Customer ID is preferred; guest email search is additionally checked. If no reliable lookup, fail closed.
    const query=fresh.contact.customer_id?{customer_ids:fresh.contact.customer_id}:fresh.contact.email?{q:fresh.contact.email}:null;
    if(!query)return false;
    const sourceDate=entity.snapshot.created_at;
    const orders=await api('orders',{...query,created_at_min:sourceDate,per_page:100,page:1});
    if(!Array.isArray(orders)||orders.length>=100)return false;
    for(const order of orders) {
      if(String(order.id)===entity.entity_id&&entity.entity_type==='order')continue;
      const p=normalizeEntity('order',order);
      const sameToken=Boolean(fresh.snapshot.token_hash&&p.snapshot.token_hash===fresh.snapshot.token_hash);
      const sameContact=Boolean((fresh.contact.email&&fresh.contact.email===p.contact.email)||(fresh.contact.customer_id&&fresh.contact.customer_id===p.contact.customer_id)||(fresh.contact.phone&&fresh.contact.phone===p.contact.phone));
      if((sameToken||sameContact)&&p.snapshot.status!=='cancelled'&&
        (ACTIVE_PAYMENT.has(p.snapshot.payment_status)||(rule.trigger==='checkout_abandoned'&&p.snapshot.payment_status==='pending')))return false;
    }
  }
  return true;
}
export async function allowedContact(db,rule,contact,addressHash) {
  if(!addressHash)return false;
  const suppression=await checked(db.from('vital_rm_suppressions').select('reason').eq('channel',rule.channel).eq('address_hash',addressHash).maybeSingle());
  if(suppression)return false;
  const rows=await checked(db.from('vital_rm_consents').select('channel,granted,address_hash').eq('contact_id',contact.id)
    .eq('purpose',rule.category).in('channel',[rule.channel,'all']).order('recorded_at',{ascending:false}).order('id',{ascending:false}).limit(100));
  const consent=(rows||[]).find(x=>x.channel==='all'||x.address_hash===addressHash);
  return consent?.granted===true;
}
async function finalize(db,id,state,extra={}) {
  return checked(db.from('vital_rm_jobs').update({state,updated_at:new Date().toISOString(),...extra}).eq('id',id).eq('state','sending').select('id').single());
}
export async function runWorker({db,api,adapters={},env=process.env,now=new Date(),deadline=Date.now()+45000,previewDisabled=false}) {
  const live=liveEnabled(env);
  const counts={mode:live?'live':'dry_run',eligible:0,sent:0,blocked:0,skipped:0,uncertain:0,simulated:0};
  if(!sendWindow(now))return {...counts,outside_window:true};
  const rules=await checked(db.from('vital_rm_automations').select('*').order('priority'));
  if(live)await checked(db.rpc('vital_rm_apply_receipts'));
  const active=(rules||[]).filter(r=>r.enabled&&r.approved_at||!live&&previewDisabled);
  if(!active.length)return {...counts,reason:'all_disabled'};
  for(const rule of active) {
   if(Date.now()>deadline)return {...counts,incomplete:true};
   const entityType=rule.trigger==='cart_abandoned'?'cart':rule.trigger==='checkout_abandoned'?'checkout':'order';
   let query=db.from('vital_rm_entities').select('*,contact:vital_rm_contacts(*)').not('contact_id','is',null).eq('entity_type',entityType);
   // Filter by the actual trigger's anchor before paging to keep older lifecycle cohorts reachable.
   const anchor=rule.trigger==='checkout_abandoned'?'first_seen_at':
     rule.trigger==='payment_pending'?'snapshot->>payment_expires_at':
     rule.trigger==='card_declined'?'source_updated_at':
     rule.trigger==='cart_abandoned'?'snapshot->>abandoned_at':'snapshot->>paid_at';
   const low=rule.trigger==='payment_pending'?now.getTime():now.getTime()-(rule.wait_minutes+rule.max_age_minutes)*MIN;
   const high=rule.trigger==='payment_pending'?now.getTime()+rule.wait_minutes*MIN:now.getTime()-rule.wait_minutes*MIN;
   query=query.gte(anchor,new Date(low).toISOString()).lte(anchor,new Date(high).toISOString()).order(anchor,{ascending:false}).order('entity_id');
   const entities=await checked(query.limit(1000));
   if((entities||[]).length===1000)counts.incomplete=true;
   for(const entity of entities||[]) {
    if(Date.now()>deadline)return {...counts,incomplete:true};
    if(!eligible(rule,entity,now))continue;
    // A live recovery launch must not retrospectively blast imported abandoned checkouts/orders.
    if(live&&['cart_abandoned','checkout_abandoned','payment_pending','card_declined'].includes(rule.trigger)){
      const start=Date.parse(env.VITAL_RM_START_AT||'');
      if(!Number.isFinite(start)||Date.parse(entity.snapshot.created_at)<start){counts.blocked++;continue;}
    }
    if(live&&['payment_pending','card_declined'].includes(rule.trigger)&&env.VITAL_RM_PAYMENT_DETAILS_VERIFIED!=='true'){counts.blocked++;continue;}
    counts.eligible++;
    const contact=entity.contact,destination=destinationFor(contact,rule.channel),hash=destination&&destinationHash(rule.channel,destination,env);
    if(!destination||!hash||!await allowedContact(db,rule,contact,hash)){counts.blocked++;continue;}
    const previous=await checked(db.from('vital_rm_jobs').select('id').eq('store_id',STORE_ID).eq('automation_id',rule.id).eq('entity_type',entity.entity_type).eq('entity_id',entity.entity_id).maybeSingle());
    if(previous){counts.blocked++;continue;}
    if(!live){counts.simulated++;continue;}  // NEVER claim, create coupon, or call provider in dry-run.
    if(!adapters[rule.channel]){counts.blocked++;continue;}
    // Recheck before reserving; recheck again directly before dispatch.
    if(!await latestEligible({api,rule,entity,contact,now:new Date()})){counts.skipped++;continue;}
    const id=await checked(db.rpc('vital_rm_claim',{p_rule:rule.id,p_contact:contact.id,p_type:entity.entity_type,p_entity:entity.entity_id,p_address_hash:hash}));
    if(!id){counts.blocked++;continue;}
    try {
      if(!sendWindow()||!await allowedContact(db,rule,contact,hash)||!await latestEligible({api,rule,entity,contact})){
        await finalize(db,id,'skipped',{reason:'recheck_ineligible'});counts.skipped++;continue;
      }
      // Adapters own channel-specific safety/approval and idempotency. A crash is
      // intentionally not reclaimed automatically: the claim remains counted.
      const result=await adapters[rule.channel]({db,id,rule,entity,contact,destination,hash,env});
      if(!result?.id){await finalize(db,id,'skipped',{reason:result?.reason||'provider_not_ready'});counts.skipped++;continue;}
      await finalize(db,id,'sent',{provider_id:result.id,accepted_at:new Date().toISOString()});counts.sent++;
    } catch {
      await finalize(db,id,'uncertain',{reason:'dispatch_unconfirmed'});counts.uncertain++;
    }
  }
   }
  return counts;
}
