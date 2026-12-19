import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { solve, dishNameMatches } from '../src/shared/solver.js';
import { DEMO_CATALOG } from '../src/data/demo-catalog.js';
import { DISHES, CUISINES, CRAVINGS } from '../src/shared/catalog.js';

const P = (id, budget, diet, extra = {}) => ({ id, name: id, budget, diet, cuisines: [], cravings: [], wants: [], ...extra });
const topFits = (people) => { const t = solve(people, DEMO_CATALOG).ranked[0]; return !!t && t.perPerson.every((x) => x.sat >= 0.99); };

test('demo restaurants are clearly made up and well formed', () => {
  const ids = new Set(), itemIds = new Set();
  for (const v of DEMO_CATALOG) {
    assert.ok(v.demo === true && v.source === 'fixture', `${v.name} is marked demo and books a simulated table`);
    assert.ok(!ids.has(v.id)); ids.add(v.id);
    assert.ok(v.groupOffer && v.groupOffer.percent > 0);
    assert.ok(v.menu.some((i) => i.isMeal && i.diet === 'veg'), `${v.name} has a veg main`);
    for (const i of v.menu) {
      assert.ok(!itemIds.has(i.id)); itemIds.add(i.id);
      assert.ok(Number.isInteger(i.price) && i.price > 0, `${i.name} has a whole-rupee price`);
      assert.ok(['veg', 'egg', 'nonveg'].includes(i.diet));
      assert.ok(['main', 'rice', 'bread', 'starter', 'side', 'drink', 'dessert'].includes(i.category));
      if (i.jain) assert.equal(i.diet, 'veg');
    }
  }
  assert.ok(DEMO_CATALOG.length >= 25);
});

test('every dish in the picker has a demo place that serves it, and the plan puts that dish on the plate', () => {
  const missing = DISHES.filter((d) => {
    const t = solve([P('a', 800, 'nonveg', { wants: [d] })], DEMO_CATALOG).ranked[0];
    return !t || t.perPerson[0].sat < 0.99 || !t.perPerson[0].meal.items.some((i) => dishNameMatches(d, i.name));
  });
  assert.deepEqual(missing, []);
});

test('every cuisine and every mood finds a place, for veg and non-veg alike', () => {
  const missing = [];
  for (const c of CUISINES) for (const diet of ['nonveg', 'veg']) if (!topFits([P('a', 600, diet, { cuisines: [c] })])) missing.push(`${diet} ${c}`);
  const meatOnly = new Set(['meaty', 'seafood', 'eggy']); // a vegetarian can't have these
  for (const m of CRAVINGS) for (const diet of ['nonveg', 'veg']) if (!(diet === 'veg' && meatOnly.has(m)) && !topFits([P('a', 600, diet, { cravings: [m] })])) missing.push(`${diet} ${m}`);
  assert.deepEqual(missing, []);
});

test('jain, egg and tight budgets still get a full match', () => {
  assert.ok(topFits([P('a', 250, 'jain'), P('b', 300, 'jain', { cuisines: ['Chinese'] })]));
  assert.ok(topFits([P('a', 250, 'jain', { cuisines: ['South Indian'] })]));
  assert.ok(topFits([P('a', 150, 'egg', { cravings: ['eggy'] })]));
  assert.ok(topFits([P('a', 120, 'veg')]));
});

// With recorded Swiggy data the demo places sit next to the real restaurants, and their tables book (simulated).
const PORT = 3193, B = `http://localhost:${PORT}`;
let proc;
before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-demo-'));
  proc = spawn(process.execPath, [path.resolve('server/index.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT), SWIGGY_MODE: 'live', SWIGGY_FAKE_SAMPLES: path.resolve('test/fixtures/live'), DEMO_FILL: '' }, stdio: 'ignore' });
  for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/config'); return; } catch { await new Promise((r) => setTimeout(r, 100)); } }
});
after(() => proc.kill());
const call = async (method, p, body, tok) => {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', ...(tok ? { 'x-token': tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json() };
};
let n = 0;
async function student() {
  const s = await call('POST', '/api/verify/start', { email: `demo${++n}x${Date.now() % 100000}@nitc.ac.in` });
  return (await call('POST', '/api/verify/confirm', { challengeId: s.j.challengeId, code: s.j.demoCode })).j.studentToken;
}

test('recorded mode mixes real restaurants with labelled demo ones, and a demo table books', async () => {
  const c = await call('POST', '/api/sessions', { hostName: 'Host', title: 'Demo', studentToken: await student() });
  const sid = c.j.sessionId, H = c.j.me;
  const g = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Guest', studentToken: await student() })).j.me;
  await call('PUT', `/api/sessions/${sid}/me`, { budget: 500, diet: 'nonveg', wants: ['Mutton Biryani'] }, H.token);
  await call('PUT', `/api/sessions/${sid}/me`, { budget: 400, diet: 'veg', wants: ['Paneer Butter Masala'] }, g.token);
  let v;
  for (let i = 0; i < 100; i++) { v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j; if (v.liveStatus?.state === 'ready') break; await new Promise((r) => setTimeout(r, 200)); }
  assert.equal(v.liveStatus.state, 'ready');
  assert.equal(v.demoPlaces, DEMO_CATALOG.length);
  const all = [...v.solution.ranked, ...v.solution.rejected].map((r) => r.venue);
  assert.ok(all.some((x) => x.source === 'live'), 'real recorded restaurants stay');
  assert.ok(all.some((x) => x.demo), 'demo restaurants are added');
  assert.ok(all.filter((x) => x.source === 'live').every((x) => !x.demo), 'a real restaurant is never marked demo');
  const top = v.solution.ranked[0];
  assert.ok(top.perPerson.every((p) => p.sat >= 0.99), 'both wishes are met somewhere');
  assert.ok(v.dishNames.includes('Mutton Biryani'));

  await call('POST', `/api/sessions/${sid}/select`, { venueId: top.venue.id }, H.token);
  const tomorrow = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const slots = (await call('GET', `/api/sessions/${sid}/slots?venueId=${top.venue.id}&date=${tomorrow}`, null, H.token)).j.slots;
  const slot = slots.find((s) => s.availableInventory > 0);
  const booked = await call('POST', `/api/sessions/${sid}/book`, { confirm: true, slotId: slot.slotId, date: tomorrow }, H.token);
  assert.equal(booked.status, 200, JSON.stringify(booked.j));
  assert.equal(booked.j.booking.mode, 'simulated');
});
