import {randomUUID} from 'node:crypto';
import {getVitalCrmMember} from '../../../../../lib/vital-crm-access.mjs';
import {brPhone,emailAddress} from '../../../../../lib/server/remarketing/ingestion.mjs';
import {destinationHash} from '../../../../../lib/server/remarketing/engine.mjs';
import {EMAIL_COPIES,WA_DRAFTS} from '../../../../../lib/server/remarketing/sequences.mjs';
import {renderEmail,resendSend,utmLink,unsubscribeUrl} from '../../../../../lib/server/remarketing/email.mjs';
import {sendWhatsAppTest,waMessagePayload} from '../../../../../lib/server/remarketing/whatsapp.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store',Vary:'Authorization'}});
export async function POST(request){
  try{
    const {db,access}=await getVitalCrmMember(request);
    if(access.role!=='owner'||request.headers.get('origin')!==new URL(request.url).origin)return reply({error:'Acesso restrito.'},403);
    const input=await request.json(),{id,deliver}=input;
    const r=await db.from('vital_rm_automations').select('*').eq('id',String(id||'')).maybeSingle();
    if(r.error||!r.data)return reply({error:'Automação não encontrada.'},404);
    const rule=r.data,channel=rule.channel,to=channel==='email'?emailAddress(input.destination):brPhone(input.destination);
    if(!to)return reply({error:'Destino inválido.'},400);
    const env=process.env;
    const real=deliver===true;
    if(real&&(env.VITAL_RM_TEST_SEND_ENABLED!=='true'||to!==(channel==='email'?emailAddress(env.VITAL_RM_TEST_EMAIL):brPhone(env.VITAL_RM_TEST_PHONE))))
      return reply({error:'Envio real de teste não liberado para esse destino.'},403);
    if(channel==='email'){
      const copy=EMAIL_COPIES[rule.template_id];if(!copy)throw Error();
      const link=utmLink('https://www.vitaldecor.com.br',rule.id);
      const hash=destinationHash('email',to,env);
      const unsubscribe=real?unsubscribeUrl(hash,env):'https://www.vitaldecor.com.br/#simulacao-descadastro';
      const preview=renderEmail({copy,name:'Ju (teste)',link,unsubscribe,coupon:rule.coupon?'VITALTESTESEMVALOR':null});
      if(!real)return reply({state:'dry_run',subject:'[TESTE] '+preview.subject,text:preview.text,html:preview.html});
      const receipt=await resendSend({to,message:{...preview,subject:'[TESTE] '+preview.subject},unsubscribe,key:randomUUID(),env});
      return reply({state:'test_sent',providerId:receipt.id});
    }
    const template=WA_DRAFTS.find(t=>t.id===rule.template_id);if(!template)throw Error();
    const message=waMessagePayload({to,template,params:template.example_values,windowOpen:true});
    if(!real)return reply({state:'dry_run',text:message.text.body,template:template.name});
    const receipt=await sendWhatsAppTest({db,templateId:template.id,destination:to,env});
    return reply({state:'test_sent',providerId:receipt.id});
  }catch(e){return reply({error:'Teste não confirmado. Confira configurações e aprovação do provedor.'},e.status||503);}
}
