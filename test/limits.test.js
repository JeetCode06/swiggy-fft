// The app must never dig deeper into Swiggy's per-account limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SWIGGY_MIN_GAP_MS = '0';
process.env.SWIGGY_RATE_RETRY_MS = '10';
process.env.SWIGGY_HOURLY_BUDGET = '3';
const { Live } = await import('../server/live.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-limits-'));
process.chdir(dir); // the cache file lives in ./data
fs.writeFileSync('.swiggy-auth.json', JSON.stringify({ tokens: { access_token: 'x' } }));

function fakeLive(callTool) {
  const l = new Live(3000);
  l.connect = async () => ({ connected: true });
  l.clients.set('dineout', { callTool });
  return l;
}
const ok = async () => ({ structuredContent: { success: true, data: { restaurants: [] } } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('local hourly ceiling: browsing stops, booking times still work', async () => {
  let n = 0;
  const l = fakeLive(async () => { n++; return ok(); });
  for (let i = 0; i < 3; i++) await l.call('search_restaurants_dineout', { query: `q${i}` });
  await assert.rejects(l.call('search_restaurants_dineout', { query: 'q4' }), (e) => e.code === 429 && e.local && /safety limit/.test(e.message));
  assert.equal(n, 3, 'the 4th call never reached Swiggy');
  await l.callRaw('dineout', 'get_available_slots', {}); // essential
  assert.equal(n, 4);
  await wait(600); fs.rmSync('data', { recursive: true, force: true });
});

test('a real 429 gets one retry, then a cool-down that survives a restart', async () => {
  let n = 0;
  const limited = Object.assign(new Error('Streamable HTTP error: Error POSTing to endpoint:'), { code: 429 });
  const l = fakeLive(async () => { n++; throw limited; });
  await assert.rejects(l.call('get_restaurant_details', { restaurantId: '1' }), (e) => e.code === 429 && /will not call Swiggy for 20 minutes/.test(e.message));
  assert.equal(n, 2, 'one retry only');
  await assert.rejects(l.call('get_restaurant_details', { restaurantId: '2' }), (e) => e.local && /pausing Swiggy calls/.test(e.message));
  assert.equal(n, 2, 'nothing sent during the cool-down');
  assert.ok(l.usage().coolingDownUntil > Date.now());
  await wait(600); // let the cache save
  let m = 0;
  const after = fakeLive(async () => { m++; return ok(); });
  await assert.rejects(after.callRaw('dineout', 'get_available_slots', {}), (e) => e.local);
  assert.equal(m, 0, 'a restart does not reset the cool-down');
  fs.rmSync('data', { recursive: true, force: true });
});

test('saved restaurant data costs no calls, even after a restart', async () => {
  let n = 0;
  const details = async () => { n++; return { structuredContent: { success: true, data: { restaurant: { costForTwo: '₹600' }, menuImages: [{ imageUrl: 'https://x/1.jpg' }] } } }; };
  const a = fakeLive(details);
  const where = { latitude: 11.3, longitude: 75.9 };
  assert.equal((await a.details('9', where)).costForTwo, 600);
  await a.details('9', where);
  assert.equal(n, 1);
  await wait(600);
  const b = fakeLive(details);
  assert.equal((await b.details('9', where)).menuImages.length, 1);
  assert.equal(n, 1);
  assert.equal(b.usage().saved, 1);
});
