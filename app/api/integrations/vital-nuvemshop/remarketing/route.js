import { getSupabaseAdmin } from '../../../whatsapp/lib';
import { STORE_ID, signed, parseEvent, enqueueEvent } from '../../../../lib/server/remarketing/ingestion.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request) {
  const secret=process.env.NUVEMSHOP_VITAL_APP_CLIENT_SECRET;
  if(process.env.VITAL_RM_INGEST_ENABLED!=='true'||process.env.NUVEMSHOP_VITAL_STORE_ID!==STORE_ID||!secret)return reply({state:'disabled'},503);
  if(Number(request.headers.get('content-length')||0)>16384)return reply({error:'payload_too_large'},413);
  const raw=Buffer.from(await request.arrayBuffer());
  if(raw.length>16384)return reply({error:'payload_too_large'},413);
  if(!signed(raw,request.headers.get('x-linkedstore-hmac-sha256'),secret))return reply({error:'invalid_signature'},401);
  let input;try{input=JSON.parse(raw.toString('utf8'));}catch{return reply({error:'invalid_json'},400);}
  const event=parseEvent(input);
  if(!event)return reply({state:'ignored'});
  try{await enqueueEvent(getSupabaseAdmin(),event);return reply({state:'queued'},202);}
  catch{return reply({error:'ingest_unavailable'},503);}
}
