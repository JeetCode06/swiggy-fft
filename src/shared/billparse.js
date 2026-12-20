// Turn the text read off a restaurant bill (OCR) into lines people can put their names on.
// Pure and deterministic: the host always reviews the result before anyone pays.
//
//   "Chicken Biryani   2  260  520.00"  -> { name: 'Chicken Biryani', qty: 2, pricePaise: 52000, kind: 'item' }
//   "CGST 2.5%           34.50"         -> { name: 'CGST 2.5%', kind: 'shared' }   (split between everyone)
//   "Grand Total       1518.00"         -> printedTotalPaise: 151800
//   "Discount          -100.00"         -> adjustPaise: -10000                     (spread over everyone)

const SKIP = /\b(bill\s*no|bill\s*#|invoice|table|tbl|date|time|gstin|gst\s*no|fssai\w*|phone|ph\b|mob|mobile|cashier|captain|steward|waiter|server|guest|pax|covers|thank|visit|www|http|kot|order\s*no|token|counter|address|road|street|nagar|state code|hsn|sac\b|e\s*&\s*o|subject to)\b/i;
const TOTAL = /\b(grand\s*total|net\s*(amount|total|payable|amt)|total\s*(amount|payable|due|amt)|amount\s*(payable|due)|bill\s*amount|to\s*pay|payable)\b|^\s*total\b/i;
const SUBTOTAL = /\b(sub\s*-?\s*total|item\s*total|food\s*total|gross\s*(amount|total)?|total\s*before)\b/i;
const ADJUST = /\b(discount|disc\b|less\b|coupon|offer|promo|round(ed)?\s*(off|of)|roundoff|r\/o)\b/i;
// Shared by everyone, evenly: taxes and charges, and water.
const HEADER = /^\s*(item|items|description|particulars|qty|quantity|rate|price|amount|amt)(\s+(item|items|description|particulars|qty|quantity|rate|price|amount|amt|value))+\s*$/i;

const money = (s) => {
  // "1,380.00" -> 1380, "34.50" -> 34.5, "520" -> 520; OCR sometimes reads 0 as O.
  const t = String(s).replace(/[Oo](?=\d)|(?<=\d)[Oo]/g, '0').replace(/,(?=\d{3}\b)/g, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const paise = (r) => Math.round(r * 100);
const tidy = (s) => s.replace(/[|_~`*•·]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–:.]+|[\s\-–:.]+$/g, '').trim();
// "BUTTER NAAN" -> "Butter Naan", but short codes like CGST, VAT and BBQ stay as they are.
const titleCase = (s) => (/[a-z]/.test(s) ? s : s.replace(/[A-Z]+/g, (w) => (w.length <= 4 && !/^(ROLL|SOUP|RICE|NAAN|TEA|DAL|FISH|EGG|VEG|MILK|CAKE|DOSA|IDLI|VADA|LIME|SODA|MEAL|BEEF|PORK|KING|HOT|COLD|ICED|MINI|HALF|FULL)$/.test(w) ? w : w[0] + w.slice(1).toLowerCase())));

// Bits of the table, the bill folder or a shadow that OCR reads as stray marks at the edges of a line.
function cleanEdges(raw) {
  let t = raw.replace(/[\u2014\u2013]{2,}|_{2,}|-{3,}|={2,}|\.{4,}/g, ' ').replace(/\t/g, '    ');
  for (let i = 0; i < 4; i++) {
    const before = t;
    t = t.replace(/\s{2,}(\S{1,3})\s*$/, (m0, tok) => (/^\d{2,3}$/.test(tok) ? m0 : '')) // "220.00   §", "   E", "   “3" (but keep a price like "  20")
      .replace(/([.,]\d{2})\s+[^\d\s]{1,4}\s*$/, '$1') // "220.00 f&."
      .replace(/^\s*\S{1,2}\s{2,}(?=[a-z(])/i, '') // ")      Item", "}    Cashier"
      .replace(/\s+[^\w\s₹¥%().,-]+\s*$/, '') // trailing symbols
      .replace(/^\s*[^\w\s(₹¥]+\s*/, ''); // leading symbols
    if (t === before) break;
  }
  // "SGST 2.5%   85.7%": with the rate already on the line, a final "%" after one decimal is a misread 5.
  if (/\d\s*%.*\s\d+[.,]\d%\s*$/.test(t)) t = t.replace(/(\d+[.,]\d)%\s*$/, '$15');
  return t;
}
// GSTIN, FSSAI and other codes mixing letters and digits are never dishes.
const CODE = /\b(?=[a-z\d]*\d)(?=[a-z\d]*[a-z])[a-z\d]{8,}\b/i;
const QTYLINE = /\btotal\s*(qty|quantity|items?)\b|\bno\.?\s*of\s*items\b|\bitems?\s*:/i;
// Tax and charges are shared in proportion to what each person ate, never tapped like a dish.
const CHARGE = /\b(c\s*gst|s\s*gst|i\s*gst|u\s*gst|gst|vat|cess|tax|service\s*(charge|chg|tax)|s\.?\s*c\.?\b|packing|packaging|parcel|container)\b/i;
// Water is had by the whole table, so it is split evenly between everyone.
const WATER = /\b(water|mineral|bisleri|aquafina|kinley)\b/i;
/** 'tax' (shared by what each person had), 'shared' (split evenly) or 'item' (tapped by whoever had it). */
export const lineKind = (name, pct = /\d\s*%/.test(name)) => (WATER.test(name) ? 'shared' : CHARGE.test(name) || pct ? 'tax' : 'item');
const TAXNAME = /\b(c\s*gst|s\s*gst|i\s*gst|u\s*gst|gst|vat|cess|tax)\b/i;
// Lines made only of bill words ("Bill Total", "NET :", "Amount Paid", "G.Total", an OCR'd "T0TAL") are never dishes.
// What they are decides where they go: the printed total, the subtotal, a payment line, or the sum of the taxes.
const BW_TOTAL = new Set(['total', 'grand', 'gr', 'g', 'net', 'nett', 'final', 'bill', 'order', 'rounded', 'round', 'amount', 'amt', 'payable', 'pay', 'to', 'due', 'value', 'rs', 'inr', 'incl', 'including', 'inclusive', 'of', 'all', 'the', 'sum', 'invoice']);
const BW_SUB = new Set(['sub', 'subtotal', 'item', 'items', 'food', 'gross', 'taxable', 'before']);
const BW_PAY = new Set(['cash', 'card', 'upi', 'paid', 'change', 'tendered', 'tender', 'settlement', 'settled', 'balance', 'returned', 'received', 'gpay', 'paytm', 'phonepe', 'credit', 'debit', 'visa', 'mastercard', 'online', 'mode', 'payment']);
const BW_TAX = new Set(['tax', 'taxes', 'gst', 'cgst', 'sgst', 'vat']);
const BW_WORDS = new Set(['in', 'words', 'only', 'rupees']);
const CORE = ['total', 'grand', 'amount', 'payable', 'subtotal', 'taxable']; // long enough to forgive one misread letter
const near1 = (a, b) => { // edit distance at most 1
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
};
/** 'total' | 'subtotal' | 'pay' | 'taxsum' when the text is only bill words, else null. */
export function billLine(text) {
  const toks = String(text || '').toLowerCase().replace(/[0o](?=[a-z])|(?<=[a-z])0/g, 'o').replace(/(?<=[a-z])[1|!]/g, 'l').replace(/@/g, 'a')
    .replace(/[^a-z0-9%]+/g, ' ').split(' ').filter((t) => t && !/^[\d.%]+$/.test(t));
  if (!toks.length) return null;
  const fix = (t) => (t.length >= 5 && !BW_TOTAL.has(t) && !BW_SUB.has(t) ? CORE.find((w) => near1(t, w)) || t : t);
  const words = toks.map(fix);
  const known = (t) => BW_TOTAL.has(t) || BW_SUB.has(t) || BW_PAY.has(t) || BW_TAX.has(t) || BW_WORDS.has(t) || t === 'qty' || t === 'quantity';
  if (!words.every(known)) return null;
  if (words.some((t) => BW_PAY.has(t) || t === 'words')) return 'pay';
  if (words.some((t) => BW_SUB.has(t))) return 'subtotal';
  if (words.some((t) => BW_TAX.has(t)) && !words.some((t) => t.startsWith('incl'))) return words.some((t) => t === 'total' || t === 'sum') ? 'taxsum' : null; // "Total incl. GST" is the total
  return words.some((t) => ['total', 'net', 'nett', 'amount', 'amt', 'payable', 'pay', 'due', 'grand', 'final', 'sum'].includes(t)) ? 'total' : null;
}

const NOTNAME = /\b(sub|total|qty|quantity|thank|thanks|visit|again|amount|amt|item|items|rate|price|tax|gst|bill|cash|card|upi|paid|change|balance|signature|customer|name)\b/i;
const VARIANT = /^(\(.{1,24}\)?|(half|full|qtr|quarter|large|small|medium|regular|plate|pcs?|piece|boneless|dry|gravy)\b.{0,16})$/i;

export function parseBillText(text) {
  const lines = [];
  let printedTotalPaise = null, subtotalPaise = null, adjustPaise = 0;
  const skipped = [], notes = [];
  let last = null; // the dish just read, so "(Qtr)" on the next line joins its name
  const taxSums = []; // "Total Tax 34.00": the taxes added up, used only if the bill lists no tax lines
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = cleanEdges(raw).replace(/₹|¥|£|€|\brs\.?(?=\s|\d)|\binr\b/gi, ' ').trim();
    if (!line || !/[a-z]/i.test(line)) { continue; }
    // The amount is the last number on the line, standing on its own (not the end of a code like "...G1Z7").
    const m = line.match(/(?:^|\s|:)([+-]?\s*\d[\d,]*(?:[.,]\d{1,2})?)\s*-?\s*$/);
    if (!m) {
      const words = tidy(line);
      const wrapped = /^[a-z][a-z'&-]*( [a-z][a-z'&-]*){0,2}$/i.test(words) && words.length <= 22 && !NOTNAME.test(words);
      if (last && (VARIANT.test(line) || wrapped) && !TOTAL.test(line) && !SUBTOTAL.test(line) && !SKIP.test(line) && !HEADER.test(line)) { last.name = `${last.name} ${titleCase(words)}`.slice(0, 60); last.kind = lineKind(last.name); } // "Packaged Drinking / Water"
      last = null; continue;
    }
    const numText = m[1].replace(/\s/g, '');
    const amount = money(numText);
    if (amount == null) continue;
    let head = line.slice(0, m.index + (m[0].length - m[0].trimStart().length)).trim().replace(/[:\s]+$/, '');
    last = null;
    if (HEADER.test(line)) continue;
    if (QTYLINE.test(head)) { if (/[.,]\d{2}$/.test(numText) || amount > 50) subtotalPaise = paise(Math.abs(amount)); continue; }
    const bl = billLine(head);
    if (bl === 'pay') { skipped.push(raw.trim()); continue; }
    if (bl === 'taxsum') { taxSums.push(paise(Math.abs(amount))); continue; }
    if (bl === 'subtotal') { subtotalPaise = paise(Math.abs(amount)); continue; }
    if (bl === 'total') { printedTotalPaise = Math.max(printedTotalPaise || 0, paise(Math.abs(amount))); continue; }
    if (TOTAL.test(head) && !SUBTOTAL.test(head)) { printedTotalPaise = Math.max(printedTotalPaise || 0, paise(Math.abs(amount))); continue; }
    if (SUBTOTAL.test(head)) { subtotalPaise = paise(Math.abs(amount)); continue; }
    if (ADJUST.test(head)) { adjustPaise += /round/i.test(head) ? paise(amount) : -paise(Math.abs(amount)); continue; }
    if (SKIP.test(head) || CODE.test(head)) { skipped.push(raw.trim()); continue; }
    if (amount <= 0 || amount >= 100000) { if (amount > 0) skipped.push(raw.trim()); continue; } // licence numbers, phone numbers
    // A lone digit is almost always a stray mark; real prices have two digits or paise.
    if (/^\d$/.test(numText)) { skipped.push(raw.trim()); continue; }
    // "Name  qty  rate  amount": when qty × rate is the amount, keep the quantity.
    let qty = 1;
    const tail = head.match(/\s(\d{1,2})\s+(\d[\d,]*(?:\.\d{1,2})?)\s*$/);
    if (tail && Math.abs(Number(tail[1]) * money(tail[2]) - amount) < 0.6) { qty = Number(tail[1]); head = head.slice(0, tail.index); }
    else { const q = head.match(/\s(?:x\s*)?(\d{1,2})\s*$/i); if (q && Number(q[1]) > 0 && Number(q[1]) <= 30 && head.slice(0, q.index).match(/[a-z]{3}/i)) { qty = Number(q[1]); head = head.slice(0, q.index); } }
    head = head.replace(/^\d{1,3}[.)]\s+/, ''); // "1." serial numbers
    { const sn = head.match(/^\d{1,3}\s+(?=.*[a-z]{4})/i); if (sn) head = head.slice(sn[0].length); } // "3 Chicken Biryani"; "7 Up" stays
    let name = titleCase(tidy(head));
    name = name.charAt(0).toUpperCase() + name.slice(1);
    const letters = name.replace(/[^a-z]/gi, '').length;
    // Names need a real word, and to be mostly letters (not a smudge read as "Ohh itn a—").
    const junk = name.replace(/[a-z\d\s.%@()&/+'-]/gi, '').length;
    if (letters < 2 || !(/[a-z]{3}/i.test(name) || /^\d{1,2} [a-z]{2}$/i.test(name)) || junk > letters * 0.3) { skipped.push(raw.trim()); continue; } // "7 Up" is a drink
    const pct = /\d\s*%/.test(name); // "CGST 2.5%", "Service Chg 5%", even when OCR smudges the letters
    const l = { name: name.slice(0, 60), qty, pricePaise: paise(amount), kind: lineKind(name, pct), tax: TAXNAME.test(name) || (pct && !/serv|svc|chg|charge/i.test(name)) };
    lines.push(l);
    if (l.kind === 'item') last = l;
  }
  // A line with no label we know whose amount is everything above it added up is a total (or subtotal) we couldn't read.
  sumLines(lines, adjustPaise, printedTotalPaise, (kind, p) => { if (kind === 'total') printedTotalPaise = Math.max(printedTotalPaise || 0, p); else subtotalPaise = subtotalPaise ?? p; }, notes);
  // "Total Tax" with no CGST/SGST lines: that is the tax line.
  if (taxSums.length && !lines.some((l) => l.kind === 'tax' && l.tax)) {
    const dishes = lines.reduce((t, l) => t + l.pricePaise, 0);
    if (taxSums[0] < dishes * 0.5) lines.push({ name: 'Tax', qty: 1, pricePaise: taxSums[0], kind: 'tax', tax: true });
    else printedTotalPaise = printedTotalPaise ?? taxSums[0]; // too big to be tax: a total read as "Total Tax"
  }
  // Some bills print GST for information only: the dishes already include it, so the total equals the dishes.
  const taxes = lines.filter((l) => l.kind === 'tax' && l.tax);
  if (taxes.length) {
    const all = lines.reduce((t, l) => t + l.pricePaise, 0) + adjustPaise;
    const noTax = all - taxes.reduce((t, l) => t + l.pricePaise, 0);
    const target = printedTotalPaise ?? null;
    if (target && Math.abs(noTax - target) <= 100 && Math.abs(all - target) > 100) {
      for (const t of taxes) lines.splice(lines.indexOf(t), 1);
      notes.push('Tax is already included in the prices on this bill.');
    }
  }
  const sum = lines.reduce((t, l) => t + l.pricePaise, 0) + adjustPaise;
  const warnings = [];
  if (!lines.length) warnings.push("Couldn't find any dishes on that photo. Try again in better light, flat and close, or type the bill in.");
  else if (printedTotalPaise && Math.abs(sum - printedTotalPaise) > 100) warnings.push(`The lines add up to ₹${(sum / 100).toFixed(2)} but the bill says ₹${(printedTotalPaise / 100).toFixed(2)}. Check for a missed or misread line.`);
  for (const l of lines) delete l.tax;
  return { lines, printedTotalPaise, subtotalPaise, adjustPaise, warnings, skipped, notes };
}

/**
 * Take out an item line that is really the bill's subtotal or total under a label we couldn't read: its amount is
 * every line above it added up. Only when that is the sure reading: leaving it out makes the lines match the printed
 * total, or (with no printed total) it equals the dishes and taxes above it. A Family Platter that happens to cost
 * the same as two other dishes stays a dish.
 */
function sumLines(lines, adjustPaise, printedTotal, found, notes) {
  const sumOf = (ls) => ls.reduce((t, x) => t + x.pricePaise, 0);
  for (let k = lines.length - 1; k >= 0; k--) {
    const l = lines[k];
    if (l.kind !== 'item' || l.qty !== 1 || lines.slice(k + 1).some((x) => x.kind === 'item')) continue;
    const before = lines.slice(0, k);
    if (before.filter((x) => x.kind === 'item').length < 2) continue;
    const dishes = sumOf(before.filter((x) => x.kind !== 'tax')), all = sumOf(before) + adjustPaise;
    const rest = sumOf(lines) - l.pricePaise + adjustPaise;
    let kind = null;
    if (printedTotal) {
      if (Math.abs(rest - printedTotal) <= 100 && Math.abs(rest + l.pricePaise - printedTotal) > 100 && (Math.abs(l.pricePaise - dishes) <= 100 || Math.abs(l.pricePaise - all) <= 100)) kind = Math.abs(l.pricePaise - all) <= 100 && before.some((x) => x.kind === 'tax') ? 'total' : 'subtotal';
    } else if (before.some((x) => x.kind === 'tax') && Math.abs(l.pricePaise - all) <= 100) kind = 'total';
    if (!kind) continue;
    lines.splice(k, 1);
    found(kind, l.pricePaise);
    notes.push(`"${l.name}" is the bill's ${kind}, not a dish, so it was left out.`);
  }
}

/**
 * The same result, from a bill a vision model has already read into fields:
 * { items: [{ name, qty, amount }], charges: [{ name, amount }], roundOff, discount, subtotal, total, taxIncluded }.
 * Numbers can come back as strings ("1,990.00"); anything missing is treated as absent.
 */
export function fromStructured(o) {
  const num = (v) => { const n = typeof v === 'number' ? v : money(String(v ?? '').replace(/[₹\s]|rs\.?/gi, '')); return Number.isFinite(n) ? n : 0; };
  const nm = (v) => { const t = titleCase(tidy(String(v || ''))); return (t.charAt(0).toUpperCase() + t.slice(1)).slice(0, 60); };
  const lines = [], notes = [];
  let total = num(o?.total) > 0 ? num(o.total) : 0, sub = num(o?.subtotal) > 0 ? num(o.subtotal) : 0;
  const taxSums = [];
  const billWord = (name, amount) => { // a total or payment the model put in the wrong list
    const b = billLine(name);
    if (b === 'total') total = total || amount; else if (b === 'subtotal') sub = sub || amount; else if (b === 'taxsum') taxSums.push(amount);
    return !!b;
  };
  for (const it of Array.isArray(o?.items) ? o.items : []) {
    const name = nm(it?.name), amount = num(it?.amount);
    if (!name || amount <= 0 || billWord(name, amount)) continue;
    const qty = Math.min(50, Math.max(1, Math.round(num(it?.qty)) || 1));
    lines.push({ name, qty, pricePaise: paise(amount), kind: lineKind(name) });
  }
  const taxes = [];
  for (const c of Array.isArray(o?.charges) ? o.charges : []) {
    const name = nm(c?.name), amount = num(c?.amount);
    if (!name || amount <= 0 || billWord(name, amount)) continue;
    const l = { name, qty: 1, pricePaise: paise(amount), kind: WATER.test(name) ? 'shared' : 'tax' };
    lines.push(l);
    if (TAXNAME.test(name) || (/\d\s*%/.test(name) && !/serv|svc|chg|charge/i.test(name))) taxes.push(l);
  }
  const adjustPaise = paise(num(o?.roundOff)) - paise(Math.abs(num(o?.discount)));
  if (taxSums.length && !taxes.length) {
    const dishes = lines.reduce((t, l) => t + l.pricePaise, 0);
    if (paise(taxSums[0]) < dishes * 0.5) { const l = { name: 'Tax', qty: 1, pricePaise: paise(taxSums[0]), kind: 'tax' }; lines.push(l); taxes.push(l); } else total = total || taxSums[0];
  }
  sumLines(lines, adjustPaise, total > 0 ? paise(total) : null, (kind, p) => { if (kind === 'total') total = total || p / 100; else sub = sub || p / 100; }, notes);
  const printedTotalPaise = total > 0 ? paise(total) : null;
  const subtotalPaise = sub > 0 ? paise(sub) : null;
  if (taxes.length) {
    const all = lines.reduce((t, l) => t + l.pricePaise, 0) + adjustPaise, noTax = all - taxes.reduce((t, l) => t + l.pricePaise, 0);
    const included = printedTotalPaise ? Math.abs(noTax - printedTotalPaise) <= 100 && Math.abs(all - printedTotalPaise) > 100 : o?.taxIncluded === true;
    if (included) { for (const t of taxes) lines.splice(lines.indexOf(t), 1); notes.push('Tax is already included in the prices on this bill.'); }
  }
  const sum = lines.reduce((t, l) => t + l.pricePaise, 0) + adjustPaise;
  const warnings = [];
  if (!lines.length) warnings.push("Couldn't find any dishes on that photo. Try again in better light, flat and close, or type the bill in.");
  else if (printedTotalPaise && Math.abs(sum - printedTotalPaise) > 100) warnings.push(`The lines add up to ₹${(sum / 100).toFixed(2)} but the bill says ₹${(printedTotalPaise / 100).toFixed(2)}. Check for a missed or misread line.`);
  return { lines, printedTotalPaise, subtotalPaise, adjustPaise, warnings, skipped: [], notes };
}
