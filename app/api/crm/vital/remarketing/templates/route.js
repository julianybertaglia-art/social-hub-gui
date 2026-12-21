import {getVitalCrmMember} from '../../../../../lib/vital-crm-access.mjs';
import {vitalConnection,refreshTemplate,submitTemplate} from '../../../../../lib/server/remarketing/whatsapp.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const respond=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store',Vary:'Authorization'}});
async function owner(request){const auth=await getVitalCrmMember(request);if(auth.access.role!=='owner')throw Object.assign(new Error('forbidden'),{status:403});return auth.db;}
export async function GET(request){
  try{const db=await owner(request);const r=await db.from('vital_rm_wa_templates').select('*').order('name');if(r.error)throw Error();return respond({templates:r.data});}
  catch(e){return respond({error:'Não foi possível consultar os modelos.'},e.status||503);}
}
export async function POST(request){
  try{
    const db=await owner(request);
    if(request.headers.get('origin')!==new URL(request.url).origin)return respond({error:'Origem inválida.'},403);
    const {id,action}=await request.json();
    if(!['refresh','submit'].includes(action)||typeof id!=='string')return respond({error:'Ação inválida.'},400);
    const t=await db.from('vital_rm_wa_templates').select('*').eq('id',id).maybeSingle();
    if(t.error||!t.data)return respond({error:'Modelo não encontrado.'},404);
    const connection=await vitalConnection(db);if(!connection)return respond({error:'Conexão Meta indisponível.'},409);
    if(action==='submit')await submitTemplate(db,connection,t.data);else await refreshTemplate(db,connection,t.data);
    return respond({ok:true});
  }catch(e){return respond({error:'Não foi possível consultar ou enviar o modelo.'},e.status||503);}
}
