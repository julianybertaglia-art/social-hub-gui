import test from 'node:test';
import assert from 'node:assert/strict';
import {isStop,templateStatus,templatePayload,waMessagePayload,whatsappAdapter} from '../app/lib/server/remarketing/whatsapp.mjs';
const template={name:'vital_checkout_lembrete',language:'pt_BR',category:'marketing',body:'Olá {{1}}, continue em {{2}}. Responda SAIR para parar.',example_values:['Ana','https://vitaldecor.com.br'],status:'approved'};
test('SAIR/PARAR exact commands, not normal conversation',()=>{
 assert(isStop('SAIR'));assert(isStop(' parar! '));assert(!isStop('Quero sair do checkout'));assert(!isStop('quanto custa?'));
});
test('Meta statuses interpreted conservatively',()=>{
 assert.equal(templateStatus('APPROVED'),'approved');assert.equal(templateStatus('PENDING'),'submitted');assert.equal(templateStatus('REJECTED'),'rejected');assert.equal(templateStatus('DISABLED'),'paused');assert.equal(templateStatus('UNKNOWN'),'draft');
});
test('template submission has ordered examples and correct category',()=>{
 const p=templatePayload(template);assert.equal(p.category,'MARKETING');assert.equal(p.components[0].example.body_text[0].length,2);
});
test('inside service window text; outside approved template only',()=>{
 const args={to:'+5511988887777',template,params:['Ana','https://vitaldecor.com.br']};
 assert.equal(waMessagePayload({...args,windowOpen:true}).type,'text');
 assert.equal(waMessagePayload({...args,windowOpen:false}).template.name,template.name);
 assert.throws(()=>waMessagePayload({...args,template:{...template,status:'draft'},windowOpen:false}));
});
test('WhatsApp adapter never calls Graph in dry run',async()=>{
 const adapter=whatsappAdapter({fetcher:()=>{throw Error('must not call');}});
 assert.equal((await adapter({env:{},rule:{approved_at:'now'},destination:'+5511988887777'})).reason,'whatsapp_not_ready');
});
