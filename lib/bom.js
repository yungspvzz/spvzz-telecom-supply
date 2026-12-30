// Bill of materials (BOM) parsing and category guessing.
export const CATEGORIES = ['Cable', 'Fiber', 'Connectors', 'Enclosures', 'Antennas', 'Racks', 'Power', 'Tools', 'Test Equipment', 'Broadband Supplies', 'Passive Components'];

// Keyword -> category rules, checked in order.
const RULES = [
  ['Test Equipment', ['otdr', 'power meter', 'light source', 'visual fault', 'vfl', 'tester', 'test set', 'fusion splicer', 'inspection', 'scope', 'certifier', 'tone generator']],
  ['Tools', ['tool', 'cleaver', 'splice kit', 'stripper', 'crimper', 'ladder', 'puller', 'rodder', 'blade', 'connector cleaner', 'cassette', 'tool kit']],
  ['Antennas', ['antenna', 'sector', 'panel antenna', 'dish', 'microwave', 'radio', 'cpe', 'wisp', 'tower', 'small cell', 'das ', 'omni', 'yagi', 'splitter', 'feeder']],
  ['Power', ['power', 'rectifier', 'battery', 'batteries', 'ups', 'fuse', 'breaker', 'dc plant', 'generator', 'busbar', 'pdu', 'converter', 'inverter', 'grounding', 'ground bar']],
  ['Racks', ['rack', 'cabinet', 'panel', 'shelf', 'cable manager', 'cable tray', 'tray', 'bracket', 'mount', 'enclosure r', 'ladder rack', 'patch panel', 'odin']],
  ['Enclosures', ['enclosure', 'closure', 'handhole', 'vault', 'pedestal', 'splice case', 'terminal', 'cross-connect', 'crossbox', 'cabinet', 'hut', 'housings', 'buried closure', 'aerial closure', 'ont box']],
  ['Connectors', ['connector', 'pigtail', 'adapter', 'sc ', 'lc ', 'mpo', 'mtp', 'plc', 'splitter', 'attenuator', 'coupler', 'termination', 'jumper', 'patch cord', 'splice', 'clamp', 'wire clamp', 'drop clamp', 'fttx connector', 'apc', 'upc']],
  ['Fiber', ['fiber', 'fibre', 'optical', 'single-mode', 'single mode', 'multimode', 'multimode', 'smf', 'os2', 'om3', 'om4', 'opgw', 'adss', 'drop cable', 'microduct', 'micro duct', 'microfiber', 'ftth', 'fttx']],
  ['Cable', ['cable', 'coax', 'coaxial', 'copper', 'cat5', 'cat6', 'cat 6', 'conduit', 'duct', 'innerduct', 'wire', 'tracer wire', 'strand', 'messenger']],
  ['Broadband Supplies', ['broadband', 'splitter', 'tap', 'node', 'amplifier', 'cmts', 'onu', 'olt', 'ont', 'router', 'switch', 'transceiver', 'sfp', 'qsfp', 'modem', 'gateway', 'fixed wireless']],
  ['Passive Components', ['attenuator', 'filter', 'diplexer', 'tap', 'coupler', 'passive', 'balun', 'terminator', 'load']],
];

export function guessCategory(text) {
  const t = ' ' + String(text || '').toLowerCase() + ' ';
  for (const [cat, words] of RULES) {
    if (words.some((w) => t.includes(w))) return cat;
  }
  return '';
}

// Parse free-form BOM text. One item per line. Accepted forms:
//   10 x 144F single-mode outdoor fiber cable
//   10, 144F single-mode outdoor fiber cable
//   qty: 10 | 144F single-mode outdoor fiber cable
//   500 ft | OSP fiber cable | Fiber
//   OSP fiber cable            (qty defaults to 1)
export function parseBom(text) {
  const items = [];
  const lines = String(text || '').split(/\r?\n/);
  for (const raw of lines) {
    let line = raw.trim().replace(/^[-*•]\s*/, '').replace(/^\d+[.)]\s+/, '');
    if (!line) continue;
    let qty = 1, unit = 'ea', description = '', category = '';

    if (line.includes('|')) {
      const parts = line.split('|').map((p) => p.trim()).filter((p) => p !== '');
      if (parts.length >= 2) {
        // qty | unit | desc [| category]  OR  desc | qty [| category]
        const firstNum = Number(parts[0].replace(/[^\d.]/g, ''));
        if (parts[0] !== '' && !Number.isNaN(firstNum) && /\d/.test(parts[0])) {
          qty = firstNum;
          let idx = 1;
          if (parts[1] && /^(ea|each|pcs|pc|ft|feet|m|miles?|rolls?|reels?|boxes?|box|sets?|kits?|units?|pair|pairs)$/i.test(parts[1])) {
            unit = parts[1]; idx = 2;
          }
          description = parts[idx] || '';
          category = parts[idx + 1] || '';
        } else {
          description = parts[0];
          const idx = parts.findIndex((p, i) => i > 0 && /\d/.test(p));
          if (idx > 0) qty = Number(parts[idx].replace(/[^\d.]/g, '')) || 1;
          const catPart = parts.slice(1).find((p) => CATEGORIES.some((c) => c.toLowerCase() === p.toLowerCase()));
          if (catPart) category = catPart;
        }
      }
    }
    if (!description) {
      const m = line.match(/^(?:qty[:\s]*)?(\d[\d,]*(?:\.\d+)?)\s*(?:(ea|each|pcs|pc|ft|feet|m|miles?|rolls?|reels?|boxes?|box|sets?|kits?|units?|pair|pairs)\b)?\s*(?:x|×|\*|,)?\s+(.*)$/i);
      if (m && m[3]) {
        qty = Number(m[1].replace(/,/g, '')) || 1;
        unit = (m[2] || 'ea').toLowerCase();
        description = m[3].trim();
      } else {
        const m2 = line.match(/^(?:qty[:\s]*(\d+)\s+)?(.*)$/i);
        qty = m2 && m2[1] ? Number(m2[1]) : 1;
        description = m2 ? m2[2].trim() : line;
      }
    }
    if (!description) continue;
    const cat = CATEGORIES.find((c) => c.toLowerCase() === String(category).toLowerCase()) || guessCategory(description);
    items.push({ id: items.length + 1, qty, unit, description, category: cat, unit_cost: null, unit_price: null });
  }
  return items;
}
