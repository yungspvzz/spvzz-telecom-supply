// Spvzz Telecom Supply — server (Express 5 + node:sqlite)
import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { existsSync } from 'node:fs';
import {
  db, ROOT, DB_PATH, now, getSetting, setSetting, DEFAULT_SETTINGS,
  hydrateSupplier, hydrateBuyer, hydrateOrder,
} from './lib/db.js';
import { parseBom, CATEGORIES } from './lib/bom.js';
import { matchSuppliers } from './lib/matching.js';
import { buildSupplierOutreach, computeQuote, buildBuyerQuoteEmail, addDaysISO } from './lib/drafting.js';
import {
  gmailStatus, buildAuthUrl, handleOAuthCallback, disconnectGmail, sendViaGmail, gmailConfig,
} from './lib/mailer.js';

// ---------- tiny .env loader (no dependency) ----------
const envFile = path.join(ROOT, '.env');
if (existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile);
  } catch (e) { console.warn('Could not load .env:', e.message); }
}

const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const APP_PASSWORD = process.env.APP_PASSWORD || '';
// Secure default: a production server refuses to start without the password gate.
if (IS_PRODUCTION && !APP_PASSWORD) {
  console.error('APP_PASSWORD must be set when NODE_ENV=production. Add APP_PASSWORD to the environment and start again.');
  process.exit(1);
}
const ORDER_STATUSES = ['request', 'bom_received', 'supplier_matched', 'supplier_confirmed', 'quote_sent', 'buyer_accepted', 'payment_confirmed'];
const BUYER_TYPES = ['Carrier', 'ISP', 'Tower Company', 'Utility', 'Data Center', 'Contractor', 'Government/Municipal', 'Other'];
const BUYER_STATUSES = ['Announced', 'Planning', 'In Progress', 'Contract Awarded', 'Ongoing', 'On Hold', 'Closed'];
const US_STATES = ['AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC'];

const app = express();
app.disable('x-powered-by');
// One reverse proxy (the host's HTTPS terminator) sits in front of the app.
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// Basic security headers. No frame header: the in-chat preview embeds the app in an iframe.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

// Health check for the host. No sign-in needed and no data returned.
app.get('/api/health', (req, res) => res.json({ ok: true }));

// ---------- auth (optional simple password gate) ----------
const COOKIE = 'spvzz_session';
function authToken() {
  return crypto.createHmac('sha256', APP_PASSWORD).update('spvzz-auth-v1').digest('hex');
}
function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function isAuthed(req) {
  if (!APP_PASSWORD) return true;
  const c = parseCookies(req)[COOKIE];
  if (!c) return false;
  const a = Buffer.from(c);
  const b = Buffer.from(authToken());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function cookieOpts(req, maxAgeSec) {
  // Secure cookie behind the HTTPS proxy, and always when production runs on an https APP_URL.
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https' || (IS_PRODUCTION && /^https:\/\//i.test(process.env.APP_URL || ''));
  return { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: maxAgeSec * 1000 };
}
function setCookie(res, req, name, value, maxAgeSec) {
  const o = cookieOpts(req, maxAgeSec);
  res.setHeader('Set-Cookie', `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${o.secure ? '; Secure' : ''}`);
}

// CSRF guard: writes must carry the custom header (browsers cannot send it cross-origin without a preflight).
app.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.path.startsWith('/api/') && req.path !== '/api/login') {
    if (req.get('x-requested-with') !== 'fetch') return res.status(403).json({ error: 'Missing X-Requested-With header' });
  }
  next();
});

app.get('/login', (req, res) => {
  if (!APP_PASSWORD || isAuthed(req)) return res.redirect('/');
  res.sendFile(path.join(ROOT, 'public', 'login.html'));
});
app.post('/api/login', (req, res) => {
  if (!APP_PASSWORD) return res.json({ ok: true });
  const pw = String((req.body && req.body.password) || '');
  const a = Buffer.from(crypto.createHash('sha256').update(pw).digest('hex'));
  const b = Buffer.from(crypto.createHash('sha256').update(APP_PASSWORD).digest('hex'));
  if (!crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Wrong password' });
  setCookie(res, req, COOKIE, authToken(), 60 * 60 * 24 * 30);
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => {
  setCookie(res, req, COOKIE, '', 0);
  res.json({ ok: true });
});

// Gate everything else when APP_PASSWORD is set.
app.use((req, res, next) => {
  if (isAuthed(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Sign in required' });
  return res.redirect('/login');
});

app.use(express.static(path.join(ROOT, 'public'), { index: 'index.html' }));

// ---------- helpers ----------
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const str = (v, max = 500) => (v == null ? '' : String(v)).trim().slice(0, max);
const numOrNull = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 10000) / 10000 : null;
};
const coordOrNull = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= -180 && n <= 180 ? n : null;
};
const strArray = (v) => {
  if (Array.isArray(v)) return v.map((x) => str(x, 80)).filter(Boolean).slice(0, 20);
  if (typeof v === 'string') return v.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20);
  return [];
};
const bad = (res, code, message) => res.status(code).json({ error: message });

