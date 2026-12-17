import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromStructured } from '../src/shared/billparse.js';

// What Gemini returns for the Zaatar bill (a thermal bill lying on a printed menu).
const ZAATAR = {
  items: [
    { name: 'Waves Of Zaatar Platter', qty: 1, amount: 1990 }, { name: 'Bone Marrow', qty: 1, amount: 590 },
    { name: 'Creamy Butter Garlic Prawns', qty: 1, amount: 570 }, { name: 'Packaged Drinking Water', qty: 1, amount: 20 },
    { name: 'Choco Gravity', qty: 1, amount: '160.00' }, { name: 'Tender Pudding', qty: 1, amount: 120 },
  ],
  charges: [{ name: 'SGST 2.5%', amount: 85.75 }, { name: 'CGST 2.5%', amount: '85.75' }],
  roundOff: 0.5, discount: 0, subtotal: 3450, total: '3,622.00', taxIncluded: false,
};

test('a vision-model reading becomes lines: water shared, tax shared by what each had, round-off kept, adds up', () => {
  const r = fromStructured(ZAATAR);
  assert.deepEqual(r.lines.map((l) => [l.name, l.qty, l.pricePaise / 100, l.kind]), [
    ['Waves Of Zaatar Platter', 1, 1990, 'item'], ['Bone Marrow', 1, 590, 'item'], ['Creamy Butter Garlic Prawns', 1, 570, 'item'],
    ['Packaged Drinking Water', 1, 20, 'shared'], ['Choco Gravity', 1, 160, 'item'], ['Tender Pudding', 1, 120, 'item'],
    ['SGST 2.5%', 1, 85.75, 'tax'], ['CGST 2.5%', 1, 85.75, 'tax'],
  ]);
  assert.equal(r.adjustPaise, 50);
  assert.equal(r.printedTotalPaise, 362200);
  assert.deepEqual(r.warnings, []);
});

test('tax printed but already in the prices is not added twice', () => {
  const r = fromStructured({ items: [{ name: 'Peri Peri Mandi (Qtr)', qty: 1, amount: 220 }], charges: [{ name: 'CGST@2.5 2.5%', amount: 5.24 }, { name: 'SGST@2.5 2.5%', amount: 5.24 }], total: 220 });
  assert.deepEqual(r.lines.map((l) => l.name), ['Peri Peri Mandi (Qtr)']);
  assert.match(r.notes[0], /included/);
  assert.deepEqual(r.warnings, []);
});

test('junk from the model is ignored rather than crashing', () => {
  assert.equal(fromStructured(null).lines.length, 0);
  assert.equal(fromStructured({ items: [{ name: '', amount: 10 }, { name: 'Tea', amount: 'abc' }, { name: 'Tea', qty: 'x', amount: 20 }] }).lines[0].qty, 1);
});

test('scanBill: Gemini first; a retired model name falls back; a rate limit falls back to offline OCR', async () => {
  const { scanBill, closeOcr } = await import('../server/scan.js');
  const realFetch = globalThis.fetch, calls = [];
  process.env.GEMINI_API_KEY = 'test-key'; process.env.GEMINI_MODEL = 'gemini-old-name';
  const reply = (obj) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '```json\n' + JSON.stringify(obj) + '\n```' }] } }] }), { status: 200 });
  try {
    globalThis.fetch = async (url, init) => { calls.push(String(url)); if (/gemini-old-name/.test(url)) return new Response('{}', { status: 404 }); assert.equal(init.headers['x-goog-api-key'], 'test-key'); return reply(ZAATAR); };
    const photo = { buffer: Buffer.from('colour'), mediaType: 'image/jpeg' };
    const r = await scanBill(Buffer.from('bw'), 'image/png', photo);
    assert.equal(r.source, 'gemini');
    assert.equal(r.lines.length, 8);
    assert.match(calls[0], /gemini-old-name:generateContent$/);
    assert.match(calls[1], /gemini-3\.6-flash:generateContent$/, 'falls back to the next model');
    // rate-limited: offline OCR reads the black-and-white copy instead
    globalThis.fetch = async () => new Response('{}', { status: 429 });
    const png = fs.readFileSync(new URL('./fixtures/bill.png', import.meta.url));
    const r2 = await scanBill(png, 'image/png', photo);
    assert.equal(r2.source, 'ocr');
    assert.ok(r2.lines.length >= 5, `offline read ${r2.lines.length} lines`);
  } finally { globalThis.fetch = realFetch; delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_MODEL; await closeOcr(); }
});
