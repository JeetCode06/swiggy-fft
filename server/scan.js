// Read a photo of the restaurant's bill into lines. Swiggy's MCP has no bill-scanning tool, so the app
// reads the photo itself, and checks every reading against the bill's own arithmetic: the lines plus tax,
// round off and discount must come to the printed total. Readers, in order, until one checks out:
//   - GEMINI_API_KEY set: Gemini reads the colour photo (free tier from Google AI Studio; handles shadows,
//     menus around the bill, crumples). If its reading doesn't add up, it is asked once more, told by how much.
//     GEMINI_MODEL picks the model; retired names fall back to older ones.
//   - ANTHROPIC_API_KEY set: Claude reads it the same way.
//   - Tesseract OCR, offline, on the phone's cleaned black-and-white copies (a shadow-proof one and a classic
//     one), in two page layouts.
// The reading that checks out wins; if none does, the closest one comes back with a plain warning, and the
// host fixes the lines by hand. A photo with no readable dishes is refused with a reason.
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseBillText, fromStructured } from '../src/shared/billparse.js';
import { DISHES } from '../src/shared/catalog.js';

// Words a dish name is made of, to tell "Choco Gravity" from an OCR'd "Cleco Cravity" when two readings both add up.
const VOCAB = new Set([...DISHES.join(' ').toLowerCase().matchAll(/[a-z]{3,}/g)].map((m) => m[0]).concat(
  ('platter combo bucket classic full half quarter qtr pieces piece regular large small medium plate special fresh cold hot iced grilled fried roast ' +
   'spicy sweet sour choco chocolate vanilla strawberry mango lemon lime mint cheese sushi ramen katsu tempura miso tiramisu pudding tender marrow bone ' +
   'prawns prawn creamy packaged drinking water gravity waves dessert brownie shake juice soda coffee tea soup salad starter main rice noodles ebi tantanmen ' +
   'non veg boneless dry gravy masala tikka tandoori butter garlic peri bbq wings fries burger pizza pasta sandwich wrap roll mandi alfaham shawarma kunafa').split(' ')));
const nameScore = (r) => { const ws = r.lines.flatMap((l) => l.name.toLowerCase().match(/[a-z]{3,}/g) || []); return ws.length ? ws.filter((w) => VOCAB.has(w)).length / ws.length : 0; };

const require = createRequire(import.meta.url);
let workerP = null;

async function ocrOnce(buffer, psm) {
  let createWorker;
  try { ({ createWorker } = await import('tesseract.js')); } catch { const e = new Error('Bill scanning needs one more install. Run "npm install" in the project folder, then restart.'); e.status = 501; throw e; }
  workerP ||= (async () => {
    const langPath = path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0');
    // errorHandler: without one, Tesseract throws a bad image's error outside any promise and the whole server exits.
    const w = await createWorker('eng', 1, { langPath, gzip: true, cacheMethod: 'none', errorHandler: (e) => console.warn('OCR could not read that image:', String(e).slice(0, 120)) });
    await w.setParameters({ preserve_interword_spaces: '1' });
    return w;
  })();
  const w = await workerP;
  await w.setParameters({ tessedit_pageseg_mode: psm });
  const { data } = await w.recognize(buffer, {}, { blocks: true, text: true });
  return { text: psm === '3' ? billText(data) : data.text || '', confidence: data.confidence ?? null };
}
/** A reading checks out when it has dishes and they, with tax and round off, come to the total printed on the bill. */
export const checksOut = (r) => r.lines.length > 0 && !!r.printedTotalPaise && !r.warnings.length;
const quality = (r) => (checksOut(r) ? 100 : 0) + r.lines.filter((l) => l.kind === 'item').length + (r.printedTotalPaise ? 2 : 0) + (r.lines.some((l) => l.kind === 'tax') ? 1 : 0);
let ocrQueue = Promise.resolve(); // one photo at a time: the worker's page mode is shared
async function ocr(buffer, psm) {
  const job = ocrQueue.then(() => ocrOnce(buffer, psm));
  ocrQueue = job.catch(() => {});
  return job;
}

/** Keep only the bill: the text block with the most prices, plus the blocks lined up above and below it. */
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

/** Stop the OCR worker (tests, shutdown). */
export async function closeOcr() { if (workerP) { const w = await workerP.catch(() => null); workerP = null; await w?.terminate(); } }

