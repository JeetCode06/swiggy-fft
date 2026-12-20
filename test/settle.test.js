import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSettlement, parseDineoutOffer, demoBillToPay } from '../src/shared/settle.js';
import { studentDomain, startVerification, confirmVerification, studentFor } from '../server/verify.js';

const people = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
const items = [
  { id: '1', name: 'Biryani', pricePaise: 66000, consumers: ['a', 'b', 'c'] },
  { id: '2', name: 'Mojito', pricePaise: 12000, consumers: ['a'] },
];

test('everyone\'s payments add up to exactly what Swiggy charges', () => {
  const bill = 81900; // items 780 + tax
  const { billToPayPaise } = demoBillToPay(bill, 10);
  const s = computeSettlement({ people, items, billTotalPaise: bill, billToPayPaise });
  assert.equal(s.payTotalPaise, billToPayPaise);
  assert.equal(s.perPerson.reduce((t, p) => t + p.discountPaise, 0), bill - billToPayPaise);
  const a = s.perPerson.find((p) => p.id === 'a');
  const b = s.perPerson.find((p) => p.id === 'b');
  assert.ok(a.payPaise > b.payPaise, 'A had the mojito');
  assert.ok(a.discountPaise > b.discountPaise, 'discount follows what you ate');
});

test('no discount means pay equals bill share; bad prices are refused', () => {
  const s = computeSettlement({ people, items, billTotalPaise: 78000, billToPayPaise: 78000 });
  assert.deepEqual(s.perPerson.map((p) => p.payPaise), s.perPerson.map((p) => p.totalPaise));
  assert.throws(() => computeSettlement({ people, items, billTotalPaise: 78000, billToPayPaise: 90000 }), /between/);
  assert.throws(() => computeSettlement({ people, items, billTotalPaise: 0, billToPayPaise: 0 }), /bill amount/);
});

test('Dineout offer text is read for the instant discount and cashback', () => {
  assert.deepEqual(parseDineoutOffer(['Flat 10% off + 20% cashback']), { percent: 10, cashback: 20 });
  assert.deepEqual(parseDineoutOffer(['20% cashback']), { percent: 0, cashback: 20 });
  assert.deepEqual(parseDineoutOffer([]), { percent: 0, cashback: 0 });
});

test('student verification: college emails only, right code once, tokens identify the student', () => {
  assert.equal(studentDomain('b250485cs@nitc.ac.in'), 'nitc.ac.in');
  assert.equal(studentDomain('someone@gmail.com'), null);
  assert.equal(studentDomain('not-an-email'), null);
  assert.throws(() => startVerification('x@gmail.com'), /college email/);
  const c = startVerification('B250485CS@nitc.ac.in');
  assert.equal(c.institution, 'NIT Calicut');
  assert.throws(() => confirmVerification(c.challengeId, '000000'), /not right/);
  const ok = confirmVerification(c.challengeId, c.demoCode);
  assert.ok(studentFor(ok.studentToken));
  assert.equal(studentFor(ok.studentToken).institution, 'NIT Calicut');
  assert.ok(!ok.masked.includes('250485'), 'email is masked');
  assert.throws(() => confirmVerification(c.challengeId, c.demoCode), /expired/, 'a code works once');
});

test('a verified sign-in keeps working after a restart, and a tampered one never does', async () => {
  const { spawnSync } = await import('node:child_process');
  const ch = startVerification('anwesha.dutta_b250001cs@nitc.ac.in');
  const ok = confirmVerification(ch.challengeId, ch.demoCode);
  assert.equal(ok.name, 'Anwesha');
  // A fresh process (as after a restart, with an empty store) still accepts it.
  const out = spawnSync(process.execPath, ['--input-type=module', '-e', `import('${new URL('../server/verify.js', import.meta.url).href}').then((m) => console.log(JSON.stringify(m.studentFor(${JSON.stringify(ok.studentToken)}))))`], { encoding: 'utf8', env: { ...process.env } });
  const st = JSON.parse(out.stdout.trim());
  assert.equal(st.institution, 'NIT Calicut');
  assert.equal(st.name.first, 'Anwesha');
  const [body, mac] = ok.studentToken.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), masked: 'x' })).toString('base64url');
  assert.equal(studentFor(`${forged}.${mac}`), null);
  assert.equal(studentFor('garbage.' + 'a'.repeat(32)), null);
  assert.equal(studentFor(''), null);
});
