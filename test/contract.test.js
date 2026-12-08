import test from 'node:test';
import assert from 'node:assert/strict';
import { args, checkTool, CONTRACT } from '../src/mcp/contract.js';
import { normaliseSearch } from '../server/live.js';

test('argument builders send exactly the required parameters', () => {
  const loc = { latitude: 11.3, longitude: 75.9 };
  const a = args.bookTable({ restaurantId: 'r1', slot: { slotId: 5, reservationTime: 1800000000 }, deal: { itemId: 'x', slotId: 5 }, guestCount: '6', ...loc });
  for (const k of CONTRACT.dineout.book_table.required) assert.ok(k in a, k);
  assert.equal(typeof a.guestCount, 'number');
  assert.equal(typeof a.itemId, 'string');
  for (const k of CONTRACT.dineout.get_available_slots.required) assert.ok(k in args.availableSlots({ restaurantId: 'r', date: '2026-12-10', ...loc }), k);
});

test('checkTool flags a missing parameter and a newly required one', () => {
  const live = { inputSchema: { properties: { query: {}, latitude: {} }, required: ['query', 'latitude', 'radius'] } };
  const p = checkTool('dineout', 'search_restaurants_dineout', live);
  assert.ok(p.some((x) => /longitude/.test(x)));
  assert.ok(p.some((x) => /REQUIRES "radius"/.test(x)));
});

test('normaliseSearch tolerates list shapes and parses cost for two', () => {
  const out = normaliseSearch({ restaurants: [{ restaurantId: 9, name: 'A', cuisines: 'Chinese, Thai', costForTwo: '₹1,200 for two' }] });
  assert.equal(out[0].id, '9');
  assert.deepEqual(out[0].cuisines, ['Chinese', 'Thai']);
  assert.equal(out[0].estimatedPerHead, 600);
  assert.deepEqual(normaliseSearch(null), []);
});
