import {getSupabaseAdmin} from '../../../whatsapp/lib';
import {validResendSignature,applyResendEvent} from '../../../../lib/server/remarketing/email.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request){
  const raw=Buffer.from(await request.arrayBuffer());
  if(raw.length>65536)return Response.json({error:'too_large'},{status:413});
  if(!validResendSignature(raw,request.headers))return Response.json({error:'invalid_signature'},{status:401});
  try{await applyResendEvent(getSupabaseAdmin(),JSON.parse(raw.toString('utf8')));return Response.json({ok:true});}
  catch{return Response.json({error:'retry'},{status:503});}
}
