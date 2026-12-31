// Prepares the two large public files that are not stored as single files in the repo:
// - public/app.js: joined from build/parts/app.js.aa ... .ad when the file is missing
// - public/us-states.json: downloaded from a pinned public source when the file is missing
//   (if the download fails, a small empty map is written so the app still works)
// Runs from `npm start` (prestart) and from the Dockerfile. Uses Node built-ins only.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const APP_JS = path.join(PUBLIC_DIR, 'app.js');
const US_STATES = path.join(PUBLIC_DIR, 'us-states.json');
const APP_PARTS = ['app.js.aa', 'app.js.ab', 'app.js.ac', 'app.js.ad'].map((n) => path.join(ROOT, 'build', 'parts', n));

const APP_SHA256 = '26f66b36d5e025b4a00c6e3553398cb407c5312489b2ebbc927e5d4b62f6ff84';
const US_STATES_URL = 'https://raw.githubusercontent.com/PublicaMundi/MappingAPI/master/data/geojson/us-states.json';
const US_STATES_SHA256 = '6f23ed91fce2c25d57c01d83225342ba40258e9571c486c3999bd827c80d193b';
const US_STATES_FALLBACK = '{"type":"FeatureCollection","features":[]}\n';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const hasContent = (file) => existsSync(file) && statSync(file).size > 0;

mkdirSync(PUBLIC_DIR, { recursive: true });

// --- public/app.js ---
if (hasContent(APP_JS)) {
  console.log('[prepare] public/app.js is already present.');
} else {
  const missing = APP_PARTS.filter((p) => !existsSync(p));
  if (missing.length) {
    console.error('[prepare] public/app.js is missing, and these parts are missing too: ' + missing.map((p) => path.relative(ROOT, p)).join(', '));
    process.exit(1);
  }
  const data = Buffer.concat(APP_PARTS.map((p) => readFileSync(p)));
  const hash = sha256(data);
  if (hash !== APP_SHA256) {
    console.error('[prepare] Joined public/app.js failed the hash check: ' + hash);
    process.exit(1);
  }
  writeFileSync(APP_JS, data);
  console.log(`[prepare] Built public/app.js from ${APP_PARTS.length} parts (${data.length} bytes).`);
}

// --- public/us-states.json ---
let hasUsStates = hasContent(US_STATES);
if (hasUsStates) {
  // A fallback from an earlier failed download does not count: try again next start.
  try { if (readFileSync(US_STATES, 'utf8') === US_STATES_FALLBACK) hasUsStates = false; } catch { /* keep as present */ }
}
if (hasUsStates) {
  console.log('[prepare] public/us-states.json is already present.');
} else {
  let ok = false;
  try {
    const res = await fetch(US_STATES_URL, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = Buffer.from(await res.arrayBuffer());
    const hash = sha256(data);
    if (hash !== US_STATES_SHA256) throw new Error('hash mismatch: ' + hash);
    writeFileSync(US_STATES, data);
    console.log(`[prepare] Downloaded public/us-states.json (${data.length} bytes).`);
    ok = true;
  } catch (e) {
    console.warn('[prepare] Could not download public/us-states.json: ' + e.message);
  }
  if (!ok) {
    writeFileSync(US_STATES, US_STATES_FALLBACK);
    console.warn('[prepare] Wrote an empty map to public/us-states.json. The app works, but state outlines are not shown. Run again later to retry.');
  }
}
