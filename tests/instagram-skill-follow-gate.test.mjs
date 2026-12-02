import test from 'node:test';
import assert from 'node:assert/strict';
import { processFlowSelections } from '../app/api/instagram/flow-automations/service.js';

const flow = { id: 'flow-skill-seller-20261201', name: 'SKILL', keyword: 'SKILL', active: true,
  start: { id: 'skill-start', text: 'Siga o perfil', responseMode: 'personalized',
    buttons: [{ id: 'skill-confirm-follow', label: 'Já estou seguindo!', next: { id: 'placeholder', text: 'Nunca entregar diretamente' } }] } };
const payload = { object: 'instagram', entry: [{ id: '100', messaging: [{ sender: { id: '200' }, message: { mid: 'm1', quick_reply: { payload: 'TPF:flow-skill-seller-20261201:skill-confirm-follow' } } }] }] };
test('SKILL only releases the URL after a positive follower result', async () => {
  const prior = globalThis.fetch;
  const token = process.env.META_INSTAGRAM_ACCESS_TOKEN;
  process.env.META_INSTAGRAM_ACCESS_TOKEN = 'test-only';
  try {
    for (const variant of [{status:200,body:{is_user_follow_business:true}}, {status:200,body:{is_user_follow_business:false}}, {status:403,body:{error:{message:'permissions'}}}, {status:200,body:{}}]) {
      const calls = [];
      globalThis.fetch = async (url, options) => {
        calls.push({ url, options });
        if (String(url).includes('fields=is_user_follow_business')) return new Response(JSON.stringify(variant.body), { status: variant.status });
        return new Response(JSON.stringify({ message_id: 'fake' }), { status: 200 });
      };
      const db = { from(table) {
        if (table === 'instagram_flow_automations') return { select() { return { order() { return { limit() { return { maybeSingle: async () => ({ data: { flows: [flow] }, error: null }) }; } }; } }; } };
        if (table === 'instagram_flow_responses') return { insert: async () => ({ error: null }) };
        throw new Error('Unexpected table '+table);
      } };
      assert.equal(await processFlowSelections(payload, db), 1);
      assert.equal(calls.length, 2);
      assert.match(String(calls[0].url), /fields=is_user_follow_business/);
      const sent = JSON.parse(calls[1].options.body);
      assert.equal(sent.recipient.id, '200');
      const serialized = JSON.stringify(sent);
      if (variant.body.is_user_follow_business === true) {
        assert.match(serialized, /gui-nonato-seller-hunter\.vercel\.app/);
        assert.match(serialized, /Seller Hunter 2\.1/);
      }
      else {
        assert.doesNotMatch(serialized, /gui-nonato-seller-hunter\.vercel\.app|vercel\.app\/skill/);
        assert.match(serialized, /skill-confirm-follow/);
      }
    }
  } finally {
    globalThis.fetch = prior;
    if (token === undefined) delete process.env.META_INSTAGRAM_ACCESS_TOKEN;
    else process.env.META_INSTAGRAM_ACCESS_TOKEN = token;
  }
});
