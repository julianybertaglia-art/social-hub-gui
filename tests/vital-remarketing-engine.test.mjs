import test from 'node:test';
import assert from 'node:assert/strict';
import {liveEnabled,sendWindow,couponPayload,eligible,latestEligible,destinationHash} from '../app/lib/server/remarketing/engine.mjs';
const now=new Date('2026-12-21T15:00:00Z');
const base={id:'x',entity_type:'checkout',entity_id:'7',contact_id:'c',first_seen_at:'2026-12-21T14:00:00Z',snapshot:{created_at:'2026-12-21T12:00:00Z',recovery_url:'https://vitaldecor.com.br/cart'}};
const rule={trigger:'checkout_abandoned',channel:'email',wait_minutes:30,max_age_minutes:1440};
test('live needs explicit flags and legacy worker disabled',()=>{
 assert.equal(liveEnabled({}),false);assert.equal(liveEnabled({VITAL_RM_MODE:'live',VITAL_RM_SEND_ENABLED:'true',VITAL_RM_INGEST_ENABLED:'true',VITAL_PAYMENT_RECOVERY_ENABLED:'true'}),false);
 assert.equal(liveEnabled({VITAL_RM_MODE:'live',VITAL_RM_SEND_ENABLED:'true',VITAL_RM_INGEST_ENABLED:'true'}),true);
});
test('Brazil send window 08:00 through 20:59',()=>{
 assert(sendWindow(new Date('2026-12-21T11:00Z')));assert(!sendWindow(new Date('2026-12-21T10:59Z')));assert(!sendWindow(new Date('2026-12-22T00:00Z')));
});
test('checkout waits from observed abandonment and rejects paid/completed or old checkout',()=>{
 assert(eligible(rule,base,now));assert(!eligible(rule,{...base,first_seen_at:'2026-12-21T14:45Z'},now));assert(!eligible(rule,{...base,snapshot:{...base.snapshot,completed_at:'2026-12-21T14:30Z'}},now));
});
test('ambiguous card or unknown expiry never triggers',()=>{
 const e={...base,entity_type:'order',snapshot:{...base.snapshot,status:'open',payment_status:'voided',payment_failure:'card_failure_candidate'}};
 assert(!eligible({...rule,trigger:'card_declined'},e,now));assert(!eligible({...rule,trigger:'payment_pending'},{...e,snapshot:{...e.snapshot,payment_status:'pending',pending_method:true}},now));
});
test('single-use coupon is deterministic for retry and valid for 48h, without shipping or stacking',()=>{
 const c=couponPayload('00000000-0000-0000-0000-000000000001',now);
 assert.equal(c.value,5);assert.equal(c.max_uses,1);assert.equal(c.end_date,'2026-12-23T15:00:00.000Z');assert.equal(c.includes_shipping,false);assert.equal(c.combines_with_other_discounts,false);
});
test('fresh checkout and linked paid order cancel the reminder',async()=>{
 const api=async path=>path.startsWith('checkouts/')?{id:7,created_at:'2026-12-21T12:00Z',contact_email:'a@example.com',token:'abc',abandoned_checkout_url:'https://vitaldecor.com.br/cart'}:[{id:8,created_at:'2026-12-21T14:40Z',contact_email:'a@example.com',token:'abc',payment_status:'paid',status:'open'}];
 assert.equal(await latestEligible({api,rule,entity:base,contact:{email:'a@example.com'},now}),false);
});
test('hashed suppression never exists without secret',()=>{
 assert.equal(destinationHash('email','a@example.com',{}),null);
 assert.notEqual(destinationHash('email','a@example.com',{VITAL_RM_IDENTITY_SECRET:'test'}), 'a@example.com');
});
