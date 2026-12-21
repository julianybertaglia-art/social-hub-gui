import {getSupabaseAdmin} from '../../whatsapp/lib';
import {verifyUnsubscribe,suppressEmail} from '../../../lib/server/remarketing/email.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"};
const page=(body,status=200)=>new Response('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Vital Decor · Preferências de e-mail</title><body style="font:16px Arial;margin:45px auto;padding:0 20px;max-width:520px;color:#222"><h1>Vital Decor</h1>'+body+'</body></html>',{status,headers});
export async function GET(request){
  const hash=verifyUnsubscribe(new URL(request.url).searchParams.get('token'));
  if(!hash)return page('<p>Link inválido. Entre em contato com atendimento@vitaldecor.com.br.</p>',400);
  // GET does not unsubscribe link-scanning bots.
  return page('<p>Deseja deixar de receber e-mails de remarketing?</p><form method="post"><button type="submit" style="padding:14px;background:#d4af60;border:0;border-radius:6px">Confirmar descadastro</button></form>');
}
export async function POST(request){
  const hash=verifyUnsubscribe(new URL(request.url).searchParams.get('token'));
  if(!hash)return page('<p>Link inválido.</p>',400);
  try{await suppressEmail(getSupabaseAdmin(),hash,'unsubscribe');return page('<p>Seu descadastro foi confirmado.</p>');}
  catch{return page('<p>Não foi possível salvar sua preferência. Tente novamente.</p>',503);}
}
