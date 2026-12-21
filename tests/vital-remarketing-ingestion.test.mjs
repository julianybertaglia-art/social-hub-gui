import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {signed,parseEvent,brPhone,normalizeEntity,paymentInfo,cronAuthorized,nuvemApi} from '../app/lib/server/remarketing/ingestion.mjs';
test('raw body hmac rejects altered body, invalid signature and missing secret',()=>{
 const raw=Buffer.from('{"id":1}'),sig=createHmac('sha256','test').update(raw).digest('hex');
 assert(signed(raw,sig,'test'));assert(!signed(Buffer.from('{"id":2}'),sig,'test'));assert(!signed(raw,sig,''));assert(!signed(raw,'x','test'));
});
test('event uses store, resource, event and launch timestamp, not resource id alone',()=>{
 const e={id:1,store_id:7938728,event:'order/updated',event_launch_ts:123};
 assert.equal(parseEvent(e).event_key,parseEvent(e).event_key);
 assert.notEqual(parseEvent(e).event_key,parseEvent({...e,event_launch_ts:124}).event_key);
 assert.equal(parseEvent({...e,store_id:1}),null);
 assert.equal(parseEvent({...e,event:'product/created'}),null);
});
test('normalizes Brazilian phones without inventing country code/DDD for invalid numbers',()=>{
 assert.equal(brPhone('(11) 98888-7777'),'+5511988887777');
 assert.equal(brPhone('+55 11 3333-4444'),'+551133334444');
 for(const x of ['988887777','+1 1234567890','00000000000','555555','(11) 8888-7777'])assert.equal(brPhone(x),null);
});
test('no antifraud inference from voided alone',()=>{
 assert.equal(paymentInfo({payment_status:'voided',payment_details:{method:'credit_card'}}).failure,null);
 assert.equal(paymentInfo({payment_status:'voided',transactions:[{status:'failed',payment_method:{type:'credit_card'}}]}).failure,'card_failure_candidate');
 assert.equal(paymentInfo({payment_status:'paid',transactions:[{status:'failed',payment_method:{type:'credit_card'}}]}).failure,null);
});
test('minimal snapshots drop sensitive fields and hash checkout token',()=>{
 const {snapshot,contact}=normalizeEntity('order',{id:123,created_at:'2026-12-21T12:00Z',token:'secret-token',contact_email:' A@B.COM ',contact_phone:'11988887777',contact_identification:'cpf',billing_address:'private',payment_details:{method:'pix',card_number:'1234'}});
 assert.equal(contact.email,'a@b.com');assert(snapshot.token_hash);assert(snapshot.pending_method);
 assert.doesNotMatch(JSON.stringify({snapshot,contact}),/secret-token|cpf|private|card_number/);
});
test('cron fails closed and API refuses non-Vital store',()=>{
 const req=new Request('https://test.local');
 assert(!cronAuthorized(req,{}));assert.throws(()=>nuvemApi({env:{NUVEMSHOP_VITAL_STORE_ID:'123',NUVEMSHOP_VITAL_ACCESS_TOKEN:'test'}}));
});
