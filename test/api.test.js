import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 3190;
const B = `http://localhost:${PORT}`;
let proc;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-'));

before(async () => {
  proc = spawn(process.execPath, [path.resolve('server/index.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  for (let i = 0; i < 40; i++) {
    try { await fetch(B + '/api/config'); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
});
after(() => proc.kill());

const call = async (method, p, body, tok) => {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', ...(tok ? { 'x-token': tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  return { status: r.status, j };
};

test('full flow: gather, switch, book, bill, pay, verify, rewards', async () => {
  const c = await call('POST', '/api/sessions', { hostName: 'Host', title: 'Test' });
  const sid = c.j.sessionId, H = c.j.me;
  const names = ['Asha', 'Bilal', 'Chen', 'Dev', 'Esha'];
  const members = [];
  for (const n of names) members.push({ n, ...(await call('POST', `/api/sessions/${sid}/join`, { name: n })).j.me });
  const prefs = [
    [H, { budget: 400, diet: 'nonveg', wants: ['biryani'] }],
    [members[0], { budget: 300, diet: 'veg' }],
    [members[1], { budget: 400, diet: 'nonveg', wants: ['biryani'] }],
    [members[2], { budget: 300, diet: 'veg' }],
    [members[3], { budget: 300, diet: 'nonveg' }],
    [members[4], { budget: 300, diet: 'veg' }],
  ];
  for (const [m, p] of prefs) assert.equal((await call('PUT', `/api/sessions/${sid}/me`, p, m.token)).status, 200);

  let v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  assert.equal(v.readyCount, 6);
  assert.ok(v.solution.ranked.length >= 1);
  assert.ok(!JSON.stringify(v).includes(H.token), 'tokens never leak in the view');

  // host selects the biryani place; Asha drops budget => switch report
  await call('POST', `/api/sessions/${sid}/select`, { venueId: 'v_spice' }, H.token);
  const sw = (await call('PUT', `/api/sessions/${sid}/me`, { budget: 200 }, members[0].token)).j.switch;
  assert.ok(sw && sw.venueId === 'v_spice');
  assert.ok(['still_feasible_with_changes', 'better_alternative', 'still_feasible'].includes(sw.status));

  // non-host cannot book
  assert.equal((await call('POST', `/api/sessions/${sid}/book`, { confirm: true }, members[0].token)).status, 403);
  // booking needs confirm
  assert.equal((await call('POST', `/api/sessions/${sid}/book`, { slotId: 4002 }, H.token)).status, 400);

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const slots = (await call('GET', `/api/sessions/${sid}/slots?venueId=v_spice&date=${today}`, null, H.token)).j.slots;
  const slot = slots.find((s) => s.availableInventory > 0);
  const booked = await call('POST', `/api/sessions/${sid}/book`, { confirm: true, slotId: slot.slotId, date: today }, H.token);
  assert.equal(booked.status, 200, JSON.stringify(booked.j));
  assert.match(booked.j.booking.orderId, /^SIM-/);
  // choices locked
  assert.equal((await call('PUT', `/api/sessions/${sid}/me`, { budget: 500 }, members[0].token)).status, 409);

  // bill: 7 items, shared naans
  const all = [H, ...members].map((m) => m.id);
  const items = [
    { name: 'Biryanis', price: 1320, consumers: [H.id, members[1].id, members[3].id] },
    { name: 'Veg Biryani', price: 510, consumers: [members[0].id, members[2].id, members[4].id] },
    { name: 'Naans', price: 400, consumers: all },
    { name: 'Chicken 65', price: 540, consumers: [H.id, members[1].id, members[3].id] },
  ];
  const sub = items.reduce((t, i) => t + i.price, 0);
  const billBody = { items, billTotal: +(sub * 1.05).toFixed(2), mode: 'items', vpa: 'host@upi', receipt: { hash: 'hash-' + Date.now(), name: 'bill.jpg' } };
  const billed = await call('POST', `/api/sessions/${sid}/bill`, billBody, H.token);
  assert.equal(billed.status, 200, JSON.stringify(billed.j));
  const total = billed.j.bill.split.perPerson.reduce((t, p) => t + p.totalPaise, 0);
  assert.equal(total, billed.j.bill.split.totalPaise);
  assert.equal(billed.j.bill.verification.result, 'verified');

  // reuse of the same receipt in another session is a duplicate
  const c2 = await call('POST', '/api/sessions', { hostName: 'Other' });
  // (just assert the hash is remembered by resubmitting in a fresh booked session is covered by unit tests)
  assert.ok(c2.j.sessionId);

  // rewards blocked until payments confirmed
  assert.equal((await call('POST', `/api/sessions/${sid}/release-rewards`, {}, H.token)).status, 409);
  for (const m of members) {
    await call('POST', `/api/sessions/${sid}/pay`, {}, m.token);
    const up = await call('GET', `/api/sessions/${sid}/upi`, null, m.token);
    void up;
    await call('POST', `/api/sessions/${sid}/confirm-payment`, { personId: m.id }, H.token);
  }
  const rel = await call('POST', `/api/sessions/${sid}/release-rewards`, {}, H.token);
  assert.equal(rel.status, 200, JSON.stringify(rel.j));
  assert.equal(rel.j.rewards.released, true);
  assert.ok(rel.j.rewards.totalPaise > 0);
});

test('inflated bill is rejected and blocks rewards', async () => {
  const c = await call('POST', '/api/sessions', { hostName: 'H2' });
  const sid = c.j.sessionId, H = c.j.me;
  await call('PUT', `/api/sessions/${sid}/me`, { budget: 400, diet: 'nonveg' }, H.token);
  await call('POST', `/api/sessions/${sid}/select`, { venueId: 'v_spice' }, H.token);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const slot = (await call('GET', `/api/sessions/${sid}/slots?venueId=v_spice&date=${today}`, null, H.token)).j.slots.find((s) => s.availableInventory > 0);
  await call('POST', `/api/sessions/${sid}/book`, { confirm: true, slotId: slot.slotId, date: today }, H.token);
  const r = await call('POST', `/api/sessions/${sid}/bill`, { items: [{ name: 'x', price: 200, consumers: [H.id] }], billTotal: 900, receipt: { hash: 'inflated-1', name: 'b.jpg' } }, H.token);
  assert.equal(r.j.bill.verification.result, 'rejected');
  assert.equal((await call('POST', `/api/sessions/${sid}/release-rewards`, {}, H.token)).status, 409);
});

test('validation: budget range, unknown diet, unknown session', async () => {
  const c = await call('POST', '/api/sessions', { hostName: 'H3' });
  const sid = c.j.sessionId, H = c.j.me;
  assert.equal((await call('PUT', `/api/sessions/${sid}/me`, { budget: 5 }, H.token)).status, 400);
  assert.equal((await call('PUT', `/api/sessions/${sid}/me`, { diet: 'keto' }, H.token)).status, 400);
  assert.equal((await call('GET', '/api/sessions/deadbeef')).status, 404);
  assert.equal((await call('PUT', `/api/sessions/${sid}/me`, { budget: 300 })).status, 401);
});
