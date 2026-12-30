// One-time geocoding of suppliers for the map view, using OpenStreetMap Nominatim.
// Usage: node scripts/geocode.mjs   (rate limited to 1 request per second)
import { readFileSync, writeFileSync } from 'node:fs';

const suppliers = JSON.parse(readFileSync('seed/suppliers.json', 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const s of suppliers) {
  if (typeof s.lat === 'number' && typeof s.lon === 'number') continue;
  const q = s.address || [s.city, s.state, 'USA'].filter(Boolean).join(', ');
  let lat = null, lon = null;
  for (const query of [q, [s.city, s.state, 'USA'].filter(Boolean).join(', ')]) {
    if (!query) continue;
    try {
      const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=' + encodeURIComponent(query);
      const res = await fetch(url, { headers: { 'User-Agent': 'spvzz-telecom-supply/1.0 (seed geocoding)' } });
      const data = await res.json();
      if (Array.isArray(data) && data[0]) { lat = Number(data[0].lat); lon = Number(data[0].lon); break; }
    } catch (e) { console.error('fail', s.company, e.message); }
    await sleep(1100);
  }
  s.lat = lat; s.lon = lon;
  console.log(s.company, '->', lat, lon);
  await sleep(1100);
}
writeFileSync('seed/suppliers.json', JSON.stringify(suppliers, null, 2));
console.log('done');
