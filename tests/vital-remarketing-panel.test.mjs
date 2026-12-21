import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runWorker,destinationHash} from '../app/lib/server/remarketing/engine.mjs';
import {applyResendEvent} from '../app/lib/server/remarketing/email.mjs';
import {sendWhatsAppTest} from '../app/lib/server/remarketing/whatsapp.mjs';

function chain(value,log,table){
 const q={then(resolve){return Promise.resolve({data:value,error:null}).then(resolve);}};
 for(const method of ['select','eq','not','in','order','limit','maybeSingle','gte','lte','upsert']){
   q[method]=(...args)=>{log.push([table,method,...args]);return q;};
 }
 return q;
}
test('dry-run evaluates disabled draft with consent but never claims, calls live API, or sends',async()=>{
 const now=new Date('2026-12-21T15:00:00Z'),log=[],env={VITAL_RM_IDENTITY_SECRET:'fixture-only'};
 const hash=destinationHash('email','fixture@example.invalid',env);
 const rule={id:'checkout_30m',trigger:'checkout_abandoned',channel:'email',category:'marketing',wait_minutes:30,max_age_minutes:1440,enabled:false};
 const fixture={entity_id:'456',entity_type:'checkout',contact_id:'contact',first_seen_at:'2026-12-21T14:00Z',
  snapshot:{created_at:'2026-12-21T13:00Z',recovery_url:'https://vitaldecor.com.br/checkout'},contact:{id:'contact',email:'fixture@example.invalid'}};
 const dataset={vital_rm_automations:[rule],vital_rm_entities:[fixture],vital_rm_suppressions:null,vital_rm_consents:[{channel:'email',granted:true,address_hash:hash}],vital_rm_jobs:null};
 const db={from:table=>chain(dataset[table],log,table),rpc:()=>{throw Error('dry_run must not call RPC claim');}};
 const trap=()=>{throw Error('dry_run must not use live provider');};
 const result=await runWorker({db,api:trap,adapters:{email:trap,whatsapp:trap},env,now,previewDisabled:true});
 assert.equal(result.mode,'dry_run');assert.equal(result.simulated,1);assert.equal(result.sent,0);
});
test('provider callback initially stores durable deduplicated receipt; no PII included',async()=>{
 const log=[],db={from:table=>chain(null,log,table),rpc:async name=>{log.push(['rpc',name]);return {error:null}}};
 await applyResendEvent(db,{type:'email.bounced',created_at:'2026-12-21T15:00:00Z',data:{email_id:'fixture-id',to:['private@example.invalid']}});
 assert.match(JSON.stringify(log),/vital_rm_provider_events/);
 assert.match(JSON.stringify(log),/vital_rm_apply_receipts/);
 assert.doesNotMatch(JSON.stringify(log),/private@example/);
});
test('WhatsApp test cannot send without individual explicit allowlist and flag',async()=>{
 const trap=()=>{throw Error('provider must not be called');};
 await assert.rejects(sendWhatsAppTest({destination:'+5511988887777',env:{},fetcher:trap}),/test_send_disabled/);
 await assert.rejects(sendWhatsAppTest({destination:'+5511988887777',env:{VITAL_RM_TEST_SEND_ENABLED:'true',VITAL_RM_TEST_PHONE:'+5511977778888'},fetcher:trap}),/test_destination_not_allowed/);
});
test('production deploy stays manual',()=>{
 const config=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8'));
 assert.equal(config.git.deploymentEnabled,false);
});
