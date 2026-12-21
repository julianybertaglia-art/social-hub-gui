import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EMAIL_COPIES,WA_DRAFTS} from '../app/lib/server/remarketing/sequences.mjs';
import {paymentInfo,normalizeEntity} from '../app/lib/server/remarketing/ingestion.mjs';
import {eligible} from '../app/lib/server/remarketing/engine.mjs';
test('drafts cover all flows, coupon only in final cart copy, WhatsApp includes opt-out',()=>{
 assert.equal(Object.keys(EMAIL_COPIES).length,11);
 assert.equal(Object.values(EMAIL_COPIES).filter(c=>c.body.includes('{{coupon}}')).length,1);
 assert.match(EMAIL_COPIES.cart_24h.body,/4,8.*22 avaliações/);
 for(const t of WA_DRAFTS){assert(t.body.includes('SAIR'));assert.equal((t.body.match(/\{\{\d+\}\}/g)||[]).length,t.example_values.length);}
 const sql=readFileSync(new URL('../supabase/migrations/20261221150400_vital_remarketing_sequences.sql',import.meta.url),'utf8');
 const rules=sql.split('insert into public.vital_rm_automations')[1];
 assert.equal((rules.match(/,false\)(?:,|\n)/g)||[]).length,20);
});
test('explicit documented card rejection only; high-risk/duplicate declines remain blocked',()=>{
 const order=code=>({payment_status:'voided',transactions:[{status:'failed',payment_method:{type:'credit_card'},failure_code:code}]});
 assert.equal(paymentInfo(order('card_rejected')).failure,'card_declined_confirmed');
 assert.equal(paymentInfo(order('card_rejected_duplicated_payment')).failure,'card_failure_candidate');
 assert.equal(paymentInfo(order('card_rejected_fraud_high_risk')).failure,'card_failure_candidate');
 assert.equal(paymentInfo(order('unknown')).failure,'card_failure_candidate');
});
test('confirmed PIX due date from transaction info, not guessed',()=>{
 const order={id:9,status:'open',payment_status:'pending',created_at:'2026-12-21T12:00Z',transactions:[{status:'pending',payment_method:{type:'pix'},info:{external_resource_expires_at:'2026-12-21T16:00Z',external_resource_code:'private'}}]};
 const {snapshot}=normalizeEntity('order',order);
 assert.equal(snapshot.payment_expires_at,'2026-12-21T16:00:00.000Z');
 assert.doesNotMatch(JSON.stringify(snapshot),/private/);
 assert(eligible({trigger:'payment_pending',wait_minutes:30,max_age_minutes:30},{snapshot,entity_type:'order',contact_id:'c'},new Date('2026-12-21T15:45Z')));
});
