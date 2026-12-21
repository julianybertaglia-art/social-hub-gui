import {createHmac} from 'node:crypto';
import {secureEqual,STORE_ID} from './ingestion.mjs';
import {couponPayload,liveEnabled,destinationHash,latestEligible,allowedContact,sendWindow} from './engine.mjs';

const FROM='Vital Decor <atendimento@vitaldecor.com.br>';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function utmLink(value,campaign,channel='email') {
  const url=new URL(value);
  const host=url.hostname.toLowerCase();
  if(url.protocol!=='https:'||url.username||url.password||!(host==='vitaldecor.com.br'||host.endsWith('.vitaldecor.com.br')||host.endsWith('.lojavirtualnuvem.com.br')||host.endsWith('.nuvemshop.com.br')||host.endsWith('.tiendanube.com')))throw new Error('untrusted_link');
  url.searchParams.set('utm_source','tide');url.searchParams.set('utm_medium',channel);url.searchParams.set('utm_campaign',campaign);
  return url.toString();
}
function sign(value,secret) {return createHmac('sha256',secret).update(value).digest('base64url');}
export function unsubscribeToken(hash,env=process.env) {
  if(!/^[a-f0-9]{64}$/.test(hash||'')||!env.VITAL_RM_UNSUBSCRIBE_SECRET)throw new Error('unsubscribe_not_configured');
  return hash+'.'+sign('email:'+hash,env.VITAL_RM_UNSUBSCRIBE_SECRET);
}
export function verifyUnsubscribe(token,env=process.env) {
  if(!env.VITAL_RM_UNSUBSCRIBE_SECRET||typeof token!=='string')return null;
  const [hash,sig,...rest]=token.split('.');
  return !rest.length&&/^[a-f0-9]{64}$/.test(hash||'')&&secureEqual(sig,sign('email:'+hash,env.VITAL_RM_UNSUBSCRIBE_SECRET))?hash:null;
}
export function unsubscribeUrl(hash,env=process.env) {
  const base=new URL(env.VITAL_RM_PUBLIC_BASE_URL||'');
  if(base.protocol!=='https:'||base.username||base.password)throw new Error('unsubscribe_base_invalid');
  const url=new URL('/api/vital-remarketing/unsubscribe',base);
  url.searchParams.set('token',unsubscribeToken(hash,env));return url.toString();
}
export function renderEmail({copy,name,link,unsubscribe,coupon}) {
  if(!copy?.subject||!copy?.body||!copy?.cta||!unsubscribe||!link)throw new Error('copy_not_ready');
  const greeting=name?'Olá, '+String(name).trim().split(/\s+/)[0]+'!':'Olá!';
  const body=String(copy.body).replaceAll('{{coupon}}',coupon||'');
  const paragraphs=body.split('\n').filter(Boolean).map(p=>'<p style="margin:0 0 16px">'+esc(p)+'</p>').join('');
  const html='<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'+
    '<body style="margin:0;background:#f6f3ed;color:#171713;font-family:Arial,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 10px">'+
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff"><tr><td style="background:#191917;color:#e4bb62;font-size:24px;font-weight:bold;padding:24px">Vital Decor</td></tr>'+
    '<tr><td style="padding:24px;line-height:1.6;font-size:16px"><p>'+esc(greeting)+'</p>'+paragraphs+
    '<p style="margin:30px 0"><a style="display:inline-block;background:#d6ae55;color:#151510;text-decoration:none;font-weight:bold;padding:14px 20px;border-radius:5px" href="'+esc(link)+'">'+esc(copy.cta)+'</a></p>'+
    '<p>Equipe Vital Decor 💛</p></td></tr><tr><td style="background:#f6f3ed;color:#555;padding:19px 24px;font-size:12px">Não deseja receber estes e-mails? <a style="color:#333" href="'+esc(unsubscribe)+'">Descadastrar</a>.</td></tr></table></td></tr></table></body></html>';
  return {subject:copy.subject,text:[greeting,body,copy.cta+': '+link,'Equipe Vital Decor 💛','Descadastrar: '+unsubscribe].join('\n\n'),html};
}
export function resendReady(env=process.env) {
  return env.VITAL_RESEND_DOMAIN_VERIFIED==='true'&&env.VITAL_RECOVERY_EMAIL_FROM===FROM&&Boolean(env.RESEND_API_KEY&&env.VITAL_RM_PUBLIC_BASE_URL&&env.VITAL_RM_UNSUBSCRIBE_SECRET&&env.VITAL_RM_RESEND_WEBHOOK_SECRET);
}
export async function resendSend({to,message,unsubscribe,key,env=process.env,fetcher=fetch}) {
  if(!resendReady(env))throw new Error('resend_not_ready');
  const response=await fetcher('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':key},
    body:JSON.stringify({from:FROM,to:[to],...message,reply_to:'atendimento@vitaldecor.com.br',headers:{'List-Unsubscribe':'<'+unsubscribe+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}}),
    signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error('email_unconfirmed');
  const {id}=await response.json();if(!id)throw new Error('email_unconfirmed');return {id:String(id)};
}
async function issueCoupon({db,id,env,fetcher=fetch}) {
  if(!liveEnabled(env)||env.VITAL_RM_COUPONS_ENABLED!=='true'||env.NUVEMSHOP_VITAL_STORE_ID!==STORE_ID||!env.NUVEMSHOP_VITAL_ACCESS_TOKEN)throw new Error('coupons_not_ready');
  const payload=couponPayload(id);
  const response=await fetcher('https://api.nuvemshop.com.br/2025-03/'+STORE_ID+'/coupons',{
    method:'POST',headers:{Authorization:'Bearer '+env.NUVEMSHOP_VITAL_ACCESS_TOKEN,'User-Agent':env.NUVEMSHOP_VITAL_USER_AGENT||'TidePlace Vital CRM','Content-Type':'application/json'},
    body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error('coupon_unconfirmed');
  const coupon=await response.json();
  if(!coupon.id||coupon.code!==payload.code||Number(coupon.max_uses)!==1||Number(coupon.value)!==5)throw new Error('coupon_unconfirmed');
  const result=await db.from('vital_rm_jobs').update({coupon_code:coupon.code,coupon_id:String(coupon.id),coupon_expires_at:payload.end_date}).eq('id',id).eq('state','sending');
  if(result.error)throw new Error('coupon_record_failed');
  return coupon.code;
}
export function emailAdapter({copies,api,fetcher=fetch}={}) {
  return async ({db,id,rule,entity,contact,destination,hash,env})=>{
    if(!liveEnabled(env)||!resendReady(env)||!rule.approved_at||!copies?.[rule.template_id])return {reason:'email_not_ready'};
    const unsub=unsubscribeUrl(hash,env);
    const copy=copies[rule.template_id];
    const link=utmLink(copy.linkTarget==='store'?'https://www.vitaldecor.com.br':entity.snapshot.recovery_url||'https://www.vitaldecor.com.br',rule.id);
    const coupon=rule.coupon?await issueCoupon({db,id,env,fetcher}):null;
    if(!sendWindow()||!await allowedContact(db,rule,contact,hash)||!await latestEligible({api,rule,entity,contact}))return {reason:'final_recheck'};
    const message=renderEmail({copy:copies[rule.template_id],name:contact.name,link,unsubscribe:unsub,coupon});
    return resendSend({to:destination,message,unsubscribe:unsub,key:id,env,fetcher});
  };
}
export function validResendSignature(raw,headers,env=process.env,now=Date.now()) {
  const secret=env.VITAL_RM_RESEND_WEBHOOK_SECRET||'';
  const id=headers.get('svix-id'),timestamp=headers.get('svix-timestamp'),signature=headers.get('svix-signature');
  if(!/^whsec_[A-Za-z0-9+/=]+$/.test(secret)||!id||!/^\d+$/.test(timestamp||'')||!signature||Math.abs(now/1000-Number(timestamp))>300)return false;
  const key=Buffer.from(secret.slice(6),'base64');
  const expected=createHmac('sha256',key).update(id+'.'+timestamp+'.').update(raw).digest('base64');
  return signature.split(' ').some(piece=>piece.startsWith('v1,')&&secureEqual(piece.slice(3),expected));
}
export async function suppressEmail(db,hash,reason) {
  const result=await db.from('vital_rm_suppressions').upsert({channel:'email',address_hash:hash,reason},{onConflict:'channel,address_hash'});
  if(result.error)throw new Error('suppression_failed');
}
export async function applyResendEvent(db,event,env=process.env) {
  const id=event?.data?.email_id;
  if(typeof id!=='string'||id.length>200)return;
  const type=event.type;
  const mapping={'email.delivered':'delivered_at','email.opened':'opened_at','email.clicked':'clicked_at'};
  const stamp=Number.isFinite(Date.parse(event.created_at))?new Date(event.created_at).toISOString():new Date().toISOString();
  if(mapping[type]){
    const result=await db.from('vital_rm_jobs').update({[mapping[type]]:stamp}).eq('channel','email').eq('provider_id',id).is(mapping[type],null);
    if(result.error)throw new Error('metrics_failed');
  }else if(['email.bounced','email.complained','email.suppressed'].includes(type)){
    // Destination from the tracked job; do not suppress unrelated addresses based on unknown IDs.
    const found=await db.from('vital_rm_jobs').select('address_hash').eq('channel','email').eq('provider_id',id).maybeSingle();
    if(found.error)throw new Error('job_lookup_failed');
    if(found.data?.address_hash)await suppressEmail(db,found.data.address_hash,type);
    // Callback may beat the provider receipt update. Retry rather than dropping.
    else throw new Error('job_not_reconciled');
  }
}
