import { getSupabaseAdmin } from '../../whatsapp/lib';
import { cronAuthorized,nuvemApi,syncBatch } from '../../../lib/server/remarketing/ingestion.mjs';
export const runtime='nodejs';
export const maxDuration=60;
export const dynamic='force-dynamic';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(request) {
  if(!cronAuthorized(request))return reply({error:'unauthorized'},401);
  if(process.env.VITAL_RM_INGEST_ENABLED!=='true')return reply({state:'disabled'});
  try{return reply({state:'synced',...await syncBatch({db:getSupabaseAdmin(),api:nuvemApi()})});}
  catch{return reply({error:'sync_failed'},503);}
}
export const POST=GET;
