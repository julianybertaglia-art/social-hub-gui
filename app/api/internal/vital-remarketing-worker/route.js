import {getSupabaseAdmin} from '../../whatsapp/lib';
import {cronAuthorized,nuvemApi} from '../../../lib/server/remarketing/ingestion.mjs';
import {runWorker} from '../../../lib/server/remarketing/engine.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(request){
  if(!cronAuthorized(request))return reply({error:'unauthorized'},401);
  try{return reply(await runWorker({db:getSupabaseAdmin(),api:nuvemApi(),previewDisabled:true}));}
  catch{return reply({error:'worker_unavailable'},503);}
}
export const POST=GET;
