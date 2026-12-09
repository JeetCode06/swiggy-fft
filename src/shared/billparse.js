// Turn the text read off a restaurant bill (OCR) into lines people can put their names on.
// Pure and deterministic: the host always reviews the result before anyone pays.
//
//   "Chicken Biryani   2  260  520.00"  -> { name: 'Chicken Biryani', qty: 2, pricePaise: 52000, kind: 'item' }
//   "CGST 2.5%           34.50"         -> { name: 'CGST 2.5%', kind: 'shared' }   (split between everyone)
//   "Grand Total       1518.00"         -> printedTotalPaise: 151800
//   "Discount          -100.00"         -> adjustPaise: -10000                     (spread over everyone)

const SKIP = /\b(bill\s*no|bill\s*#|invoice|table|tbl|date|time|gstin|gst\s*no|fssai|phone|ph\b|mob|mobile|cashier|captain|steward|waiter|server|guest|pax|covers|thank|visit|www|http|kot|order\s*no|token|counter|address|road|street|nagar|state code|hsn|sac\b|e\s*&\s*o|subject to)\b/i;
const TOTAL = /\b(grand\s*total|net\s*(amount|total|payable|amt)|total\s*(amount|payable|due|amt)|amount\s*(payable|due)|bill\s*amount|to\s*pay|payable)\b|^\s*total\b/i;
const SUBTOTAL = /\b(sub\s*-?\s*total|item\s*total|food\s*total|gross\s*(amount|total)?|total\s*before)\b/i;
const ADJUST = /\b(discount|disc\b|less\b|coupon|offer|promo|round(ed)?\s*(off|of)|roundoff|r\/o)\b/i;
// Shared by everyone, evenly: taxes and charges, and water.
const SHARED = /\b(c\s*gst|s\s*gst|i\s*gst|u\s*gst|gst|vat|cess|tax|service\s*(charge|chg|tax)|s\.?\s*c\.?\b|packing|packaging|parcel|container|water|mineral|bisleri|aquafina|kinley)\b/i;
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

export function parseBillText(text) {
  const lines = [];
  let printedTotalPaise = null, subtotalPaise = null, adjustPaise = 0;
  const skipped = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/₹|rs\.?|inr/gi, ' ').trim();
    if (!line || !/[a-z]/i.test(line)) continue;
    // The amount is the last number on the line.
    const m = line.match(/(-?\s*\d[\d,]*(?:[.,]\d{1,2})?)\s*-?\s*$/);
    if (!m) { continue; }
    const amount = money(m[1].replace(/\s/g, ''));
    if (amount == null) continue;
    let head = line.slice(0, m.index).trim();
    if (HEADER.test(line)) continue;
    if (TOTAL.test(head) && !SUBTOTAL.test(head)) { printedTotalPaise = Math.max(printedTotalPaise || 0, paise(Math.abs(amount))); continue; }
    if (SUBTOTAL.test(head)) { subtotalPaise = paise(Math.abs(amount)); continue; }
    if (ADJUST.test(head)) { adjustPaise += /round/i.test(head) ? paise(amount) : -paise(Math.abs(amount)); continue; }
    if (SKIP.test(head)) { skipped.push(raw.trim()); continue; }
    if (amount <= 0) continue;
    // "Name  qty  rate  amount": when qty × rate is the amount, keep the quantity.
    let qty = 1;
    const tail = head.match(/\s(\d{1,2})\s+(\d[\d,]*(?:\.\d{1,2})?)\s*$/);
    if (tail && Math.abs(Number(tail[1]) * money(tail[2]) - amount) < 0.6) { qty = Number(tail[1]); head = head.slice(0, tail.index); }
    else { const q = head.match(/\s(?:x\s*)?(\d{1,2})\s*$/i); if (q && Number(q[1]) > 0 && Number(q[1]) <= 30 && head.slice(0, q.index).match(/[a-z]{3}/i)) { qty = Number(q[1]); head = head.slice(0, q.index); } }
    let name = titleCase(tidy(head.replace(/^\d{1,3}[.)]\s+/, ''))); // drop "1." serial numbers
    name = name.charAt(0).toUpperCase() + name.slice(1);
    if (name.replace(/[^a-z]/gi, '').length < 2) { skipped.push(raw.trim()); continue; }
    lines.push({ name: name.slice(0, 60), qty, pricePaise: paise(amount), kind: SHARED.test(name) ? 'shared' : 'item' });
  }
  const sum = lines.reduce((t, l) => t + l.pricePaise, 0) + adjustPaise;
  const warnings = [];
  if (!lines.length) warnings.push("Couldn't find any dishes on that photo. Try again in better light, flat and close, or type the bill in.");
  else if (printedTotalPaise && Math.abs(sum - printedTotalPaise) > 100) warnings.push(`The lines add up to ₹${(sum / 100).toFixed(2)} but the bill says ₹${(printedTotalPaise / 100).toFixed(2)}. Check for a missed or misread line.`);
  return { lines, printedTotalPaise, subtotalPaise, adjustPaise, warnings, skipped };
}
