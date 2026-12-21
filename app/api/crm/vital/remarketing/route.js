import {getVitalCrmMember} from '../../../../lib/vital-crm-access.mjs';
import {STORE_ID,brPhone,emailAddress} from '../../../../lib/server/remarketing/ingestion.mjs';
import {destinationHash,liveEnabled} from '../../../../lib/server/remarketing/engine.mjs';
import {EMAIL_COPIES,WA_DRAFTS} from '../../../../lib/server/remarketing/sequences.mjs';
import {resendReady} from '../../../../lib/server/remarketing/email.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const respond=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store',Vary:'Authorization'}});
async function owner(request){const auth=await getVitalCrmMember(request);if(auth.access.role!=='owner')throw Object.assign(new Error('forbidden'),{status:403});return auth;}
const isBlockedRule=rule=>rule.trigger==='cart_abandoned'||['payment_pending','card_declined'].includes(rule.trigger)&&process.env.VITAL_RM_PAYMENT_DETAILS_VERIFIED!=='true';
export async function GET(request){
  try{
    const {db}=await owner(request);
    const [rules,templates,metrics]=await Promise.all([db.from('vital_rm_automations').select('*').order('priority'),db.from('vital_rm_wa_templates').select('*').order('name'),db.rpc('vital_rm_metrics')]);
    if(rules.error||templates.error||metrics.error)throw Error();
    const wa=Object.fromEntries((templates.data||[]).map(x=>[x.id,x]));
    return respond({mode:liveEnabled()?'live':'dry_run',storeId:STORE_ID,emailReady:resendReady(),testSendEnabled:process.env.VITAL_RM_TEST_SEND_ENABLED==='true',
      rules:(rules.data||[]).map(r=>({...r,blocked:isBlockedRule(r),
        copy:r.channel==='email'?EMAIL_COPIES[r.template_id]||null:wa[r.template_id]||null})),metrics:metrics.data||[]});
  }catch(e){return respond({error:'Remarketing indisponível. Confirme a aplicação das migrações e o acesso do proprietário.'},e.status||503);}
}
export async function POST(request){
  try{
    const {db,userId}=await owner(request);
    if(request.headers.get('origin')!==new URL(request.url).origin)return respond({error:'Origem inválida.'},403);
    const body=await request.json();
    if(body.action==='toggle'){
      const {id,enabled,approve}=body;
      if(typeof id!=='string'||typeof enabled!=='boolean')return respond({error:'Dados inválidos.'},400);
      const rule=await db.from('vital_rm_automations').select('*').eq('id',id).maybeSingle();
      if(rule.error||!rule.data)return respond({error:'Automação não encontrada.'},404);
      if(enabled){
        if(approve!==true)return respond({error:'Confirme a aprovação do texto antes de ativar.'},409);
        if(isBlockedRule(rule.data))return respond({error:'A fonte do gatilho ainda precisa ser validada.'},409);
        if(rule.data.id==='cart_24h'&&process.env.VITAL_RM_SOCIAL_PROOF_VERIFIED!=='true')return respond({error:'Confirme a nota e quantidade de avaliações do Google.'},409);
        if(rule.data.channel==='whatsapp'){
          const t=await db.from('vital_rm_wa_templates').select('status').eq('id',rule.data.template_id).maybeSingle();
          if(t.error||t.data?.status!=='approved')return respond({error:'Modelo Meta ainda não aprovado.'},409);
        }
      }
      const result=await db.from('vital_rm_automations').update({enabled,...(enabled?{approved_at:new Date().toISOString()}:{})}).eq('id',id);
      if(result.error)throw Error();
      return respond({ok:true,mode:liveEnabled()?'live':'dry_run'});
    }
    if(body.action==='consent'){
      const channel=body.channel,purpose=body.purpose,granted=body.granted;
      if(!['email','whatsapp'].includes(channel)||!['marketing','utility'].includes(purpose)||typeof granted!=='boolean'||body.confirm!==true)
        return respond({error:'Confirme a autorização real do contato.'},400);
      const raw=channel==='email'?emailAddress(body.destination):brPhone(body.destination);
      const source=String(body.source||'').trim(),evidence=String(body.evidence||'').trim();
      if(!raw||!source||!evidence||source.length>100||evidence.length>300)return respond({error:'Informe origem e referência da evidência sem dados sensíveis.'},400);
      const hash=destinationHash(channel,raw);if(!hash)return respond({error:'Segredo de identidade não configurado.'},503);
      const contact=await db.from('vital_rm_contacts').select('id').eq('store_id',STORE_ID).eq(channel==='email'?'email':'phone',raw).maybeSingle();
      if(contact.error||!contact.data)return respond({error:'Contato não localizado na sincronização Vital.'},404);
      const r=await db.from('vital_rm_consents').insert({contact_id:contact.data.id,channel,purpose,granted,address_hash:hash,source,evidence,recorded_at:new Date().toISOString()});
      if(r.error)throw Error();
      // Suppression takes precedence; opt-in never silently clears complaints or prior unsubscribes.
      if(!granted){
        const s=await db.from('vital_rm_suppressions').upsert({channel,address_hash:hash,reason:'manual_revocation'},{onConflict:'channel,address_hash'});
        if(s.error)throw Error();
      }
      return respond({ok:true});
    }
    return respond({error:'Ação inválida.'},400);
  }catch(e){return respond({error:'Não foi possível salvar a configuração.'},e.status||503);}
}
