import {brPhone,STORE_ID} from './ingestion.mjs';
import {destinationHash,liveEnabled,allowedContact,sendWindow,latestEligible} from './engine.mjs';
import {utmLink} from './email.mjs';
import {canReplyWithinWindow} from '../../../api/vital-whatsapp/conversations/inbox.mjs';
const GRAPH='https://graph.facebook.com/';
function graphVersion(env){const v=env.META_GRAPH_API_VERSION||'v26.0';if(!/^v\d+\.\d+$/.test(v))throw new Error('invalid_graph_version');return v;}
async function data(query){const r=await query;if(r.error)throw new Error('db_unavailable');return r.data;}
export function isStop(text){return /^(?:sair|parar|stop|cancelar|descadastrar)(?:[.!\s]*)$/i.test(String(text||'').trim());}
export function templateStatus(status) {
  switch(String(status||'').toUpperCase()){
    case 'APPROVED':return 'approved';case 'REJECTED':return 'rejected';
    case 'PAUSED':case 'DISABLED':case 'IN_APPEAL':return 'paused';
    case 'PENDING':case 'IN_REVIEW':return 'submitted';default:return 'draft';
  }
}
export async function vitalConnection(db) {
  const org=await data(db.from('crm_organizations').select('id,owner_user_id').eq('workspace_code','vital-decor').maybeSingle());
  if(!org)return null;
  const connection=await data(db.from('workspace_meta_connections').select('id,owner_user_id,external_account_id,waba_id,access_token')
    .eq('workspace_id','vital-decor').eq('owner_user_id',org.owner_user_id).eq('platform','whatsapp').eq('state','connected').maybeSingle());
  return connection?.access_token&&/^\d{5,40}$/.test(connection.external_account_id)&&/^\d{5,40}$/.test(connection.waba_id)?connection:null;
}
async function metaRequest(connection,path,{env=process.env,fetcher=fetch,method='GET',payload}={}) {
  const response=await fetcher(GRAPH+graphVersion(env)+'/'+path,{method,
    headers:{Authorization:'Bearer '+connection.access_token,'Content-Type':'application/json'},
    ...(payload?{body:JSON.stringify(payload)}:{}),cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error('meta_unavailable');
  const out=await response.json();if(out.error)throw new Error('meta_unavailable');return out;
}
export async function refreshTemplate(db,connection,template,options={}) {
  if(!/^[a-z0-9_]+$/.test(template.name))throw new Error('invalid_template');
  const query=new URLSearchParams({name:template.name,fields:'id,name,status,category,language,components',limit:'100'});
  const result=await metaRequest(connection,connection.waba_id+'/message_templates?'+query,options);
  const found=(result.data||[]).find(t=>t.name===template.name&&t.language===template.language);
  // A template approved under a different category/body is not the approved local message.
  const body=found?.components?.find(c=>c.type==='BODY')?.text;
  const status=found&&String(found.category).toLowerCase()===template.category&&body===template.body?templateStatus(found.status):'draft';
  await data(db.from('vital_rm_wa_templates').update({status,meta_id:found?.id||null,meta_status:found?.status||null,checked_at:new Date().toISOString()}).eq('id',template.id));
  return {...template,status};
}
export function templatePayload(template) {
  const count=(template.body.match(/\{\{\d+\}\}/g)||[]).length;
  const examples=template.example_values;
  if(!count||!Array.isArray(examples)||examples.length!==count)throw new Error('invalid_template_examples');
  return {name:template.name,language:template.language,category:template.category.toUpperCase(),
    components:[{type:'BODY',text:template.body,example:{body_text:[examples]}}]};
}
export async function submitTemplate(db,connection,template,options={}) {
  const env=options.env||process.env;
  if(env.VITAL_RM_WA_TEMPLATE_ADMIN_ENABLED!=='true'||template.status!=='draft')throw new Error('submission_disabled');
  const result=await metaRequest(connection,connection.waba_id+'/message_templates',{...options,method:'POST',payload:templatePayload(template)});
  if(!result.id)throw new Error('submission_unconfirmed');
  await data(db.from('vital_rm_wa_templates').update({status:templateStatus(result.status)==='draft'?'submitted':templateStatus(result.status),meta_id:String(result.id),meta_status:result.status||null,checked_at:new Date().toISOString()}).eq('id',template.id));
}
function cleanParam(value){return String(value||'').replace(/[\r\n\t]/g,' ').replace(/\s+/g,' ').trim().slice(0,1000);}
export function waMessagePayload({to,template,params,windowOpen}) {
  const values=params.map(cleanParam);
  if(values.some(x=>!x)||values.length!==(template.body.match(/\{\{\d+\}\}/g)||[]).length)throw new Error('invalid_template_parameters');
  const common={messaging_product:'whatsapp',recipient_type:'individual',to:to.replace(/^\+/,'')};
  if(windowOpen)return {...common,type:'text',text:{preview_url:false,body:template.body.replace(/\{\{(\d+)\}\}/g,(_,i)=>values[Number(i)-1]||'')}};
  if(template.status!=='approved')throw new Error('template_not_approved');
  return {...common,type:'template',template:{name:template.name,language:{code:template.language},components:[{type:'body',parameters:values.map(text=>({type:'text',text}))}]}};
}
export function whatsappAdapter({api,fetcher=fetch}={}) {
  return async ({db,id,rule,entity,contact,destination,hash,env})=>{
    if(!liveEnabled(env)||env.VITAL_RM_WA_ENABLED!=='true'||!rule.approved_at||!brPhone(destination))return {reason:'whatsapp_not_ready'};
    const connection=await vitalConnection(db);if(!connection)return {reason:'connection_missing'};
    const phone=destination.replace(/^\+/,'');
    const [template,lastInbound,assignment]=await Promise.all([
      data(db.from('vital_rm_wa_templates').select('*').eq('id',rule.template_id).maybeSingle()),
      data(db.from('workspace_meta_messages').select('sent_at').eq('owner_user_id',connection.owner_user_id).eq('connection_id',connection.id).eq('contact_wa_id',phone).eq('direction','inbound').order('sent_at',{ascending:false}).limit(1).maybeSingle()),
      data(db.from('vital_whatsapp_assignments').select('assigned_to,status').eq('connection_id',connection.id).eq('contact_wa_id',phone).maybeSingle())
    ]);
    if(!template||template.category!==rule.category||assignment?.status!=='closed'&&assignment?.assigned_to&&assignment.assigned_to!=='tide')return {reason:'template_or_assignment_blocked'};
    const open=canReplyWithinWindow(lastInbound?.sent_at);
    // For consistency, only approved Meta templates may launch automated campaigns, even when text is allowed.
    const verified=await refreshTemplate(db,connection,template,{env,fetcher});
    if(verified.status!=='approved')return {reason:'template_not_approved'};
    const link=utmLink(['post_purchase','repurchase','reactivation'].includes(rule.trigger)?'https://www.vitaldecor.com.br':entity.snapshot.recovery_url||'https://www.vitaldecor.com.br',rule.id,'whatsapp');
    const name=String(contact.name||'cliente').trim().split(/\s+/)[0];
    const params=template.example_values.length===3?[name,entity.snapshot.order_number||entity.entity_id,link]:[name,link];
    if(!sendWindow()||!await allowedContact(db,rule,contact,hash)||!await latestEligible({api,rule,entity,contact}))return {reason:'final_recheck'};
    const payload=waMessagePayload({to:destination,template:verified,params,windowOpen:open&&canReplyWithinWindow(lastInbound?.sent_at)});
    const result=await metaRequest(connection,connection.external_account_id+'/messages',{env,fetcher,method:'POST',payload});
    const messageId=result.messages?.[0]?.id;if(!messageId)throw new Error('send_unconfirmed');
    // Best effort CRM transcript; the worker ledger remains authoritative.
    await db.from('workspace_meta_messages').upsert({connection_id:connection.id,owner_user_id:connection.owner_user_id,
      meta_message_id:String(messageId),contact_wa_id:phone,direction:'outbound',message_type:payload.type,
      body:verified.body.replace(/\{\{(\d+)\}\}/g,(_,i)=>params[Number(i)-1]||''),status:'sent',sent_at:new Date().toISOString(),
      raw_payload:{source:'vital_remarketing',job:id}},{onConflict:'connection_id,meta_message_id',ignoreDuplicates:true});
    return {id:String(messageId)};
  };
}
export async function recordWhatsAppStop(db,rawPhone,messageId,env=process.env) {
  const phone=brPhone(rawPhone),hash=phone&&destinationHash('whatsapp',phone,env);
  if(!hash)return false;
  await data(db.from('vital_rm_suppressions').upsert({channel:'whatsapp',address_hash:hash,reason:'whatsapp_stop'},{onConflict:'channel,address_hash'}));
  const contact=await data(db.from('vital_rm_contacts').select('id').eq('store_id',STORE_ID).eq('phone',phone).maybeSingle());
  if(contact)await data(db.from('vital_rm_consents').insert([{contact_id:contact.id,channel:'all',purpose:'marketing',granted:false,source:'whatsapp_stop',evidence:String(messageId||'').slice(0,200)},
    {contact_id:contact.id,channel:'all',purpose:'utility',granted:false,source:'whatsapp_stop',evidence:String(messageId||'').slice(0,200)}]));
  return true;
}
export async function recordWhatsAppStatus(db,status) {
  const types={delivered:'delivered',read:'opened'};
  const kind=types[status?.status];if(!kind||!status.id)return;
  const stamp=Number(status.timestamp)*1000;
  await data(db.from('vital_rm_provider_events').upsert({channel:'whatsapp',provider_id:String(status.id),kind,
    happened_at:Number.isFinite(stamp)&&Math.abs(stamp)<8.64e15?new Date(stamp).toISOString():new Date().toISOString()},
    {onConflict:'channel,provider_id,kind',ignoreDuplicates:true}));
  await data(db.rpc('vital_rm_apply_receipts'));
}
export async function sendWhatsAppTest({db,templateId,destination,env=process.env,fetcher=fetch}) {
  if(env.VITAL_RM_TEST_SEND_ENABLED!=='true')throw new Error('test_send_disabled');
  const normalized=brPhone(destination);
  if(!normalized||normalized!==brPhone(env.VITAL_RM_TEST_PHONE))throw new Error('test_destination_not_allowed');
  const connection=await vitalConnection(db);
  const template=await data(db.from('vital_rm_wa_templates').select('*').eq('id',templateId).maybeSingle());
  if(!connection||!template)throw new Error('template_missing');
  const verified=await refreshTemplate(db,connection,template,{env,fetcher});
  if(verified.status!=='approved')throw new Error('template_not_approved');
  const payload=waMessagePayload({to:normalized,template:verified,params:template.example_values,windowOpen:false});
  const result=await metaRequest(connection,connection.external_account_id+'/messages',{env,fetcher,method:'POST',payload});
  if(!result.messages?.[0]?.id)throw new Error('test_not_confirmed');
  return {id:result.messages[0].id};
}
