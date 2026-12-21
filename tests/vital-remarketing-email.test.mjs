import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {utmLink,unsubscribeToken,verifyUnsubscribe,renderEmail,validResendSignature,resendReady,emailAdapter} from '../app/lib/server/remarketing/email.mjs';
const env={VITAL_RM_UNSUBSCRIBE_SECRET:'test'};
test('UTM preserves checkout token, rejects foreign site',()=>{
 const url=new URL(utmLink('https://vitaldecor.com.br/checkout?token=test','checkout_30m'));
 assert.equal(url.searchParams.get('token'),'test');assert.equal(url.searchParams.get('utm_source'),'tide');assert.equal(url.searchParams.get('utm_medium'),'email');
 assert.throws(()=>utmLink('https://evil.invalid','x'));
});
test('unsubscribe token signed, no e-mail PII and tampering fails',()=>{
 const hash='a'.repeat(64),token=unsubscribeToken(hash,env);
 assert.equal(verifyUnsubscribe(token,env),hash);assert.equal(verifyUnsubscribe(token+'x',env),null);assert.equal(verifyUnsubscribe(token,{}),null);
});
test('email includes escape-safe golden brand, CTA and unsubscribe',()=>{
 const message=renderEmail({copy:{subject:'Retome sua compra',body:'Use {{coupon}}',cta:'Comprar'},name:'<b>',coupon:'VITALTEST',link:'https://vitaldecor.com.br/?a=1&b=2',unsubscribe:'https://example.com/unsubscribe?token=abc'});
 assert.match(message.html,/&lt;b&gt;/);assert.match(message.html,/Descadastrar/);assert.match(message.text,/VITALTEST/);assert.doesNotMatch(message.html,/<b>!/);
});
test('Resend signature verifies raw body and rejects replay',()=>{
 const key=Buffer.from('test-key');const raw=Buffer.from('{}'),now=1700000000000,ts=String(now/1000);
 const headers=new Headers({'svix-id':'msg_test','svix-timestamp':ts,'svix-signature':'v1,'+createHmac('sha256',key).update('msg_test.'+ts+'.').update(raw).digest('base64')});
 const e={VITAL_RM_RESEND_WEBHOOK_SECRET:'whsec_'+key.toString('base64')};
 assert(validResendSignature(raw,headers,e,now));assert(!validResendSignature(raw,headers,e,now+301000));assert(!validResendSignature(Buffer.from('x'),headers,e,now));
});
test('email adapter cannot dispatch or create coupon in dry-run',async()=>{
 const adapter=emailAdapter({copies:{x:{subject:'X'}},fetcher:()=>{throw Error('must not call');}});
 assert.equal((await adapter({rule:{template_id:'x',coupon:true,approved_at:'now'},env:{}})).reason,'email_not_ready');
 assert(!resendReady({}));
});