function getSettingsObj() {
  const out = {};
  for (const k of Object.keys(DEFAULT_SETTINGS)) out[k] = getSetting(k) ?? DEFAULT_SETTINGS[k];
  return out;
}
function publicSettings() {
  return getSettingsObj();
}
function allSuppliers() {
  return db.prepare('SELECT * FROM suppliers ORDER BY company COLLATE NOCASE').all().map(hydrateSupplier);
}
function supplierById(id) {
  return hydrateSupplier(db.prepare('SELECT * FROM suppliers WHERE id = ?').get(Number(id)));
}
function buyerById(id) {
  return hydrateBuyer(db.prepare('SELECT * FROM buyers WHERE id = ?').get(Number(id)));
}
function getOrder(id) {
  return hydrateOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(id)));
}
function addActivity(orderId, type, message) {
  db.prepare('INSERT INTO activities (order_id, type, message, created_at) VALUES (?, ?, ?, ?)').run(Number(orderId), type, message, now());
}
function setOrderStatus(orderId, status, message, type = 'status') {
  const t = now();
  const extra = status === 'quote_sent' ? ", quote_sent_at = COALESCE(NULLIF(quote_sent_at,''), '" + t + "')" : '';
  const extra2 = status === 'buyer_accepted' ? ", buyer_accepted_at = COALESCE(NULLIF(buyer_accepted_at,''), '" + t + "')" : '';
  db.prepare(`UPDATE orders SET status = ?, updated_at = ?${extra}${extra2} WHERE id = ?`).run(status, t, Number(orderId));
  if (message) addActivity(orderId, type, message);
}
function orderFull(id) {
  const order = getOrder(id);
  if (!order) return null;
  const buyer = order.buyer_id ? buyerById(order.buyer_id) : null;
  const supplier = order.selected_supplier_id ? supplierById(order.selected_supplier_id) : null;
  const messages = db.prepare('SELECT * FROM messages WHERE order_id = ? ORDER BY id DESC').all(Number(id));
  const activities = db.prepare('SELECT * FROM activities WHERE order_id = ? ORDER BY id DESC').all(Number(id));
  return { order, buyer, supplier, messages, activities };
}
function nextCounter(key) {
  const n = Number(getSetting(key) || 1001);
  setSetting(key, String(n + 1));
  return n;
}

async function sendMessageRecord(m, via) {
  if (!m) throw Object.assign(new Error('Message not found'), { code: 404 });
  if (m.status !== 'queued' && via === 'gmail') throw Object.assign(new Error('Only queued messages can be sent. Queue it first.'), { code: 400 });
  if (m.status === 'sent' || m.status === 'discarded') throw Object.assign(new Error('This message is already ' + m.status + '.'), { code: 400 });
  if (!m.to_email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m.to_email)) {
    throw Object.assign(new Error('Add a valid recipient email address before sending.'), { code: 400 });
  }
  const settings = getSettingsObj();
  if (via === 'gmail') {
    try {
      const r = await sendViaGmail({ to: m.to_email, subject: m.subject, body: m.body, replyTo: settings.reply_to, fromName: settings.company_name });
      db.prepare("UPDATE messages SET status = 'sent', sent_via = 'gmail', gmail_message_id = ?, gmail_thread_id = ?, error = '', sent_at = ?, updated_at = ? WHERE id = ?")
        .run(r.id, r.threadId, now(), now(), m.id);
    } catch (e) {
      db.prepare("UPDATE messages SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run(String(e.message || e), now(), m.id);
      throw Object.assign(new Error(e.message || 'Send failed'), { code: 502 });
    }
  } else {
    db.prepare("UPDATE messages SET status = 'sent', sent_via = 'manual', error = '', sent_at = ?, updated_at = ? WHERE id = ?")
      .run(now(), now(), m.id);
  }
  const fresh = db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id);
  const what = fresh.kind === 'buyer_quote' ? 'Quote email' : 'Supplier outreach';
  addActivity(fresh.order_id, 'email', `${what} for ${fresh.to_name || fresh.to_email} marked sent (${via === 'gmail' ? 'Gmail' : 'manual'}).`);
  if (fresh.kind === 'buyer_quote') {
    const order = getOrder(fresh.order_id);
    if (order && (order.status === 'supplier_confirmed' || order.status === 'supplier_matched')) {
      setOrderStatus(order.id, 'quote_sent', 'Quote sent to buyer. Order moved to Quote Sent.', 'status');
    }
  }
  return fresh;
}

// ---------- meta ----------
app.get('/api/meta', (req, res) => {
  res.json({
    auth_enabled: Boolean(APP_PASSWORD),
    categories: CATEGORIES,
    buyer_types: BUYER_TYPES,
    buyer_statuses: BUYER_STATUSES,
    order_statuses: ORDER_STATUSES,
    states: US_STATES,
    counts: {
      suppliers: db.prepare('SELECT COUNT(*) AS c FROM suppliers').get().c,
      buyers: db.prepare('SELECT COUNT(*) AS c FROM buyers').get().c,
      orders: db.prepare('SELECT COUNT(*) AS c FROM orders').get().c,
      drafts: db.prepare("SELECT COUNT(*) AS c FROM messages WHERE status IN ('draft','queued','failed')").get().c,
    },
  });
});

