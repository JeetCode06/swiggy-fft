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

test('a vision reading that does not add up gets a second look, told by how much it was off', async () => {
  const { scanBill } = await import('../server/scan.js');
  const realFetch = globalThis.fetch, prompts = [];
  process.env.GEMINI_API_KEY = 'test-key'; process.env.GEMINI_MODEL = 'gemini-3.6-flash';
  const reply = (obj) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }), { status: 200 });
  const misread = { ...ZAATAR, items: ZAATAR.items.map((i) => (i.name === 'Bone Marrow' ? { ...i, amount: 5943 } : i)) };
  try {
    let n = 0;
    globalThis.fetch = async (url, init) => { prompts.push(JSON.parse(init.body).contents[0].parts[1].text); return reply(n++ ? ZAATAR : misread); };
    const r = await scanBill(Buffer.from('bw'), 'image/png', { buffer: Buffer.from('colour'), mediaType: 'image/jpeg' });
    assert.equal(r.source, 'gemini');
    assert.equal(r.checked, true);
    assert.equal(prompts.length, 2);
    assert.match(prompts[1], /came to 8975\.00 but the printed total is 3622\.00/);
    assert.equal(r.lines.find((l) => l.name === 'Bone Marrow').pricePaise, 59000);
  } finally { globalThis.fetch = realFetch; delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_MODEL; }
});

test('a photo the model calls unreadable is refused with a reason, never guessed', async () => {
  const { scanBill, closeOcr } = await import('../server/scan.js');
  const realFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test-key'; process.env.GEMINI_MODEL = 'gemini-3.6-flash';
  const blank = fs.readFileSync(new URL('./fixtures/bill.png', import.meta.url)).subarray(0, 0);
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"readable":false,"items":[],"charges":[],"total":0}' }] } }] }), { status: 200 });
    const white = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAG7buVgAAAABJRU5ErkJggg==', 'base64'); // a 1px white image
    const r = await scanBill(white, 'image/png', { buffer: Buffer.from('colour'), mediaType: 'image/jpeg' }, null, { budgetMs: 0 });
    assert.equal(r.lines.length, 0);
    assert.match(r.warnings[0], /doesn't look like a readable bill/);
    void blank;
  } finally { globalThis.fetch = realFetch; delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_MODEL; await closeOcr(); }
});

test('a misread digit breaks the bill\'s own arithmetic and is flagged, not passed as checked', async () => {
  const { checksOut } = await import('../server/scan.js');
  const good = fromStructured(ZAATAR);
  assert.ok(checksOut(good));
  // 85.75 read as 85.25 on one tax: within a rupee of the total, but CGST must equal SGST and a round off is printed
  const bad = fromStructured({ ...ZAATAR, charges: [{ name: 'SGST 2.5%', amount: 85.75 }, { name: 'CGST 2.5%', amount: 85.25 }] });
  assert.ok(!checksOut(bad));
  assert.ok(bad.warnings.some((w) => /CGST and SGST are always the same/.test(w)));
  assert.ok(bad.warnings.some((w) => /add up to ₹3621\.50 but the bill says ₹3622\.00/.test(w)));
  // qty x rate that doesn't make the amount names the line
  const rate = fromStructured({ items: [{ name: 'Chicken Biryani', qty: 2, rate: 260, amount: 500 }], charges: [], total: 500 });
  assert.match(rate.warnings.join(' '), /Check Chicken Biryani: 2 × ₹260 is ₹520, but the line says ₹500/);
});

test('a real bill with a hand\'s shadow across it: every dish and tax read, and checked against its total', async () => {
  const { scanBill, closeOcr } = await import('../server/scan.js');
  // The phone's two clean-ups of test/fixtures/bills/wasabee-shadow.jpg (web/photo.js), as they arrive at the server.
  const clean = fs.readFileSync(new URL('./fixtures/bills/wasabee-clean.png', import.meta.url));
  const classic = fs.readFileSync(new URL('./fixtures/bills/wasabee-classic.png', import.meta.url));
  try {
    const r = await scanBill(clean, 'image/png', null, classic);
    assert.equal(r.source, 'ocr');
    assert.equal(r.checked, true);
    assert.deepEqual(r.lines.map((l) => [l.pricePaise / 100, l.kind]), [[475, 'item'], [445, 'item'], [375, 'item'], [625, 'item'], [275, 'item'], [54.88, 'tax'], [54.88, 'tax']]);
    assert.match(r.lines[0].name, /Chicken Katsu Ramen/);
    assert.match(r.lines[3].name, /Ebi Tempura Sushi/);
    assert.equal(r.printedTotalPaise, 230500);
    assert.equal(r.adjustPaise, 24);
    assert.deepEqual(r.warnings, []);
  } finally { await closeOcr(); }
});

test('a vision key that is set but rejected: the phone reads the bill instead, and the reason is reported', async () => {
  const { scanBill, vision, visionUsable } = await import('../server/scan.js');
  const realFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'wrong-key'; process.env.GEMINI_MODEL = 'gemini-3.6-flash';
  try {
    assert.equal(visionUsable(), true);
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } }), { status: 400 });
    const t = Date.now();
    const r = await scanBill(Buffer.from('bw'), 'image/png', { buffer: Buffer.from('colour'), mediaType: 'image/jpeg' }, null, { visionOnly: true });
    assert.equal(r.tryPhone, true, 'no slow server OCR: the phone takes it from here');
    assert.ok(Date.now() - t < 2000);
    assert.match(vision.error, /HTTP 400: API key not valid/);
    assert.equal(visionUsable(), false, 'while it keeps failing, phones read bills themselves');
    // a working read clears it
    globalThis.fetch = async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(ZAATAR) }] } }] }), { status: 200 });
    const ok = await scanBill(Buffer.from('bw'), 'image/png', { buffer: Buffer.from('colour'), mediaType: 'image/jpeg' }, null, { visionOnly: true });
    assert.equal(ok.checked, true);
    assert.equal(visionUsable(), true);
    assert.equal(vision.error, null);
  } finally { globalThis.fetch = realFetch; delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_MODEL; }
});
