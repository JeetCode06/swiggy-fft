import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSplit, upiPayLink } from '../src/shared/split.js';
import { computeRewards, verifyBill } from '../src/shared/rewards.js';
import { apportion } from '../src/shared/model.js';

const people = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];

test("spec example: shared naans and paneer split, own drink and dessert, before tax", () => {
  const items = [
    { id: '1', name: '2 Naans', pricePaise: 8000, consumers: ['a', 'b'] },
    { id: '2', name: 'Butter Paneer', pricePaise: 24000, consumers: ['a', 'b'] },
    { id: '3', name: "A's drink", pricePaise: 5000, consumers: ['a'] },
    { id: '4', name: "B's dessert", pricePaise: 9000, consumers: ['b'] },
  ];
  const s = computeSplit({ people, items, taxRate: 0 });
  assert.equal(s.totalPaise, 46000);
  assert.equal(s.perPerson.find((p) => p.id === 'a').totalPaise, 21000); // Rs 210
  assert.equal(s.perPerson.find((p) => p.id === 'b').totalPaise, 25000); // Rs 250
  assert.ok(s.sumMatches);
});

test('taxes are split in proportion to food and always add up to the bill', () => {
  const items = [
    { id: '1', name: 'Starter', pricePaise: 40000, consumers: ['a', 'b', 'c', 'd'] },
    { id: '2', name: 'Main A', pricePaise: 25000, consumers: ['a'] },
    { id: '3', name: 'Main B', pricePaise: 18000, consumers: ['b'] },
    { id: '4', name: 'Main C', pricePaise: 22000, consumers: ['c'] },
    { id: '5', name: 'Main D', pricePaise: 9999, consumers: ['d'] },
  ];
  const four = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id }));
  const s = computeSplit({ people: four, items, billTotalPaise: 124397 });
  assert.equal(s.perPerson.reduce((t, p) => t + p.totalPaise, 0), 124397);
  assert.ok(s.sumMatches);
  const a = s.perPerson[0];
  const d = s.perPerson[3];
  assert.ok(a.extrasPaise > d.extrasPaise, 'bigger food share carries more tax');
});

test('weighted sharing: one person ate twice as much of a shared dish', () => {
  const items = [{ id: '1', name: 'Platter', pricePaise: 30000, consumers: [{ id: 'a', w: 2 }, { id: 'b', w: 1 }] }];
  const s = computeSplit({ people, items, taxRate: 0 });
  assert.equal(s.perPerson[0].totalPaise, 20000);
  assert.equal(s.perPerson[1].totalPaise, 10000);
});

test('equal mode divides the whole bill with no lost paise', () => {
  const three = ['a', 'b', 'c'].map((id) => ({ id, name: id }));
  const s = computeSplit({ people: three, items: [{ id: '1', name: 'x', pricePaise: 10000, consumers: ['a'] }], mode: 'equal', billTotalPaise: 10001 });
  assert.equal(s.perPerson.reduce((t, p) => t + p.totalPaise, 0), 10001);
  const spread = Math.max(...s.perPerson.map((p) => p.totalPaise)) - Math.min(...s.perPerson.map((p) => p.totalPaise));
  assert.ok(spread <= 1);
});

test('an item with nobody assigned is an error, not a silent drop', () => {
  assert.throws(() => computeSplit({ people, items: [{ id: '1', name: 'Fries', pricePaise: 100, consumers: [] }], taxRate: 0 }), /nobody assigned/);
});

test('manual adjustments must net to zero', () => {
  const items = [{ id: '1', name: 'x', pricePaise: 20000, consumers: ['a', 'b'] }];
  assert.throws(() => computeSplit({ people, items, taxRate: 0, adjustments: { a: 1000 } }), /sum to zero/);
  const s = computeSplit({ people, items, taxRate: 0, adjustments: { a: 1000, b: -1000 } });
  assert.equal(s.perPerson[0].totalPaise, 11000);
  assert.equal(s.perPerson.reduce((t, p) => t + p.totalPaise, 0), 20000);
});

test('apportion handles negative totals (discounts)', () => {
  const parts = apportion(-101, [1, 1, 1]);
  assert.equal(parts.reduce((a, b) => a + b, 0), -101);
});

test('rewards are a percentage of each own food, gated by guests and spend', () => {
  const items = [
    { id: '1', name: 'a', pricePaise: 100000, consumers: ['a'] },
    { id: '2', name: 'b', pricePaise: 50000, consumers: ['b'] },
  ];
  const s = computeSplit({ people, items, taxRate: 0.05 });
  const offer = { percent: 5, minGuests: 2, minSpendPaise: 100000 };
  const r = computeRewards({ offer, split: s, guests: 2 });
  assert.equal(r.eligible, true);
  assert.equal(r.perPerson[0].rewardPaise, 5000);
  assert.equal(r.perPerson[1].rewardPaise, 2500);
  assert.equal(computeRewards({ offer: { ...offer, minGuests: 5 }, split: s, guests: 2 }).eligible, false);
  assert.equal(computeRewards({ offer: { ...offer, minSpendPaise: 999999 }, split: s, guests: 2 }).eligible, false);
});

test('reward cap stops a huge bill from paying out without limit', () => {
  const items = [{ id: '1', name: 'big', pricePaise: 1000000, consumers: ['a'] }];
  const s = computeSplit({ people: [{ id: 'a', name: 'A' }], items, taxRate: 0 });
  const r = computeRewards({ offer: { percent: 10, minGuests: 1, minSpendPaise: 0 }, split: s, guests: 1 });
  assert.equal(r.perPerson[0].rewardPaise, 15000);
  assert.equal(r.perPerson[0].capped, true);
});

test('bill verification rejects a duplicate image, an inflated total and a missing booking', () => {
  const good = verifyBill({ claimedTotalPaise: 105000, itemsSubtotalPaise: 100000, booking: { orderId: 'D1' }, receipt: { hash: 'h1', name: 'b.jpg' }, seenHashes: [] });
  assert.equal(good.result, 'verified');
  const dup = verifyBill({ claimedTotalPaise: 105000, itemsSubtotalPaise: 100000, booking: { orderId: 'D1' }, receipt: { hash: 'h1' }, seenHashes: ['h1'] });
  assert.equal(dup.result, 'rejected');
  const inflated = verifyBill({ claimedTotalPaise: 300000, itemsSubtotalPaise: 100000, booking: { orderId: 'D1' }, receipt: { hash: 'h2' } });
  assert.equal(inflated.result, 'rejected');
  const nobook = verifyBill({ claimedTotalPaise: 105000, itemsSubtotalPaise: 100000, booking: null, receipt: { hash: 'h3' } });
  assert.equal(nobook.result, 'rejected');
});

test('UPI link is a pay link carrying the exact amount', () => {
  const link = upiPayLink({ vpa: 'host@upi', payeeName: 'Host', amountPaise: 21050, note: 'Dinner' });
  assert.match(link, /^upi:\/\/pay\?/);
  assert.match(link, /am=210\.50/);
  assert.match(link, /pa=host%40upi/);
});
