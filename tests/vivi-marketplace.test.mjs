import test from 'node:test';
import assert from 'node:assert/strict';
import { handleViviMessage } from '../app/api/vital-connections/vivi-flow.mjs';

const connection = {
  id: 'test-vital', owner_user_id: 'test-owner',
  external_account_id: '123456789', access_token: 'local-test-placeholder',
};

function fakeDatabase(stage = 'order_channel', selection = null) {
  const writes = [];
  return {
    writes,
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        neq() { return this; },
        lt() { return this; },
        lte() { return this; },
        order() { return this; },
        limit() { return this; },
        maybeSingle() {
          if (table === 'vital_whatsapp_flow_configs') {
            return Promise.resolve({ data: { enabled: true }, error: null });
          }
          if (table === 'vital_whatsapp_flow_sessions') {
            return Promise.resolve({ data: { stage, selection, human_handoff: false, manual_override: false, last_interaction_at: new Date().toISOString(), updated_at: new Date().toISOString() }, error: null });
          }
          if (table === 'vital_whatsapp_sector_settings') {
            return Promise.resolve({ data: null, error: null });
          }
          throw new Error('Unexpected lookup: ' + table);
        },
        insert(data) {
          writes.push({ table, action: 'insert', data });
          return Promise.resolve({ error: null });
        },
        upsert(data) {
          writes.push({ table, action: 'upsert', data });
          return Promise.resolve({ error: null });
        },
        update(data) {
          writes.push({ table, action: 'update', data });
          return this;
        },
        then(resolve, reject) {
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
    },
  };
}

async function simulateChoice(choice, rejectSend = false, stage = 'order_channel', selection = null) {
  const db = fakeDatabase(stage, selection);
  const sent = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    sent.push({ url, payload: JSON.parse(options.body) });
    const response = rejectSend
      ? { error: { code: 10 } }
      : { messages: [{ id: 'wamid.local-test' }] };
    return new Response(JSON.stringify(response), { status: rejectSend ? 400 : 200 });
  };
  let error = null;
  try {
    await handleViviMessage(db, connection, {
      id: 'inbound-test-' + choice, from: '11111111111',
      interactive: { list_reply: { id: choice } },
    }, 'https://example.invalid');
  } catch (caught) {
    error = caught;
  } finally {
    globalThis.fetch = previousFetch;
  }
  return { db, sent, error };
}

test('Vivi sends every marketplace order to the purchase platform without WhatsApp handoff', async () => {
  for (const [choice, platform] of [
    ['vivi_order_shopee', 'Shopee'],
    ['vivi_order_mercadolivre', 'Mercado Livre'],
    ['vivi_order_tiktok', 'TikTok Shop'],
    ['vivi_order_amazon', 'Amazon'],
  ]) {
    const { db, sent, error } = await simulateChoice(choice);
    assert.equal(error, null);
    assert.equal(sent.length, 1);
    assert.ok(sent[0].url.endsWith('/123456789/messages'));
    const message = sent[0].payload;
    assert.equal(message.type, 'text');
    assert.equal(message.to, '11111111111');
    assert.ok(message.text.body.includes('*' + platform + '*'));
    assert.match(message.text.body, /chat/);
    assert.match(message.text.body, /chamado/);
    assert.match(message.text.body, /pós-venda.*exclusivamente/s);
    assert.match(message.text.body, /Não realizamos atendimento desses pedidos por este WhatsApp/);
    assert.match(message.text.body, /MENU/);
    assert.doesNotMatch(message.text.body, /número do pedido/);
    assert.doesNotMatch(message.text.body, /continuar o atendimento por aqui/);

    const session = db.writes.find(write => write.table === 'vital_whatsapp_flow_sessions' && write.action === 'upsert');
    assert.equal(session.data.stage, 'marketplace_redirect');
    assert.equal(session.data.human_handoff, false);
    assert.equal(session.data.selection, 'Marketplace · ' + platform);
    assert.equal(db.writes.some(write => write.table === 'vital_whatsapp_assignments' && write.action === 'upsert'), false);
    assert.ok(db.writes.some(write => write.table === 'vital_whatsapp_assignments' && write.action === 'update' && write.data.status === 'closed'));
    assert.ok(db.writes.some(write => write.table === 'vital_whatsapp_flow_events' && write.data.status === 'completed'));
  }
});

