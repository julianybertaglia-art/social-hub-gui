import {getSupabaseAdmin} from '../../whatsapp/lib';
import {cronAuthorized} from '../../../lib/server/remarketing/ingestion.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;
export async function GET(request){
  if(!cronAuthorized(request))return Response.json({error:'unauthorized'},{status:401});
  if(process.env.VITAL_RM_MAINTENANCE_ENABLED!=='true')return Response.json({state:'disabled'});
  const db=getSupabaseAdmin();
  const receipts=await db.rpc('vital_rm_apply_receipts');if(receipts.error)return Response.json({error:'receipt_failed'},{status:503});
  const metrics=await db.rpc('vital_rm_reconcile');if(metrics.error)return Response.json({error:'reconcile_failed'},{status:503});
  if(process.env.VITAL_RM_RETENTION_ENABLED==='true'){
    const purge=await db.rpc('vital_rm_purge');if(purge.error)return Response.json({error:'purge_failed'},{status:503});
  }
  return Response.json({state:'complete'});
}
export const POST=GET;