async function claudeRead(buffer, mediaType) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
      max_tokens: 2000,
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mediaType, data: buffer.toString('base64') } }, { type: 'text', text: GEMINI_PROMPT }] }],
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Claude HTTP ${res.status}`);
  const body = await res.json();
  const text = body.content?.find((c) => c.type === 'text')?.text || '';
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
}

const GEMINI_PROMPT = `This is a photo of a restaurant bill (it may sit on a table, a menu or a bill folder, be partly in shadow, creased or tilted; ignore everything that is not printed on the bill itself).
Reply with JSON only, in exactly this shape:
{"readable":true,"items":[{"name":"","qty":1,"rate":0,"amount":0}],"charges":[{"name":"","amount":0}],"roundOff":0,"discount":0,"subtotal":0,"total":0,"taxIncluded":false}
- readable: false if the photo is not a bill, or too blurred, dark or cut off to read the dishes and amounts.
- items: every food or drink line, in order, with its quantity, rate (price each) and line amount (the Amount column, i.e. qty x rate). Join a name that wraps onto the next line, including a bracketed variant like "(Full (8 PIECES))". Bottled or drinking water is an item. Skip add-on lines priced 0 (e.g. "SPICY LEVEL: Regular - 1x0 = 0").
- charges: taxes (CGST, SGST, VAT...), service charge, packing charge, each with its amount.
- roundOff: the signed round-off amount, or 0. discount: total discount as a positive number, or 0.
- subtotal and total: as printed (total = grand total / net payable).
- Never put a total, subtotal, "Total Tax", amount in words, or a payment line (Cash, Card, UPI, Paid, Change, Balance) in items or charges.
- taxIncluded: true only if the printed total does not add the taxes on top of the items.
Copy names and numbers exactly as printed. Never invent, round or add lines.`;
const geminiModels = () => [...new Set([process.env.GEMINI_MODEL, 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-2.5-flash'].filter(Boolean))];

async function geminiRead(buffer, mediaType, hint = '') {
  let last = null;
  for (const model of geminiModels()) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: mediaType, data: buffer.toString('base64') } }, { text: GEMINI_PROMPT + hint }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0 },
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (res.status === 404) { last = new Error(`Gemini model ${model} not found`); continue; } // retired name: try the next
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const body = await res.json();
    const text = (body.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    return JSON.parse(text.replace(/^\s*```(?:json)?|```\s*$/g, '').trim());
  }
  throw last || new Error('No Gemini model');
}

/** Tell a vision model what didn't add up in its first reading, so its second look goes to the right place. */
const recheckHint = (r) => {
  const sum = r.lines.reduce((t, l) => t + l.pricePaise, 0) + r.adjustPaise;
  return `\nA first reading of this bill did not add up: its lines, tax and round off came to ${(sum / 100).toFixed(2)}${r.printedTotalPaise ? ` but the printed total is ${(r.printedTotalPaise / 100).toFixed(2)}` : ' and no total was found'}. Read every amount and the total again, digit by digit, and include any line that was missed.`;
};

/**
 * @param buffer the shadow-proof black-and-white copy (for offline OCR)
 * @param original the colour photo, if the phone sent one (for Gemini or Claude)
 * @param alt a classic black-and-white copy, a second chance for OCR
 * @returns {{ lines, printedTotalPaise, adjustPaise, subtotalPaise, warnings, notes, source, checked }}
 */
export async function scanBill(buffer, mediaType = 'image/jpeg', original = null, alt = null, { budgetMs = 70000 } = {}) {
  const t0 = Date.now(), photo = original || { buffer, mediaType };
  const readings = [];
  const done = (r, source, extra = {}) => { const x = { ...r, source, checked: checksOut(r), ...extra }; readings.push(x); return x; };
  const pick = () => {
    const best = readings.slice().sort((a, b) => quality(b) - quality(a) || (b.source !== 'ocr') - (a.source !== 'ocr'))[0];
    if (!best) return null;
    const warnings = [...best.warnings];
    if (best.lines.length && !best.printedTotalPaise) warnings.push("Couldn't find the total on this photo, so these lines aren't checked. Compare them with the bill, and type its total below.");
    if (best.lines.length && best.lowConfidence) warnings.push('Parts of this photo were hard to read. Check each line against the bill.');
    return { ...best, warnings };
  };
  // Vision models, if the server has a key for one. Each reading is checked; a wrong one gets one more look.
  let unreadable = false;
  if (process.env.GEMINI_API_KEY) {
    try {
      const raw = await geminiRead(photo.buffer, photo.mediaType);
      if (raw?.readable === false) unreadable = true;
      const r = done(fromStructured(raw), 'gemini');
      if (r.checked) return r;
      if (r.lines.length || !unreadable) {
        const again = done(fromStructured(await geminiRead(photo.buffer, photo.mediaType, recheckHint(r))), 'gemini');
        if (again.checked) return again;
      }
    } catch (e) { console.warn('Gemini could not read the bill, using another reader:', e.message); }
  }
  if (process.env.ANTHROPIC_API_KEY) {
    try {
      const r = done(fromStructured(await claudeRead(photo.buffer, photo.mediaType)), 'claude');
      if (r.checked) return r;
    } catch (e) { console.warn('Claude could not read the bill, using offline OCR:', e.message); }
  }
  // Offline OCR: the shadow-proof copy, the classic copy, each as one block (keeps columns in line) and then with
  // automatic layout (finds the bill among a printed menu's words). Stop as soon as a reading checks out.
  const copies = [buffer, alt].filter(Boolean);
  for (const psm of ['6', '3']) {
    for (const img of copies) {
      if (readings.some((x) => x.source === 'ocr') && Date.now() - t0 > budgetMs) break; // the free server is slow: keep the wait bounded
      let read;
      try { read = await ocr(img, psm); } catch (e) { if (e?.status) throw e; continue; } // a copy OCR can't open: try the next
      const { text, confidence } = read;
      const r = done(parseBillText(text), 'ocr', { text, lowConfidence: confidence != null && confidence < 55 });
      if (r.checked && nameScore(r) >= 0.85) return r; // adds up and the names read like food: done
    }
    // Both copies read this way: if any adds up, take the one whose dish names read best.
    const ok = readings.filter((x) => x.checked);
    if (ok.length) return ok.sort((a, b) => nameScore(b) - nameScore(a))[0];
  }
  const best = pick();
  if (!best) { const e = new Error("Couldn't read that photo. Try again, flat and in good light, or type the bill in"); e.status = 422; throw e; }
  if (unreadable && !best?.lines.length) return { ...(best || parseBillText('')), lines: [], warnings: ["This doesn't look like a readable bill. Take the photo again, flat, close and in good light, or type the bill in."], source: 'gemini', checked: false };
  return best;
}
