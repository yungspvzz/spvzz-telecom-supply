// SQLite storage (Node's built-in node:sqlite). No native add-ons, no build step.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
// Default: data/app.db inside the project folder (the Repl workspace on Replit).
// A relative DATABASE_PATH is resolved from the project root, not the current folder.
const RAW_DB_PATH = process.env.DATABASE_PATH || path.join('data', 'app.db');
export const DB_PATH = path.isAbsolute(RAW_DB_PATH) ? RAW_DB_PATH : path.join(ROOT, RAW_DB_PATH);
mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Fiber',
  categories TEXT NOT NULL DEFAULT '[]',
  city TEXT DEFAULT '',
  state TEXT DEFAULT '',
  address TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  website TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  source_url TEXT DEFAULT '',
  lat REAL,
  lon REAL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS buyers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'ISP',
  city TEXT DEFAULT '',
  state TEXT DEFAULT '',
  project_name TEXT DEFAULT '',
  estimated_need TEXT DEFAULT '',
  timeline TEXT DEFAULT '',
  source_link TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Announced',
  notes TEXT DEFAULT '',
  contact_name TEXT DEFAULT '',
  contact_email TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number TEXT NOT NULL UNIQUE,
  buyer_id INTEGER REFERENCES buyers(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  need_by TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'request',
  bom_text TEXT DEFAULT '',
  bom_items TEXT NOT NULL DEFAULT '[]',
  matches TEXT NOT NULL DEFAULT '[]',
  selected_supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  quote_number TEXT DEFAULT '',
  quote_items TEXT NOT NULL DEFAULT '[]',
  quote_subtotal REAL NOT NULL DEFAULT 0,
  quote_shipping REAL NOT NULL DEFAULT 0,
  quote_tax REAL NOT NULL DEFAULT 0,
  quote_total REAL NOT NULL DEFAULT 0,
  quote_terms TEXT DEFAULT '',
  quote_valid_until TEXT DEFAULT '',
  quote_drafted_at TEXT DEFAULT '',
  quote_sent_at TEXT DEFAULT '',
  buyer_accepted_at TEXT DEFAULT '',
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  payment_method TEXT DEFAULT '',
  payment_reference TEXT DEFAULT '',
  payment_amount REAL,
  payment_requested_at TEXT DEFAULT '',
  payment_confirmed_at TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'supplier_outreach',
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  to_name TEXT DEFAULT '',
  to_email TEXT DEFAULT '',
  subject TEXT DEFAULT '',
  body TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  gmail_message_id TEXT DEFAULT '',
  gmail_thread_id TEXT DEFAULT '',
  error TEXT DEFAULT '',
  sent_at TEXT DEFAULT '',
  sent_via TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'note',
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

export const now = () => new Date().toISOString();

export function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : undefined;
}
export function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value == null ? '' : String(value));
}

export const DEFAULT_SETTINGS = {
  company_name: 'Spvzz Telecom Supply',
  owner_name: 'Yung Spvzz',
  reply_to: '',
  company_phone: '',
  company_address: '',
  company_website: '',
  quote_prefix: 'Q-',
  quote_valid_days: '14',
  markup_percent: '25',
  tax_percent: '0',
  default_shipping: '0',
  payment_terms: 'Net 30 from invoice date',
  payment_instructions: 'Please pay by ACH or check using the bank details on the invoice. Reply to this email with your payment reference so we can confirm your payment.',
  outreach_mode: 'review',
  match_count: '3',
  quote_counter: '1001',
  order_counter: '1001',
};

for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
  if (getSetting(k) === undefined) setSetting(k, v);
}

function parseJson(text, fallback) {
  try { return JSON.parse(text); } catch { return fallback; }
}

export function hydrateSupplier(row) {
  if (!row) return null;
  return { ...row, categories: parseJson(row.categories, []), tags: parseJson(row.tags, []) };
}
export function hydrateBuyer(row) {
  return row ? { ...row } : null;
}
export function hydrateOrder(row) {
  if (!row) return null;
  return {
    ...row,
    bom_items: parseJson(row.bom_items, []),
    matches: parseJson(row.matches, []),
    quote_items: parseJson(row.quote_items, []),
  };
}

// Seed once from the researched JSON files.
const supplierCount = db.prepare('SELECT COUNT(*) AS c FROM suppliers').get().c;
if (supplierCount === 0) {
  const seed = JSON.parse(readFileSync(path.join(ROOT, 'seed', 'suppliers.json'), 'utf8'));
  const ins = db.prepare(`INSERT INTO suppliers (company, category, categories, city, state, address, phone, email, website, notes, tags, source_url, lat, lon, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const t = now();
  for (const s of seed) {
    ins.run(s.company, s.category, JSON.stringify(s.categories || []), s.city || '', s.state || '', s.address || '', s.phone || '', s.email || '', s.website || '', s.notes || '', JSON.stringify(s.tags || []), s.source_url || '', s.lat ?? null, s.lon ?? null, t, t);
  }
  console.log(`Seeded ${seed.length} suppliers`);
}

const buyerCount = db.prepare('SELECT COUNT(*) AS c FROM buyers').get().c;
if (buyerCount === 0) {
  const seed = JSON.parse(readFileSync(path.join(ROOT, 'seed', 'buyers.json'), 'utf8'));
  const ins = db.prepare(`INSERT INTO buyers (company, type, city, state, project_name, estimated_need, timeline, source_link, status, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const t = now();
  for (const b of seed) {
    ins.run(b.company, b.type, b.city || '', b.state || '', b.project_name || '', b.estimated_need || '', b.timeline || '', b.source_link || '', b.status || 'Announced', b.notes || '', t, t);
  }
  console.log(`Seeded ${seed.length} buyers`);
}