// ---------- suppliers ----------
app.get('/api/suppliers', (req, res) => res.json(allSuppliers()));

app.post('/api/suppliers', (req, res) => {
  const b = req.body || {};
  const company = str(b.company, 160);
  if (!company) return bad(res, 400, 'Company name is required.');
  const category = CATEGORIES.includes(b.category) ? b.category : 'Fiber';
  const categories = [...new Set([category, ...strArray(b.categories).filter((c) => CATEGORIES.includes(c))])];
  const t = now();
  const r = db.prepare(`INSERT INTO suppliers (company, category, categories, city, state, address, phone, email, website, notes, tags, source_url, lat, lon, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(company, category, JSON.stringify(categories), str(b.city, 80), str(b.state, 2).toUpperCase(), str(b.address, 200), str(b.phone, 40), str(b.email, 120), str(b.website, 300), str(b.notes, 1000), JSON.stringify(strArray(b.tags)), str(b.source_url, 400), coordOrNull(b.lat), coordOrNull(b.lon), t, t);
  res.status(201).json(supplierById(r.lastInsertRowid));
});

app.put('/api/suppliers/:id', (req, res) => {
  const s = supplierById(req.params.id);
  if (!s) return bad(res, 404, 'Supplier not found.');
  const b = req.body || {};
  const company = str(b.company, 160) || s.company;
  const category = CATEGORIES.includes(b.category) ? b.category : s.category;
  const categories = b.categories !== undefined ? [...new Set([category, ...strArray(b.categories).filter((c) => CATEGORIES.includes(c))])] : s.categories;
  db.prepare(`UPDATE suppliers SET company=?, category=?, categories=?, city=?, state=?, address=?, phone=?, email=?, website=?, notes=?, tags=?, source_url=?, lat=?, lon=?, updated_at=? WHERE id=?`)
    .run(company, category, JSON.stringify(categories), b.city !== undefined ? str(b.city, 80) : s.city, b.state !== undefined ? str(b.state, 2).toUpperCase() : s.state,
      b.address !== undefined ? str(b.address, 200) : s.address, b.phone !== undefined ? str(b.phone, 40) : s.phone, b.email !== undefined ? str(b.email, 120) : s.email,
      b.website !== undefined ? str(b.website, 300) : s.website, b.notes !== undefined ? str(b.notes, 1000) : s.notes, b.tags !== undefined ? JSON.stringify(strArray(b.tags)) : JSON.stringify(s.tags),
      b.source_url !== undefined ? str(b.source_url, 400) : s.source_url, b.lat !== undefined ? coordOrNull(b.lat) : s.lat, b.lon !== undefined ? coordOrNull(b.lon) : s.lon, now(), s.id);
  res.json(supplierById(s.id));
});

app.delete('/api/suppliers/:id', (req, res) => {
  const r = db.prepare('DELETE FROM suppliers WHERE id = ?').run(Number(req.params.id));
  if (!r.changes) return bad(res, 404, 'Supplier not found.');
  res.json({ ok: true });
});

// ---------- buyers ----------
app.get('/api/buyers', (req, res) => res.json(db.prepare('SELECT * FROM buyers ORDER BY company COLLATE NOCASE, id').all()));

app.post('/api/buyers', (req, res) => {
  const b = req.body || {};
  const company = str(b.company, 160);
  if (!company) return bad(res, 400, 'Company name is required.');
  const t = now();
  const r = db.prepare(`INSERT INTO buyers (company, type, city, state, project_name, estimated_need, timeline, source_link, status, notes, contact_name, contact_email, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(company, BUYER_TYPES.includes(b.type) ? b.type : 'ISP', str(b.city, 80), str(b.state, 2).toUpperCase(), str(b.project_name, 200), str(b.estimated_need, 1500), str(b.timeline, 400), str(b.source_link, 500),
      BUYER_STATUSES.includes(b.status) ? b.status : 'Announced', str(b.notes, 1500), str(b.contact_name, 120), str(b.contact_email, 160), t, t);
  res.status(201).json(buyerById(r.lastInsertRowid));
});

app.put('/api/buyers/:id', (req, res) => {
  const u = buyerById(req.params.id);
  if (!u) return bad(res, 404, 'Buyer not found.');
  const b = req.body || {};
  const pick = (k, max) => (b[k] !== undefined ? str(b[k], max) : u[k]);
  const type = BUYER_TYPES.includes(b.type) ? b.type : u.type;
  const status = BUYER_STATUSES.includes(b.status) ? b.status : u.status;
  db.prepare(`UPDATE buyers SET company=?, type=?, city=?, state=?, project_name=?, estimated_need=?, timeline=?, source_link=?, status=?, notes=?, contact_name=?, contact_email=?, updated_at=? WHERE id=?`)
    .run(pick('company', 160) || u.company, type, pick('city', 80), pick('state', 2).toUpperCase(), pick('project_name', 200), pick('estimated_need', 1500), pick('timeline', 400), pick('source_link', 500), status,
      pick('notes', 1500), pick('contact_name', 120), pick('contact_email', 160), now(), u.id);
  res.json(buyerById(u.id));
});

app.delete('/api/buyers/:id', (req, res) => {
  const r = db.prepare('DELETE FROM buyers WHERE id = ?').run(Number(req.params.id));
  if (!r.changes) return bad(res, 404, 'Buyer not found.');
  res.json({ ok: true });
});

// ---------- orders ----------
app.get('/api/orders', (req, res) => {
  const rows = db.prepare(`SELECT o.*, b.company AS buyer_company, b.type AS buyer_type, s.company AS supplier_company
    FROM orders o LEFT JOIN buyers b ON b.id = o.buyer_id LEFT JOIN suppliers s ON s.id = o.selected_supplier_id
    ORDER BY o.id DESC`).all().map(hydrateOrder);
  res.json(rows);
});

app.post('/api/orders', (req, res) => {
  const b = req.body || {};
  const title = str(b.title, 200);
  if (!title) return bad(res, 400, 'Order title is required.');
  const buyer = b.buyer_id ? buyerById(b.buyer_id) : null;
  if (b.buyer_id && !buyer) return bad(res, 400, 'Buyer not found.');
  const t = now();
  const orderNumber = 'ORD-' + nextCounter('order_counter');
  const items = parseBom(b.bom_text || '');
  const r = db.prepare(`INSERT INTO orders (order_number, buyer_id, title, need_by, notes, status, bom_text, bom_items, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(orderNumber, buyer ? buyer.id : null, title, str(b.need_by, 40), str(b.notes, 2000), items.length ? 'bom_received' : 'request', str(b.bom_text, 20000), JSON.stringify(items), t, t);
  const id = Number(r.lastInsertRowid);
  addActivity(id, 'created', `Order ${orderNumber} created${buyer ? ' for ' + buyer.company : ''}.`);
  if (items.length) addActivity(id, 'bom', `BOM received: ${items.length} line item(s) parsed.`);
  res.status(201).json(orderFull(id));
});

app.get('/api/orders/:id', (req, res) => {
  const full = orderFull(req.params.id);
  if (!full) return bad(res, 404, 'Order not found.');
  res.json(full);
});

app.put('/api/orders/:id', (req, res) => {
  const o = getOrder(req.params.id);
  if (!o) return bad(res, 404, 'Order not found.');
  const b = req.body || {};
  let buyerId = o.buyer_id;
  if (b.buyer_id !== undefined) {
    if (b.buyer_id === '' || b.buyer_id === null) buyerId = null;
    else {
      const buyer = buyerById(b.buyer_id);
      if (!buyer) return bad(res, 400, 'Buyer not found.');
      buyerId = buyer.id;
    }
  }
  db.prepare('UPDATE orders SET buyer_id=?, title=?, need_by=?, notes=?, updated_at=? WHERE id=?')
    .run(buyerId, b.title !== undefined ? str(b.title, 200) || o.title : o.title, b.need_by !== undefined ? str(b.need_by, 40) : o.need_by, b.notes !== undefined ? str(b.notes, 2000) : o.notes, now(), o.id);
  res.json(orderFull(o.id));
});

app.delete('/api/orders/:id', (req, res) => {
  const r = db.prepare('DELETE FROM orders WHERE id = ?').run(Number(req.params.id));
  if (!r.changes) return bad(res, 404, 'Order not found.');
  res.json({ ok: true });
});

app.post('/api/orders/:id/bom', (req, res) => {
  const o = getOrder(req.params.id);
  if (!o) return bad(res, 404, 'Order not found.');
  const text = str((req.body || {}).bom_text, 20000);
  const items = parseBom(text);
  if (!items.length) return bad(res, 400, 'No BOM lines found. Put one item per line, for example: 10 x 144F single-mode outdoor fiber cable');
  const t = now();
  db.prepare('UPDATE orders SET bom_text = ?, bom_items = ?, updated_at = ? WHERE id = ?').run(text, JSON.stringify(items), t, o.id);
  addActivity(o.id, 'bom', `BOM saved: ${items.length} line item(s).`);
  if (o.status === 'request') setOrderStatus(o.id, 'bom_received', 'Order moved to BOM Received.');
  res.json(orderFull(o.id));
});

app.put('/api/orders/:id/items', (req, res) => {
  const o = getOrder(req.params.id);
  if (!o) return bad(res, 404, 'Order not found.');
  if (o.status === 'payment_confirmed') return bad(res, 400, 'This order is closed.');
  const incoming = Array.isArray((req.body || {}).items) ? req.body.items : null;
  if (!incoming) return bad(res, 400, 'items array is required.');
  const items = incoming.map((it, i) => ({
    id: i + 1,
    qty: numOrNull(it.qty) ?? 0,
    unit: str(it.unit, 12) || 'ea',
    description: str(it.description, 300),
    category: CATEGORIES.includes(it.category) ? it.category : '',
    unit_cost: numOrNull(it.unit_cost),
    unit_price: numOrNull(it.unit_price),
  })).filter((it) => it.description);
  if (!items.length) return bad(res, 400, 'At least one item is required.');
  db.prepare('UPDATE orders SET bom_items = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(items), now(), o.id);
  res.json(orderFull(o.id));
});

app.post('/api/orders/:id/match', ah(async (req, res) => {
  const o = getOrder(req.params.id);
  if (!o) return bad(res, 404, 'Order not found.');
  if (!o.bom_items.length) return bad(res, 400, 'Add BOM items first. The matcher needs items to work from.');
  if (o.status === 'quote_sent' || o.status === 'buyer_accepted' || o.status === 'payment_confirmed') return bad(res, 400, 'This order is already past supplier matching.');
  const buyer = o.buyer_id ? buyerById(o.buyer_id) : null;
  const settings = getSettingsObj();
  const limit = Math.max(1, Math.min(8, Number(settings.match_count) || 3));
  const matches = matchSuppliers({ items: o.bom_items, buyer, suppliers: allSuppliers(), limit: 8 });
  if (!matches.length) return bad(res, 400, 'No suppliers matched. Check the item descriptions or add capability tags to suppliers.');
  const t = now();
  db.prepare('UPDATE orders SET matches = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(matches), t, o.id);
  if (o.status === 'request' || o.status === 'bom_received') {
    setOrderStatus(o.id, 'supplier_matched', `Matched ${matches.length} supplier(s). Top match: ${matches[0].company} (score ${matches[0].score}).`);
  } else {
    addActivity(o.id, 'match', `Re-matched suppliers. Top match: ${matches[0].company} (score ${matches[0].score}).`);
  }

  // Draft outreach for the top suppliers that do not have an active outreach message yet.
  const top = matches.slice(0, limit);
  const existing = db.prepare("SELECT * FROM messages WHERE order_id = ? AND kind = 'supplier_outreach' AND status != 'discarded'").all(o.id);
  const fresh = [];
  for (const m of top) {
    if (existing.some((e) => e.supplier_id === m.supplier_id)) continue;
    const s = supplierById(m.supplier_id);
    if (!s) continue;
    const d = buildSupplierOutreach({ order: o, buyer, supplier: s, items: o.bom_items, settings });
    const r = db.prepare(`INSERT INTO messages (order_id, kind, supplier_id, to_name, to_email, subject, body, status, created_at, updated_at)
      VALUES (?, 'supplier_outreach', ?, ?, ?, ?, ?, 'draft', ?, ?)`)
      .run(o.id, s.id, s.company, d.to_email, d.subject, d.body, t, t);
    fresh.push(db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(r.lastInsertRowid)));
  }
  if (fresh.length) {
    const noEmail = fresh.filter((m) => !m.to_email).length;
    addActivity(o.id, 'draft', `Drafted ${fresh.length} supplier outreach email(s)${noEmail ? ` (${noEmail} need a recipient email)` : ''}. Mode: ${settings.outreach_mode === 'automatic' ? 'Automatic' : 'Review first'}.`);
  }
  // Automatic mode: queue and send now if Gmail is connected. Otherwise leave them queued.
  if (settings.outreach_mode === 'automatic' && fresh.length) {
    const gs = gmailStatus(req);
    for (const m of fresh) {
      if (!m.to_email) continue;
      db.prepare("UPDATE messages SET status = 'queued', updated_at = ? WHERE id = ?").run(t, m.id);
      if (gs.connected) {
        try {
          await sendMessageRecord(db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id), 'gmail');
        } catch (e) {
          addActivity(o.id, 'email', `Automatic send to ${m.to_email} failed: ${e.message}`);
        }
      }
    }
    if (!gs.connected) addActivity(o.id, 'draft', 'Automatic mode is on, but Gmail is not connected. Messages are queued and not sent.');
  }
  res.json(orderFull(o.id));
}));

app.post('/api/orders/:id/suppliers/:supplierId/confirm', (req, res) => {
  const o = getOrder(req.params.id);
  if (!o) return bad(res, 404, 'Order not found.');
  if (['quote_sent', 'buyer_accepted', 'payment_confirmed'].includes(o.status)) return bad(res, 400, 'This order is already past supplier confirmation.');
  const s = supplierById(req.params.supplierId);
  if (!s) return bad(res, 404, 'Supplier not found.');
  const matches = o.matches.map((m) => ({ ...m, confirmed: m.supplier_id === s.id }));
  db.prepare('UPDATE orders SET selected_supplier_id = ?, matches = ?, updated_at = ? WHERE id = ?').run(s.id, JSON.stringify(matches), now(), o.id);
  if (o.status === 'request' || o.status === 'bom_received' || o.status === 'supplier_matched') {
    setOrderStatus(o.id, 'supplier_confirmed', `${s.company} confirmed as the supplier for this order.`);
  } else {
    addActivity(o.id, 'supplier', `Supplier changed to ${s.company}.`);
  }
  res.json(orderFull(o.id));
});

app.post('/api/orders/:id/quote', ah(async (req, res) => {
  let o = getOrder(req.params.id);
  if (!o) return bad(res, 404, 'Order not found.');
  if (!o.selected_supplier_id) return bad(res, 400, 'Confirm a supplier first, then build the quote.');
  if (['quote_sent', 'buyer_accepted', 'payment_confirmed'].includes(o.status)) return bad(res, 400, 'The quote was already sent. This order is past the quote step.');
  if (!o.bom_items.length) return bad(res, 400, 'Add BOM items first.');
  const settings = getSettingsObj();
  const b = req.body || {};
  const quote = computeQuote({ items: o.bom_items, settings, shipping: b.shipping, tax: b.tax });
  const t = now();
  let quoteNumber = o.quote_number;
  if (!quoteNumber) {
    quoteNumber = (settings.quote_prefix || 'Q-') + nextCounter('quote_counter');
  }
  const validUntil = o.quote_valid_until || addDaysISO(settings.quote_valid_days || 14);
  const supplier = supplierById(o.selected_supplier_id);
  db.prepare(`UPDATE orders SET quote_number = ?, quote_items = ?, quote_subtotal = ?, quote_shipping = ?, quote_tax = ?, quote_total = ?, quote_terms = ?, quote_valid_until = ?, quote_drafted_at = ?, updated_at = ? WHERE id = ?`)
    .run(quoteNumber, JSON.stringify(quote.items), quote.subtotal, quote.shipping, quote.tax, quote.total, settings.payment_terms || '', validUntil, t, t, o.id);
  o = getOrder(o.id);
  const buyer = o.buyer_id ? buyerById(o.buyer_id) : null;
  const d = buildBuyerQuoteEmail({ order: o, buyer, quote, settings });
  const existing = db.prepare("SELECT * FROM messages WHERE order_id = ? AND kind = 'buyer_quote' AND status IN ('draft','queued','failed') ORDER BY id DESC").get(o.id);
  let msg;
  if (existing) {
    db.prepare('UPDATE messages SET to_name=?, to_email=?, subject=?, body=?, status=?, error=?, updated_at=? WHERE id=?')
      .run(d.to_name, existing.to_email && existing.to_email !== d.to_email ? existing.to_email : d.to_email, d.subject, d.body, 'draft', '', t, existing.id);
    msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(existing.id);
  } else {
    const r = db.prepare(`INSERT INTO messages (order_id, kind, supplier_id, to_name, to_email, subject, body, status, created_at, updated_at)
      VALUES (?, 'buyer_quote', ?, ?, ?, ?, ?, 'draft', ?, ?)`)
      .run(o.id, supplier ? supplier.id : null, d.to_name, d.to_email, d.subject, d.body, t, t);
    msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(r.lastInsertRowid));
  }
  addActivity(o.id, 'quote', `Quote ${quoteNumber} drafted: ${quote.items.length} line(s), total $${quote.total.toFixed(2)}${quote.unpriced ? ` (${quote.unpriced} item(s) still unpriced)` : ''}. Buyer email drafted for review.`);
  if (settings.outreach_mode === 'automatic') {
    const gs = gmailStatus(req);
    if (gs.connected && msg.to_email) {
      db.prepare("UPDATE messages SET status = 'queued', updated_at = ? WHERE id = ?").run(t, msg.id);
      try { await sendMessageRecord(db.prepare('SELECT * FROM messages WHERE id = ?').get(msg.id), 'gmail'); }
      catch (e) { addActivity(o.id, 'email', `Automatic quote email failed: ${e.message}`); }
    } else {
      db.prepare("UPDATE messages SET status = 'queued', updated_at = ? WHERE id = ?").run(t, msg.id);
      addActivity(o.id, 'draft', gs.connected ? 'Quote email queued. Add a buyer contact email to send it.' : 'Quote email queued. Gmail is not connected, so it was not sent.');
    }
  }
  res.json({ ...orderFull(o.id), quote });
}));

app.post('/api/orders/:id/quote/sent', (req, res) => {
  const o = getOrder(req.params.id);
  if (!o) return bad(res, 404, 'Order not found.');
  if (!o.quote_number) return bad(res, 400, 'Draft the quote first.');
  if (['buyer_accepted', 'payment_confirmed'].includes(o.status)) return bad(res, 400, 'The buyer already accepted this quote.');
  if (o.status !== 'quote_sent') {
    db.prepare("UPDATE messages SET status = 'discarded', updated_at = ? WHERE order_id = ? AND kind = 'buyer_quote' AND status IN ('draft','queued','failed')").run(now(), o.id);
    setOrderStatus(o.id, 'quote_sent', `Quote ${o.quote_number} marked as sent to the buyer (sent outside the app).`);
  }
  res.json(orderFull(o.id));
});

app.post('/api/orders/:id/buyer-accepted', (req, res) => {
  const o = getOrder(req.params.id);
  if (!o) return bad(res, 404, 'Order not found.');
  if (o.status !== 'quote_sent') return bad(res, 400, 'Send the quote to the buyer first (status must be Quote Sent).');
  const ref = str((req.body || {}).reference, 200);
  setOrderStatus(o.id, 'buyer_accepted', `Buyer accepted quote ${o.quote_number}${ref ? ' — PO/reference: ' + ref : ''}.`);
  res.json(orderFull(o.id));
});

app.post('/api/orders/:id/payment', (req, res) => {
  const o = getOrder(req.params.id);
  if (!o) return bad(res, 404, 'Order not found.');
  const b = req.body || {};
  const action = b.action;
  const t = now();
  if (action === 'pending') {
    if (o.status !== 'buyer_accepted') return bad(res, 400, 'Mark the buyer as accepted first.');
    db.prepare("UPDATE orders SET payment_status = 'pending_confirmation', payment_method = ?, payment_reference = ?, payment_amount = ?, payment_requested_at = ?, updated_at = ? WHERE id = ?")
      .run(str(b.method, 80), str(b.reference, 200), numOrNull(b.amount) ?? o.quote_total, t, t, o.id);
    addActivity(o.id, 'payment', `Payment marked as pending confirmation${b.reference ? ' — reference: ' + str(b.reference, 200) : ''}${b.method ? ' (' + str(b.method, 80) + ')' : ''}.`);
  } else if (action === 'confirm') {
    if (!['buyer_accepted', 'payment_confirmed'].includes(o.status)) return bad(res, 400, 'The buyer must accept the quote before payment can be confirmed.');
    if (o.status === 'payment_confirmed') return bad(res, 400, 'Payment is already confirmed.');
    db.prepare("UPDATE orders SET payment_status = 'confirmed', payment_method = ?, payment_reference = ?, payment_amount = ?, payment_confirmed_at = ?, updated_at = ? WHERE id = ?")
      .run(str(b.method, 80) || o.payment_method, str(b.reference, 200) || o.payment_reference, numOrNull(b.amount) ?? o.payment_amount ?? o.quote_total, t, t, o.id);
    setOrderStatus(o.id, 'payment_confirmed', `Payment confirmed${b.reference ? ' — reference: ' + str(b.reference, 200) : ''}. Order complete.`);
  } else {
    return bad(res, 400, 'action must be "pending" or "confirm".');
  }
  res.json(orderFull(o.id));
});

// ---------- messages (outbox) ----------
app.get('/api/messages', (req, res) => {
  const rows = db.prepare(`SELECT m.*, o.order_number, o.title AS order_title, o.status AS order_status
    FROM messages m LEFT JOIN orders o ON o.id = m.order_id ORDER BY m.id DESC`).all();
  res.json(rows);
});

app.put('/api/messages/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(req.params.id));
  if (!m) return bad(res, 404, 'Message not found.');
  if (m.status === 'sent') return bad(res, 400, 'Sent messages cannot be edited.');
  const b = req.body || {};
  const to = b.to_email !== undefined ? str(b.to_email, 200) : m.to_email;
  if (to && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return bad(res, 400, 'Recipient email is not valid.');
  db.prepare('UPDATE messages SET to_email=?, subject=?, body=?, updated_at=? WHERE id=?')
    .run(to, b.subject !== undefined ? str(b.subject, 300) : m.subject, b.body !== undefined ? str(b.body, 20000) : m.body, now(), m.id);
  res.json(db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id));
});

app.post('/api/messages/:id/queue', (req, res) => {
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(req.params.id));
  if (!m) return bad(res, 404, 'Message not found.');
  if (m.status === 'sent') return bad(res, 400, 'Already sent.');
  if (!m.to_email) return bad(res, 400, 'Add a recipient email before queueing.');
  db.prepare("UPDATE messages SET status = 'queued', error = '', updated_at = ? WHERE id = ?").run(now(), m.id);
  const order = getOrder(m.order_id);
  addActivity(m.order_id, 'draft', `${m.kind === 'buyer_quote' ? 'Quote email' : 'Supplier outreach'} for ${m.to_name || m.to_email} queued for sending.${order ? '' : ''}`);
  res.json(db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id));
});

app.post('/api/messages/:id/send', ah(async (req, res) => {
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(req.params.id));
  if (!m) return bad(res, 404, 'Message not found.');
  if (m.status === 'draft' || m.status === 'failed') db.prepare("UPDATE messages SET status = 'queued', updated_at = ? WHERE id = ?").run(now(), m.id);
  const fresh = db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id);
  try {
    const sent = await sendMessageRecord(fresh, 'gmail');
    res.json(sent);
  } catch (e) {
    const failed = db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id);
    return res.status(e.code === 400 ? 400 : 502).json({ error: e.message, message: failed });
  }
}));

app.post('/api/messages/:id/mark-sent', (req, res) => {
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(req.params.id));
  if (!m) return bad(res, 404, 'Message not found.');
  if (m.status === 'sent') return bad(res, 400, 'Already sent.');
  if (m.status === 'queued') {
    // sendMessageRecord requires queued for gmail; manual path accepts any non-sent state.
    const done = sendMessageRecord(m, 'manual');
    return done.then((fresh) => res.json(fresh)).catch((e) => bad(res, e.code || 500, e.message));
  }
  db.prepare("UPDATE messages SET status = 'queued', updated_at = ? WHERE id = ?").run(now(), m.id);
  return sendMessageRecord(db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id), 'manual').then((fresh) => res.json(fresh)).catch((e) => bad(res, e.code || 500, e.message));
});

app.post('/api/messages/:id/restore', (req, res) => {
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(req.params.id));
  if (!m) return bad(res, 404, 'Message not found.');
  if (m.status !== 'discarded') return bad(res, 400, 'Only discarded messages can be restored.');
  db.prepare("UPDATE messages SET status = 'draft', updated_at = ? WHERE id = ?").run(now(), m.id);
  res.json(db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id));
});

app.post('/api/messages/:id/discard', (req, res) => {
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(req.params.id));
  if (!m) return bad(res, 404, 'Message not found.');
  if (m.status === 'sent') return bad(res, 400, 'Sent messages cannot be discarded.');
  db.prepare("UPDATE messages SET status = 'discarded', updated_at = ? WHERE id = ?").run(now(), m.id);
  res.json(db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id));
});

app.post('/api/messages/send-queued', ah(async (req, res) => {
  const queued = db.prepare("SELECT * FROM messages WHERE status = 'queued' ORDER BY id").all();
  const results = [];
  for (const m of queued) {
    try {
      const sent = await sendMessageRecord(m, 'gmail');
      results.push({ id: m.id, ok: true, to: m.to_email });
    } catch (e) {
      results.push({ id: m.id, ok: false, to: m.to_email, error: e.message });
    }
  }
  res.json({ results });
}));

// ---------- settings ----------
const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS);
app.get('/api/settings', (req, res) => {
  res.json({ settings: publicSettings(), gmail: gmailStatus(req) });
});

app.put('/api/settings', (req, res) => {
  const b = req.body || {};
  const updates = {};
  for (const k of SETTING_KEYS) {
    if (b[k] === undefined) continue;
    let v = str(b[k], k === 'payment_instructions' ? 2000 : 500);
    if (k === 'outreach_mode' && !['review', 'automatic'].includes(v)) return bad(res, 400, 'outreach_mode must be "review" or "automatic".');
    if (['quote_valid_days', 'markup_percent', 'tax_percent', 'default_shipping', 'match_count'].includes(k)) {
      const n = Number(v);
      const max = k === 'quote_valid_days' ? 365 : k === 'match_count' ? 8 : k === 'match_count' ? 8 : 100000;
      if (!Number.isFinite(n) || n < 0 || n > max) return bad(res, 400, `${k} is out of range.`);
      if (k === 'match_count' && n < 1) return bad(res, 400, 'match_count must be at least 1.');
      v = String(n);
    }
    if (['quote_counter', 'order_counter'].includes(k)) continue; // managed by the app
    updates[k] = v;
  }
  for (const [k, v] of Object.entries(updates)) setSetting(k, v);
  res.json({ settings: publicSettings(), gmail: gmailStatus(req) });
});

// ---------- Gmail OAuth ----------
app.get('/auth/google', (req, res) => {
  if (!gmailConfig().configured) return res.redirect('/?gmail=not_configured#/settings');
  const state = crypto.randomBytes(16).toString('hex');
  res.setHeader('Set-Cookie', `gmail_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`);
  res.redirect(buildAuthUrl(req, state));
});

app.get('/auth/google/callback', ah(async (req, res) => {
  const { code, state, error } = req.query;
  const saved = parseCookies(req).gmail_state;
  res.setHeader('Set-Cookie', 'gmail_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  if (error) return res.redirect('/?gmail=denied#/settings');
  if (!code || !state || !saved || state !== saved) return res.redirect('/?gmail=error#/settings');
  try {
    await handleOAuthCallback(req, String(code));
    return res.redirect('/?gmail=connected#/settings');
  } catch (e) {
    setSetting('gmail_last_error', String(e.message || e));
    return res.redirect('/?gmail=error#/settings');
  }
}));

app.post('/api/gmail/disconnect', (req, res) => {
  disconnectGmail();
  res.json({ settings: publicSettings(), gmail: gmailStatus(req) });
});

// ---------- fallbacks ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(err.code && Number.isInteger(err.code) && err.code < 600 ? err.code : 500).json({ error: err.message || 'Server error' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Spvzz Telecom Supply running on http://0.0.0.0:${PORT}`);
  console.log(`Mode: ${IS_PRODUCTION ? 'production' : 'development'} | Data file: ${DB_PATH}`);
  console.log(`Gmail OAuth: ${gmailConfig().configured ? 'configured' : 'not configured (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)'}`);
  console.log(`Password gate: ${APP_PASSWORD ? 'on' : 'off (set APP_PASSWORD to enable)'}`);
});
