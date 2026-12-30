// Production-mode HTTP checks against a locally running instance with NODE_ENV=production.
// Usage:
//   TEST_PASSWORD=<app password> BASE=http://127.0.0.1:10000 node scripts/prod-check.mjs full
//   (restart the server on the same DATABASE_PATH, then:)
//   TEST_PASSWORD=<app password> BASE=http://127.0.0.1:10000 node scripts/prod-check.mjs after-restart
// The "full" run creates a test supplier and order; "after-restart" proves they survived.
import { writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const B = process.env.BASE || 'http://127.0.0.1:10000';
const PW = process.env.TEST_PASSWORD;
if (!PW) { console.error('Set TEST_PASSWORD to the APP_PASSWORD of the test server.'); process.exit(2); }
const IDS_FILE = path.join(os.tmpdir(), 'spvzz-test-ids.json');
let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, extra); } };
const call = async (p, opts = {}) => {
  const r = await fetch(B + p, { redirect: 'manual', ...opts });
  let body = null; try { body = await r.json(); } catch { /* not json */ }
  return { status: r.status, headers: r.headers, body };
};
const jh = (cookie, extra = {}) => ({ 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', ...(cookie ? { Cookie: cookie } : {}), ...extra });
const phase = process.argv[2] || 'full';

// 1. health check, no sign-in required
let x = await call('/api/health');
ok(x.status === 200 && x.body && x.body.ok === true, 'health check returns 200 without sign-in', x.status);
ok(x.headers.get('x-content-type-options') === 'nosniff', 'X-Content-Type-Options: nosniff');
ok(x.headers.get('referrer-policy') === 'same-origin', 'Referrer-Policy: same-origin');
ok(!x.headers.get('x-powered-by'), 'x-powered-by header removed');

// 2. password gate
x = await call('/');
ok(x.status === 302 && x.headers.get('location') === '/login', 'root redirects to /login', `${x.status} ${x.headers.get('location')}`);
x = await call('/api/meta');
ok(x.status === 401, 'API without cookie is 401', x.status);
x = await call('/api/login', { method: 'POST', headers: jh(null), body: JSON.stringify({ password: 'wrong-password' }) });
ok(x.status === 401, 'wrong password is 401', x.status);

// 3. login sets a secure cookie (https APP_URL in production, even without a proxy header)
x = await call('/api/login', { method: 'POST', headers: jh(null), body: JSON.stringify({ password: PW }) });
const setCookie = x.headers.get('set-cookie') || '';
ok(x.status === 200 && setCookie.includes('spvzz_session='), 'login works', x.status);
ok(/;\s*Secure/i.test(setCookie), 'session cookie has Secure');
ok(/HttpOnly/i.test(setCookie), 'session cookie has HttpOnly');
ok(/SameSite=Lax/i.test(setCookie), 'session cookie has SameSite=Lax');
const cookie = setCookie.split(';')[0];

// 4. authenticated reads
x = await call('/api/meta', { headers: { Cookie: cookie } });
const expectedSuppliers = phase === 'full' ? 50 : 51; // the "full" run adds one test supplier
ok(x.status === 200 && x.body.counts.suppliers === expectedSuppliers && x.body.counts.buyers === 29 && x.body.auth_enabled === true, `meta with cookie: ${expectedSuppliers} suppliers, 29 buyers, auth on`, JSON.stringify(x.body && x.body.counts));
x = await call('/api/settings', { headers: { Cookie: cookie } });
ok(x.body.gmail.redirect_uri === 'https://spvzz-telecom-supply.onrender.com/auth/google/callback', 'OAuth redirect URI uses https APP_URL', x.body.gmail.redirect_uri);

if (phase === 'full') {
  // 5. write real data (supplier + order + match) to prove the volume gets data
  x = await call('/api/suppliers', { method: 'POST', headers: jh(cookie), body: JSON.stringify({ company: 'Volume Test Co', category: 'Tools', city: 'Austin', state: 'TX', tags: 'fiber tools' }) });
  ok(x.status === 201, 'create supplier on production instance', x.status);
  const supplierId = x.body && x.body.id;

  x = await call('/api/orders', { method: 'POST', headers: jh(cookie), body: JSON.stringify({ buyer_id: 1, title: 'Volume persistence test', bom_text: '10 x 144F single-mode outdoor fiber cable\n40 x SC/APC fast connector\n12 | 24-port fiber splice closure' }) });
  ok(x.status === 201 && x.body.order.status === 'bom_received', 'create order with BOM on production instance', x.status);
  const orderId = x.body.order.id;
  x = await call(`/api/orders/${orderId}/match`, { method: 'POST', headers: jh(cookie), body: '{}' });
  ok(x.status === 200 && x.body.order.status === 'supplier_matched' && x.body.messages.length >= 1, 'match + outreach drafts on production instance', x.status);

  // CSRF guard is still active
  const noHdr = await call('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: '{}' });
  ok(noHdr.status === 403, 'write without X-Requested-With is 403', noHdr.status);

  writeFileSync(IDS_FILE, JSON.stringify({ supplierId, orderId }));
} else {
  // 6. after a server restart on the same volume: data must still be there
  const ids = JSON.parse(readFileSync(IDS_FILE, 'utf8'));
  const sup = await call('/api/suppliers', { headers: { Cookie: cookie } });
  ok(sup.status === 200 && sup.body.length === 51 && sup.body.some((s) => s.id === ids.supplierId && s.company === 'Volume Test Co'), 'supplier survived restart on the same volume', sup.body && sup.body.length);
  const ord = await call('/api/orders/' + ids.orderId, { headers: { Cookie: cookie } });
  ok(ord.status === 200 && ord.body.order.title === 'Volume persistence test' && ord.body.order.status === 'supplier_matched' && ord.body.messages.length >= 1 && ord.body.activities.length >= 3, 'order, matches, drafts and activity log survived restart', ord.status);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
