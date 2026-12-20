// How the app decides a bill reading is right, shared by the phone (which reads the bill itself when the server
// has no vision model) and the server. Pure: no DOM, no Node.
import { DISHES } from './catalog.js';

/** A reading checks out when it has dishes and they, with tax and round off, come to the total printed on the bill. */
export const checksOut = (r) => r.lines.length > 0 && !!r.printedTotalPaise && !r.warnings.length;

// Words a dish name is made of, to tell "Choco Gravity" from an OCR'd "Cleco Cravity" when two readings both add up.
export const VOCAB = new Set([...DISHES.join(' ').toLowerCase().matchAll(/[a-z]{3,}/g)].map((m) => m[0]).concat(
  ('platter combo bucket classic full half quarter qtr pieces piece regular large small medium plate special fresh cold hot iced grilled fried roast ' +
   'spicy sweet sour choco chocolate vanilla strawberry mango lemon lime mint cheese sushi ramen katsu tempura miso tiramisu pudding tender marrow bone ' +
   'prawns prawn creamy packaged drinking water gravity waves dessert brownie shake juice soda coffee tea soup salad starter main rice noodles ebi tantanmen ' +
   'non veg boneless dry gravy masala tikka tandoori butter garlic peri bbq wings fries burger pizza pasta sandwich wrap roll mandi alfaham shawarma kunafa').split(' ')));
export const nameScore = (r) => { const ws = r.lines.flatMap((l) => l.name.toLowerCase().match(/[a-z]{3,}/g) || []); return ws.length ? ws.filter((w) => VOCAB.has(w)).length / ws.length : 0; };

/** Which reading to keep when none checks out: most dishes, a total found, tax found. */
export const quality = (r) => (checksOut(r) ? 100 : 0) + r.lines.filter((l) => l.kind === 'item').length + (r.printedTotalPaise ? 2 : 0) + (r.lines.some((l) => l.kind === 'tax') ? 1 : 0);

/** The warnings the host sees for a reading, including the ones that come from what's missing. */
export function readingWarnings(r) {
  const warnings = [...r.warnings];
  if (r.lines.length && !r.printedTotalPaise) warnings.push("Couldn't find the total on this photo, so these lines aren't checked. Compare them with the bill, and type its total below.");
  if (r.lines.length && r.lowConfidence) warnings.push('Parts of this photo were hard to read. Check each line against the bill.');
  return warnings;
}

/** Keep only the bill: the text block with the most prices, plus the blocks lined up above and below it (Tesseract's layout). */
export function billText(data) {
  const blocks = (data.blocks || []).filter((b) => b.text && b.text.trim());
  const PRICE = /^[₹¥£]?\d{1,6}[.,]\d{2}$/;
  const prices = (b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)).filter((w) => PRICE.test(w.text.trim())).length;
  let best = null, bs = 0;
  for (const b of blocks) { const n = prices(b); if (n > bs) { bs = n; best = b; } }
  if (!best || bs < 2) return data.text || '';
  const { x0, x1 } = best.bbox, w = x1 - x0, lo = x0 - 0.06 * w, hi = x1 + 0.06 * w;
  const keep = blocks.filter((b) => { const c = (b.bbox.x0 + b.bbox.x1) / 2; return c >= lo && c <= hi && b.bbox.x0 >= lo - 0.06 * w && b.bbox.x1 <= hi + 0.06 * w; });
  keep.sort((a, b) => a.bbox.y0 - b.bbox.y0);
  return keep.map((b) => b.paragraphs.flatMap((p) => p.lines.map((l) => l.text.replace(/\n$/, ''))).join('\n')).join('\n');
}
