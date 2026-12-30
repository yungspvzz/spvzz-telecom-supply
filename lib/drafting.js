// Deterministic draft text: supplier outreach, quote math, and buyer quote email.
export const money = (n) => '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function fmtDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function todayISO() {
  return new Date().toISOString().slice(0, 10);
}
export function addDaysISO(days) {
  const d = new Date();
  d.setDate(d.getDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
}

function signature(settings) {
  const lines = ['Best regards,', settings.owner_name || 'Yung Spvzz', settings.company_name || 'Spvzz Telecom Supply'];
  const contact = [settings.reply_to, settings.company_phone, settings.company_website].filter(Boolean).join(' | ');
  if (contact) lines.push(contact);
  if (settings.company_address) lines.push(settings.company_address);
  return lines.join('\n');
}

function itemLine(item, i) {
  const unit = item.unit && item.unit !== 'ea' ? ' ' + item.unit : '';
  return `${i + 1}. ${item.qty}${unit} — ${item.description}`;
}

export function buildSupplierOutreach({ order, buyer, supplier, items, settings }) {
  const buyerLine = buyer
    ? `${buyer.company} (${buyer.type}${buyer.city || buyer.state ? ', ' + [buyer.city, buyer.state].filter(Boolean).join(', ') : ''})`
    : 'our buyer';
  const subject = `RFQ ${order.order_number}: ${order.title} — availability and pricing`;
  const lines = [
    `Hello ${supplier.company} team,`,
    '',
    `${settings.company_name} is sourcing telecom materials for ${buyerLine}. Please let us know if you can fulfill the request below.`,
    '',
    `Project: ${order.title}`,
    order.need_by ? `Need by: ${fmtDate(order.need_by)}` : 'Need by: to be confirmed',
    '',
    'Requested items:',
    ...items.map(itemLine),
    '',
    'Please reply with:',
    '1. Availability (in stock, or lead time) for each item.',
    '2. Your unit price per item and a freight estimate to the project state.',
    '3. How long your quote is valid.',
    '',
    'If any item is not a fit, please tell us which ones you can supply. Partial quotes are welcome.',
    '',
    signature(settings),
  ];
  if (settings.reply_to) lines.push('', `Reply to: ${settings.reply_to}`);
  return { subject, body: lines.join('\n'), to_email: supplier.email || '', to_name: supplier.company };
}

// Build priced quote lines. Price priority: manual unit_price > supplier unit_cost * (1 + markup) > 0.
export function computeQuote({ items, settings, shipping, tax }) {
  const markup = Number(settings.markup_percent || 0) / 100;
  const quoteItems = items.map((it) => {
    const qty = Number(it.qty) || 0;
    const cost = it.unit_cost != null && it.unit_cost !== '' ? Number(it.unit_cost) : null;
    let price = it.unit_price != null && it.unit_price !== '' ? Number(it.unit_price) : null;
    let basis = 'manual';
    if (price == null || Number.isNaN(price)) {
      if (cost != null && !Number.isNaN(cost)) {
        price = Math.round(cost * (1 + markup) * 100) / 100;
        basis = 'markup';
      } else {
        price = 0;
        basis = 'tbd';
      }
    }
    return {
      description: it.description,
      qty,
      unit: it.unit || 'ea',
      unit_cost: cost,
      unit_price: price,
      line_total: Math.round(qty * price * 100) / 100,
      price_basis: basis,
    };
  });
  const subtotal = Math.round(quoteItems.reduce((s, it) => s + it.line_total, 0) * 100) / 100;
  const ship = shipping != null && shipping !== '' ? Number(shipping) : Number(settings.default_shipping || 0);
  const taxRate = tax != null && tax !== '' ? Number(tax) : Number(settings.tax_percent || 0);
  const taxAmount = Math.round(subtotal * (taxRate / 100) * 100) / 100;
  const total = Math.round((subtotal + ship + taxAmount) * 100) / 100;
  const unpriced = quoteItems.filter((it) => it.price_basis === 'tbd').length;
  return { items: quoteItems, subtotal, shipping: ship, taxRate, tax: taxAmount, total, unpriced };
}

export function buildBuyerQuoteEmail({ order, buyer, quote, settings }) {
  const contactName = buyer && buyer.contact_name ? buyer.contact_name : 'team';
  const subject = `Quote ${order.quote_number} — ${order.title} (${settings.company_name})`;
  const lines = [
    `Hello ${buyer ? buyer.company : 'team'} ${contactName === 'team' ? 'team' : contactName},`.replace(' team team', ' team'),
    '',
    `Thank you for the opportunity to quote ${buyer && buyer.project_name ? buyer.project_name : order.title}. ${settings.company_name} is pleased to submit the following quote.`,
    '',
    `Quote number: ${order.quote_number}`,
    `Project: ${order.title}`,
    `Valid until: ${fmtDate(order.quote_valid_until)}`,
    '',
    'Quoted items:',
    ...quote.items.map((it, i) => `${i + 1}. ${it.qty}${it.unit && it.unit !== 'ea' ? ' ' + it.unit : ''} — ${it.description} @ ${money(it.unit_price)} = ${money(it.line_total)}`),
    '',
    `Subtotal: ${money(quote.subtotal)}`,
    `Shipping & handling: ${money(quote.shipping)}`,
    quote.tax ? `Tax: ${money(quote.tax)}` : null,
    `Total: ${money(quote.total)}`,
    '',
    `Payment terms: ${settings.payment_terms || 'Net 30 from invoice date'}`,
    settings.payment_instructions ? `Payment: ${settings.payment_instructions}` : null,
    '',
    'To accept, reply to this email with your purchase order or written approval. We will confirm the schedule and payment details right away.',
    '',
    signature(settings),
  ].filter((l) => l !== null);
  return { subject, body: lines.join('\n'), to_email: buyer ? buyer.contact_email || '' : '', to_name: buyer ? buyer.company : '' };
}
