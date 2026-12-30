// End-to-end API smoke test against a running server. Creates a test order, runs the full
// pipeline, checks the results, then deletes the test order. Usage: node scripts/smoke.mjs [baseUrl]
const BASE = process.argv[2] || 'http://127.0.0.1:3000';
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, extra); } };
async function call(method, path, body) {
  const res = await fetch(BASE + path, { method, headers: { 'X-Requested-With': 'fetch', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data };
}
const SAMPLE = `10 x 144F single-mode outdoor fiber cable (OSP)
40 x SC/APC fast connector
12 x 24-port fiber splice closure
4 x 42U network rack with cable management
2 x 48V DC power rectifier system with batteries
5000 ft x 1.25" HDPE conduit
1 x OTDR test kit
10 | SC/APC pigtail | Connectors`;

const meta = (await call('GET', '/api/meta')).data;
const settingsResp = (await call('GET', '/api/settings')).data;
const markupPercent = Number(settingsResp.settings.markup_percent) || 0;
ok(meta.counts.suppliers >= 40, 'seed: 40+ suppliers', meta.counts.suppliers);
ok(meta.counts.buyers >= 20, 'seed: 20+ buyers', meta.counts.buyers);

// pick a buyer with a project
const buyers = (await call('GET', '/api/buyers')).data;
const buyer = buyers.find((b) => b.state === 'TX') || buyers[0];
const suppliers = (await call('GET', '/api/suppliers')).data;
ok(suppliers.every((s) => typeof s.lat === 'number' && typeof s.lon === 'number'), 'all suppliers geocoded');
ok(suppliers.some((s) => s.website && s.source_url), 'suppliers have website + source');

// Stage 1: supplier/buyer CRUD
const tS = await call('POST', '/api/suppliers', { company: 'Smoke Test Supply', category: 'Tools', city: 'Austin', state: 'TX', tags: 'test tags, fiber tools' });
ok(tS.status === 201 && tS.data.id, 'supplier create');
const tS2 = await call('PUT', `/api/suppliers/${tS.data.id}`, { notes: 'updated note' });
ok(tS2.data.notes === 'updated note', 'supplier update');
ok((await call('DELETE', `/api/suppliers/${tS.data.id}`)).data.ok, 'supplier delete');
const tB = await call('POST', '/api/buyers', { company: 'Smoke Test Buyer', type: 'ISP', state: 'TX', project_name: 'Test project' });
ok(tB.status === 201, 'buyer create');
const tB2 = await call('PUT', `/api/buyers/${tB.data.id}`, { status: 'Planning' });
ok(tB2.data.status === 'Planning', 'buyer update');
ok((await call('DELETE', `/api/buyers/${tB.data.id}`)).data.ok, 'buyer delete');

// Stage 2: order pipeline
const created = await call('POST', '/api/orders', { buyer_id: buyer.id, title: 'Smoke test order', need_by: '2026-02-15', bom_text: '' });
ok(created.status === 201 && created.data.order.status === 'request', 'order created in request');
const oid = created.data.order.id;
let r = await call('POST', `/api/orders/${oid}/bom`, { bom_text: SAMPLE });
ok(r.data.order.status === 'bom_received' && r.data.order.bom_items.length === 8, 'BOM parsed into 8 items + status bom_received', r.data.order.bom_items.length);
const cats = r.data.order.bom_items.map((i) => i.category);
console.log('  categories:', cats.join(', '));
ok(cats.includes('Fiber') && cats.includes('Connectors') && cats.includes('Enclosures') && cats.includes('Racks') && cats.includes('Power') && cats.includes('Cable') && cats.includes('Test Equipment'), 'BOM categories guessed');

r = await call('POST', `/api/orders/${oid}/match`);
ok(r.data.order.status === 'supplier_matched', 'match -> supplier_matched');
ok(r.data.order.matches.length >= 3, 'matches returned', r.data.order.matches.length);
const drafts = r.data.messages.filter((m) => m.kind === 'supplier_outreach' && m.status === 'draft');
ok(drafts.length >= 1 && drafts.length <= 3, 'outreach drafts created (top match count)', drafts.length);
ok(drafts.every((m) => m.body.includes('Requested items:') && m.body.includes('144F')), 'draft body has BOM');
console.log('  top matches:', r.data.order.matches.slice(0, 4).map((m) => `${m.company} (${m.score})`).join('; '));

const top = r.data.order.matches[0];
r = await call('POST', `/api/orders/${oid}/suppliers/${top.supplier_id}/confirm`);
ok(r.data.order.status === 'supplier_confirmed' && r.data.order.selected_supplier_id === top.supplier_id, 'confirm supplier -> supplier_confirmed');

// price items: set cost on fiber, manual price on connector
const items = r.data.order.bom_items.map((it, i) => ({ ...it, unit_cost: i === 0 ? 1000 : (i === 6 ? 2500 : 20), unit_price: i === 1 ? 4.5 : null }));
r = await call('PUT', `/api/orders/${oid}/items`, { items });
ok(r.data.order.bom_items[1].unit_price === 4.5, 'items price save');

r = await call('POST', `/api/orders/${oid}/quote`, {});
ok(r.data.order.quote_number && r.data.order.quote_total > 0, 'quote built', r.data.order.quote_total);
const qi = r.data.order.quote_items;
const expectedMarkupPrice = Math.round(1000 * (1 + markupPercent / 100) * 100) / 100;
ok(qi[0].unit_price === expectedMarkupPrice, `markup (${markupPercent}%) applied to cost`, qi[0].unit_price);
ok(qi[1].unit_price === 4.5, 'manual price kept', qi[1].unit_price);
const buyerMsg = r.data.messages.find((m) => m.kind === 'buyer_quote');
ok(buyerMsg && buyerMsg.status === 'draft' && buyerMsg.body.includes(r.data.order.quote_number) && buyerMsg.body.includes('Total:'), 'buyer quote email drafted');
ok(r.data.order.status === 'supplier_confirmed', 'status still supplier_confirmed until send');

// gate: send without Gmail must fail cleanly
const sendRes = await call('POST', `/api/messages/${buyerMsg.id}/send`);
ok([400, 502].includes(sendRes.status) && sendRes.data.error, 'send without Gmail fails with clear error', JSON.stringify(sendRes.data));

// mark quote as sent manually -> status quote_sent
r = await call('POST', `/api/orders/${oid}/quote/sent`);
ok(r.data.order.status === 'quote_sent', 'manual quote sent -> quote_sent');

// buyer accepted
r = await call('POST', `/api/orders/${oid}/buyer-accepted`, { reference: 'PO-SMOKE-1' });
ok(r.data.order.status === 'buyer_accepted' && r.data.activities.some((a) => a.message.includes('PO-SMOKE-1')), 'buyer accepted logged');

// payment pending then confirm
r = await call('POST', `/api/orders/${oid}/payment`, { action: 'pending', method: 'ACH', reference: 'TRACE-1', amount: 123 });
ok(r.data.order.payment_status === 'pending_confirmation', 'payment pending');
r = await call('POST', `/api/orders/${oid}/payment`, { action: 'confirm', method: 'ACH', reference: 'TRACE-1', amount: 123 });
ok(r.data.order.status === 'payment_confirmed' && r.data.order.payment_status === 'confirmed', 'payment confirmed');
ok(r.data.activities.length >= 8, 'activity log recorded', r.data.activities.length);

// message edit/queue/discard/restore
const d = drafts[0];
ok((await call('PUT', `/api/messages/${d.id}`, { subject: 'Edited subject' })).data.subject === 'Edited subject', 'message edit');
ok((await call('POST', `/api/messages/${d.id}/queue`)).data.status === 'queued', 'message queue');
ok((await call('POST', `/api/messages/${d.id}/discard`)).data.status === 'discarded', 'message discard');
ok((await call('POST', `/api/messages/${d.id}/restore`)).data.status === 'draft', 'message restore');

// security: missing CSRF header
const noHeader = await fetch(BASE + '/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' });
ok(noHeader.status === 403, 'CSRF header enforced on writes');

// cleanup
const del = await call('DELETE', `/api/orders/${oid}`);
ok(del.data.ok, 'cleanup test order');
const msgs = (await call('GET', '/api/messages')).data;
ok(!msgs.some((m) => m.order_id === oid), 'cleanup messages');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
