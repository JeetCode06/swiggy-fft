// Read a photo of the restaurant's bill into lines. Swiggy's MCP has no bill-scanning tool, so the app
// reads the photo itself:
//   - with ANTHROPIC_API_KEY set: Claude reads the photo (best on crumpled or handwritten bills);
//   - otherwise, or if that fails: Tesseract OCR, offline, with its English data from npm.
// Either way the text goes through parseBillText rules and the host reviews every line before anyone pays.
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseBillText } from '../src/shared/billparse.js';

const require = createRequire(import.meta.url);
let workerP = null;

async function ocr(buffer) {
  let createWorker;
  try { ({ createWorker } = await import('tesseract.js')); } catch { const e = new Error('Bill scanning needs one more install. Run "npm install" in the project folder, then restart.'); e.status = 501; throw e; }
  workerP ||= (async () => {
    const langPath = path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0');
    const w = await createWorker('eng', 1, { langPath, gzip: true, cacheMethod: 'none' });
    await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' }); // one block of text, keep column gaps
    return w;
  })();
  const w = await workerP;
  const { data } = await w.recognize(buffer);
  return data.text || '';
}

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

/** @returns {{ lines, printedTotalPaise, adjustPaise, subtotalPaise, warnings, source }} */
export async function scanBill(buffer, mediaType = 'image/jpeg') {
  if (process.env.ANTHROPIC_API_KEY) {
    try {
      const r = parseBillText(await claudeRead(buffer, mediaType));
      if (r.lines.length) return { ...r, source: 'claude' };
    } catch { /* fall back to offline OCR */ }
  }
  const text = await ocr(buffer);
  return { ...parseBillText(text), source: 'ocr', text };
}
