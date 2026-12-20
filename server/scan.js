// Read a photo of the restaurant's bill into lines. Swiggy's MCP has no bill-scanning tool, so the app
// reads the photo itself, trying in order:
//   - GEMINI_API_KEY set: Gemini reads the colour photo (free tier from Google AI Studio; handles shadows,
//     menus around the bill, crumples). GEMINI_MODEL picks the model; retired names fall back to older ones.
//   - ANTHROPIC_API_KEY set: Claude reads it.
//   - otherwise, or if those fail (rate limit, outage): Tesseract OCR, offline, on the cleaned black-and-white copy.
// Either way the text goes through parseBillText rules and the host reviews every line before anyone pays.
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseBillText, fromStructured } from '../src/shared/billparse.js';

const require = createRequire(import.meta.url);
let workerP = null;

async function ocrOnce(buffer) {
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
  const run = async (psm) => {
    await w.setParameters({ tessedit_pageseg_mode: psm });
    const { data } = await w.recognize(buffer, {}, { blocks: true, text: true });
    return psm === '3' ? billText(data) : data.text || '';
  };
  // One block of text keeps a bill's columns in line. If that doesn't add up (say the bill lies on a printed menu,
  // whose words get mixed in), automatic layout finds the bill as its own block; the better reading wins.
  const first = await run('6'), a = parseBillText(first);
  if (looksRight(a)) return first;
  const second = await run('3'), b = parseBillText(second);
  return quality(b) > quality(a) ? second : first;
}
const looksRight = (r) => r.lines.length > 0 && r.printedTotalPaise && !r.warnings.length;
const quality = (r) => r.lines.filter((l) => l.kind === 'item').length + (r.printedTotalPaise ? 2 : 0) + (r.lines.length && !r.warnings.length ? 10 : 0);
let ocrQueue = Promise.resolve(); // one photo at a time: the worker's page mode is shared
async function ocr(buffer) {
  const job = ocrQueue.then(() => ocrOnce(buffer));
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
      max_tokens: 1500,
      system: 'You transcribe restaurant bills. Output only the bill as plain text lines, one per printed line, in the form "<item name> <qty> <amount>" for dishes and "<label> <amount>" for taxes, charges, discounts and totals. Copy names and numbers exactly as printed; never invent, round or add lines. Skip the restaurant address, GSTIN, date and table lines.',
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mediaType, data: buffer.toString('base64') } }, { type: 'text', text: 'Transcribe this bill.' }] }],
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Claude HTTP ${res.status}`);
  const body = await res.json();
  return body.content?.find((c) => c.type === 'text')?.text || '';
}

const GEMINI_PROMPT = `This is a photo of a restaurant bill (it may sit on a table, a menu or a bill folder; ignore everything that is not printed on the bill itself).
Reply with JSON only, in exactly this shape:
{"items":[{"name":"","qty":1,"amount":0}],"charges":[{"name":"","amount":0}],"roundOff":0,"discount":0,"subtotal":0,"total":0,"taxIncluded":false}
- items: every food or drink line, in order, with its line amount (the Amount column, i.e. qty x rate). Join a name that wraps onto the next line. Bottled or drinking water is an item.
- charges: taxes (CGST, SGST, VAT...), service charge, packing charge, each with its amount.
- roundOff: the signed round-off amount, or 0. discount: total discount as a positive number, or 0.
- subtotal and total: as printed (total = grand total / net payable).
- Never put a total, subtotal, "Total Tax", amount in words, or a payment line (Cash, Card, UPI, Paid, Change, Balance) in items or charges.
- taxIncluded: true only if the printed total does not add the taxes on top of the items.
Copy names and numbers exactly as printed. Never invent, round or add lines.`;
const geminiModels = () => [...new Set([process.env.GEMINI_MODEL, 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-2.5-flash'].filter(Boolean))];

async function geminiRead(buffer, mediaType) {
  let last = null;
  for (const model of geminiModels()) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: mediaType, data: buffer.toString('base64') } }, { text: GEMINI_PROMPT }] }],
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

/**
 * @param buffer the cleaned black-and-white photo (for offline OCR)
 * @param original the colour photo, if the phone sent one (for Gemini or Claude)
 * @returns {{ lines, printedTotalPaise, adjustPaise, subtotalPaise, warnings, notes, source }}
 */
export async function scanBill(buffer, mediaType = 'image/jpeg', original = null) {
  const photo = original || { buffer, mediaType };
  if (process.env.GEMINI_API_KEY) {
    try {
      const r = fromStructured(await geminiRead(photo.buffer, photo.mediaType));
      if (r.lines.length) return { ...r, source: 'gemini' };
    } catch (e) { console.warn('Gemini could not read the bill, using offline OCR:', e.message); }
  }
  if (process.env.ANTHROPIC_API_KEY) {
    try {
      const r = parseBillText(await claudeRead(photo.buffer, photo.mediaType));
      if (r.lines.length) return { ...r, source: 'claude' };
    } catch { /* fall back to offline OCR */ }
  }
  const text = await ocr(buffer);
  return { ...parseBillText(text), source: 'ocr', text };
}