test('site orders request name and order number and stay with the Tide Vital support team', async () => {
  const { db, sent, error } = await simulateChoice('vivi_order_site');
  assert.equal(error, null);
  assert.equal(sent.length, 1);
  assert.match(sent[0].payload.text.body, /nome completo/);
  assert.match(sent[0].payload.text.body, /número do pedido/);
  assert.doesNotMatch(sent[0].payload.text.body, /telefone para contato/);
  assert.match(sent[0].payload.text.body, /Logo, alguém da nossa equipe/);
  assert.doesNotMatch(sent[0].payload.text.body, /exclusivamente pela plataforma/);
  const session = db.writes.find(write => write.table === 'vital_whatsapp_flow_sessions' && write.action === 'upsert');
  assert.equal(session.data.stage, 'await_human');
  assert.equal(session.data.human_handoff, true);
  assert.equal(session.data.selection, 'Pós-venda · Site Vital Decor');
  const assignment = db.writes.find(write => write.table === 'vital_whatsapp_assignments' && write.action === 'upsert');
  assert.equal(assignment.data.sector, 'comercial_vital');
});

test('when Meta refuses a marketplace message, Vivi records failure without changing its session', async () => {
  const { db, sent, error } = await simulateChoice('vivi_order_shopee', true);
  assert.equal(sent.length, 1);
  assert.match(error.message, /Meta recusou envio da Vivi/);
  assert.ok(db.writes.some(write => write.table === 'vital_whatsapp_flow_events' && write.data.status === 'failed'));
  assert.equal(db.writes.some(write => write.table === 'vital_whatsapp_flow_sessions' && write.action === 'upsert'), false);
  assert.equal(db.writes.some(write => write.table === 'vital_whatsapp_assignments' && write.action === 'upsert'), false);
});

test('Vital product selection returns official store and hands off without more menus', async () => {
  const { db, sent, error } = await simulateChoice('vivi_product_vital', false, 'products');
  assert.equal(error, null);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.type, 'text');
  assert.match(sent[0].payload.text.body, /https:\/\/vitaldecor\.com\.br/);
  const session = db.writes.find(write => write.table === 'vital_whatsapp_flow_sessions' && write.action === 'upsert');
  assert.equal(session.data.stage, 'await_human');
  assert.equal(session.data.human_handoff, true);
});

test('Open guided-sales sessions resolve to human support without repeated menus', async () => {
  const { db, sent, error } = await simulateChoice('vivi_sales_adhesive', false, 'vital_sales', 'Produtos Vital Decor');
  assert.equal(error, null);
  assert.equal(sent.length, 1);
  assert.match(sent[0].payload.text.body, /site oficial/);
  const session = db.writes.find(write => write.table === 'vital_whatsapp_flow_sessions' && write.action === 'upsert');
  assert.equal(session.data.stage, 'await_human');
  assert.equal(session.data.human_handoff, true);
});

test('VTX and BLUETTI return one official category link and hand off to their own sector', async () => {
  for (const [choice, url, selection, sector] of [
    ['vivi_product_vtx', 'https://vitaldecor.com.br/vtx-bike-de-spinning-1s998/', 'Produtos VTX Fitness', 'vtx'],
    ['vivi_product_bluetti', 'https://vitaldecor.com.br/bluetti-fceku/', 'Geradores BLUETTI', 'bluetti'],
  ]) {
    const { db, sent, error } = await simulateChoice(choice, false, 'products');
    assert.equal(error, null);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].payload.type, 'text');
    assert.ok(sent[0].payload.text.body.includes(url));
    assert.match(sent[0].payload.text.body, /nome.*pergunta/);
    const session = db.writes.find(write => write.table === 'vital_whatsapp_flow_sessions' && write.action === 'upsert');
    assert.equal(session.data.stage, 'await_human');
    assert.equal(session.data.selection, selection);
    assert.equal(session.data.human_handoff, true);
    const assignment = db.writes.find(write => write.table === 'vital_whatsapp_assignments' && write.action === 'upsert');
    assert.equal(assignment.data.sector, sector);
  }
});
