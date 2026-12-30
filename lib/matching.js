// Score suppliers against the BOM items of an order.
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'per', 'each', 'box', 'roll', 'reel', 'ft', 'feet', 'pcs', 'unit', 'units', 'cable', 'wire', 'kit', 'set', 'new', 'type', 'grade', 'outdoor', 'indoor']);

function tokens(text) {
  return String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w));
}

export function matchSuppliers({ items, buyer, suppliers, limit = 8 }) {
  const buyerState = (buyer && buyer.state ? buyer.state : '').toUpperCase();
  const results = [];

  for (const s of suppliers) {
    let score = 0;
    const reasons = new Set();
    const cats = new Set([s.category, ...(s.categories || [])].filter(Boolean));
    const tags = (s.tags || []).map((t) => String(t).toLowerCase());
    const hay = [s.company, s.category, ...(s.categories || []), ...(s.tags || []), s.notes].join(' ').toLowerCase();

    for (const item of items) {
      const desc = String(item.description || '').toLowerCase();
      const itemTokens = tokens(desc);
      let itemScore = 0;

      if (item.category && cats.has(item.category)) {
        itemScore += 3;
        reasons.add(`${item.category} supply`);
      }
      for (const tag of tags) {
        const tagTokens = tokens(tag);
        if (tagTokens.length === 0) continue;
        const hits = tagTokens.filter((t) => desc.includes(t) || itemTokens.includes(t)).length;
        if (hits === tagTokens.length && hits > 0) {
          itemScore += 2;
          reasons.add(`Tag match: ${tag}`);
        } else if (hits > 0) {
          itemScore += 0.5;
        }
      }
      // Direct keyword overlap with the supplier profile (small weight).
      const overlap = itemTokens.filter((t) => hay.includes(t)).length;
      if (overlap > 0) itemScore += Math.min(overlap, 3) * 0.4;

      score += itemScore;
    }

    if (score <= 0) continue;
    if (buyerState && s.state && s.state.toUpperCase() === buyerState) {
      score += 1.5;
      reasons.add(`Same state as buyer (${buyerState})`);
    }
    if (s.email) score += 0.2; // easier to reach

    results.push({
      supplier_id: s.id,
      company: s.company,
      city: s.city,
      state: s.state,
      category: s.category,
      email: s.email,
      phone: s.phone,
      score: Math.round(score * 10) / 10,
      reasons: [...reasons].slice(0, 5),
      confirmed: false,
    });
  }

  results.sort((a, b) => b.score - a.score || a.company.localeCompare(b.company));
  return results.slice(0, Math.max(limit, 1));
}
