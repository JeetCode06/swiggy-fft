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
  proc = spawn(process.execPath, [path.resolve('server/index.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT), SWIGGY_MODE: '' }, stdio: 'ignore' });
  for (let i = 0; i < 300; i++) { // up to 30 s: slow disks can take a while to load the server
    try { await fetch(B + '/api/config'); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
});
after(() => proc.kill());

const call = async (method, p, body, tok) => {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', ...(tok ? { 'x-token': tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json() };
};
let n = 0;
async function student(email = `s${++n}x${Date.now() % 100000}@nitc.ac.in`) {
  const s = await call('POST', '/api/verify/start', { email });
  assert.equal(s.status, 200, JSON.stringify(s.j));
  const c = await call('POST', '/api/verify/confirm', { challengeId: s.j.challengeId, code: s.j.demoCode });
  assert.equal(c.status, 200);
  return c.j.studentToken;
}
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

test('verification gates joining: no token, non-college email, are refused; the same email signs back in', async () => {
  assert.equal((await call('POST', '/api/sessions', { hostName: 'H' })).status, 403);
  assert.equal((await call('POST', '/api/verify/start', { email: 'me@gmail.com' })).status, 400);
  const c = await call('POST', '/api/sessions', { hostName: 'H', studentToken: await student() });
  assert.equal(c.status, 201);
  const sid = c.j.sessionId;
  assert.equal((await call('POST', `/api/sessions/${sid}/join`, { name: 'X' })).status, 403);
  const email = `dup${Date.now()}@nitc.ac.in`;
  assert.equal((await call('POST', `/api/sessions/${sid}/join`, { name: 'A', studentToken: await student(email) })).status, 201);
  const again = await call('POST', `/api/sessions/${sid}/join`, { name: 'A2', studentToken: await student(email) });
  assert.equal(again.status, 200, 'same email on a new phone signs back in');
  assert.equal(again.j.rejoined, true);
  assert.equal((await call('GET', `/api/sessions/${sid}`, null, c.j.me.token)).j.people.length, 2, 'no duplicate member');
  const v = (await call('GET', `/api/sessions/${sid}`, null, c.j.me.token)).j;
  assert.ok(v.people.every((p) => p.verified && p.institution === 'NIT Calicut'));
  assert.ok(!JSON.stringify(v.people.filter((p) => p.id !== v.me.id)).includes('@'), "other members' emails never leak");
});

test('full flow: verified table books, settles once through Dineout Pay, rewards credit automatically', async () => {
  const c = await call('POST', '/api/sessions', { hostName: 'Host', title: 'Test', studentToken: await student() });
  const sid = c.j.sessionId, H = c.j.me;
  const members = [];
  for (const name of ['Asha', 'Bilal', 'Chen', 'Dev', 'Esha']) members.push({ name, ...(await call('POST', `/api/sessions/${sid}/join`, { name, studentToken: await student() })).j.me });
  const prefs = [[H, 400, 'nonveg', ['biryani']], [members[0], 300, 'veg'], [members[1], 400, 'meat', ['biryani']], [members[2], 300, 'veg'], [members[3], 300, 'nonveg'], [members[4], 300, 'veg']];
  for (const [m, budget, diet, wants = []] of prefs) assert.equal((await call('PUT', `/api/sessions/${sid}/me`, { budget, diet, wants }, m.token)).status, 200);
  let v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  assert.equal(v.readyCount, 6);
  assert.ok(!JSON.stringify(v).includes(H.token), 'tokens never leak');

  await call('POST', `/api/sessions/${sid}/select`, { venueId: 'v_spice' }, H.token);
  const av = (await call('GET', `/api/sessions/${sid}/availability?venues=v_spice,v_wok&date=${today()}`, null, H.token)).j;
  assert.ok(av.venues.v_spice && typeof av.venues.v_spice.count === 'number');

  const sw = (await call('PUT', `/api/sessions/${sid}/me`, { budget: 220 }, members[0].token)).j.switch;
  assert.ok(sw && sw.venueId === 'v_spice');
  await call('PUT', `/api/sessions/${sid}/me`, { budget: 300 }, members[0].token);

  assert.equal((await call('POST', `/api/sessions/${sid}/book`, { confirm: true }, members[0].token)).status, 403);
  const tomorrow = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const slots = (await call('GET', `/api/sessions/${sid}/slots?venueId=v_spice&date=${tomorrow}`, null, H.token)).j.slots;
  const slot = slots.find((s) => s.availableInventory > 0);
  const booked = await call('POST', `/api/sessions/${sid}/book`, { confirm: true, slotId: slot.slotId, date: tomorrow }, H.token);
  assert.equal(booked.status, 200, JSON.stringify(booked.j));

  // After the meal, each person adds what they had; shared dishes name who shared them.
  const others = (me) => [H, ...members].map((m) => m.id).filter((id) => id !== me.id);
  const add = (who, name, price, sharedWith = []) => call('POST', `/api/sessions/${sid}/order`, { name, price, sharedWith }, who.token);
  assert.equal((await add(H, 'Biryanis', 1320, [members[1].id, members[3].id])).status, 200);
  assert.equal((await add(members[0], 'Veg Biryani', 510, [members[2].id, members[4].id])).status, 200);
  const naan = await add(members[2], 'Naans', 400, others(members[2]));
  assert.equal(naan.status, 200);
  assert.equal((await add(members[1], 'Free air', -50)).status, 400, 'no negative prices');
  assert.equal((await add(members[1], '', 100)).status, 400, 'dish needs a name');
  const naanId = naan.j.orders.find((o) => o.name === 'Naans').id;
  assert.equal((await call('POST', `/api/sessions/${sid}/order-remove`, { id: naanId }, members[1].token)).status, 403, "can't remove someone else's dish");

  // non-host can't split; a bill amount is required; everyone should be done first (host can override)
  assert.equal((await call('POST', `/api/sessions/${sid}/bill`, { billTotal: 2341.5 }, members[0].token)).status, 403);
  assert.equal((await call('POST', `/api/sessions/${sid}/bill`, {}, H.token)).status, 400);
  const early = await call('POST', `/api/sessions/${sid}/bill`, { billTotal: 2341.5 }, H.token);
  assert.equal(early.status, 409);
  assert.match(early.j.error, /finished adding dishes/);
  for (const m of members) await call('POST', `/api/sessions/${sid}/orders-done`, {}, m.token);
  const billed = await call('POST', `/api/sessions/${sid}/bill`, { billTotal: 2341.5, items: [{ name: 'Sneaky', price: 99999, consumers: [members[0].id] }] }, H.token);
  assert.equal(billed.status, 200, JSON.stringify(billed.j));
  assert.ok(!billed.j.bill.items.some((i) => i.name === 'Sneaky'), 'dishes come only from what people added');
  const st = billed.j.bill.settlement;
  assert.equal(billed.j.bill.pricing.percent, 15, 'Spice Route lists Flat 15% off');
  assert.equal(st.payTotalPaise, st.billToPayPaise);
  assert.equal(st.billToPayPaise, 234150 - Math.round(234150 * 0.15));
  assert.ok(Object.values(billed.j.payments).every((p) => p.status === 'due'));

  // members pay their own shares; host too. Nobody fronts the bill.
  for (const m of members) await call('POST', `/api/sessions/${sid}/pay`, {}, m.token);
  v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  assert.equal(v.settlement, null, 'not settled until everyone has paid');
  assert.equal((await call('POST', `/api/sessions/${sid}/bill`, { billTotal: 9999 }, H.token)).status, 409, 'bill locks once anyone has paid');
  assert.equal((await call('POST', `/api/sessions/${sid}/reopen`, {}, H.token)).status, 409, "can't reopen once someone has paid");
  assert.equal((await call('POST', `/api/sessions/${sid}/order`, { name: 'Late chai', price: 20 }, members[0].token)).status, 409, 'dishes lock once split');
  v = (await call('POST', `/api/sessions/${sid}/pay`, {}, H.token)).j;
  assert.ok(v.settlement && /^DP-/.test(v.settlement.ref));
  assert.equal(v.settlement.paidPaise, st.billToPayPaise);
  assert.equal(v.stage, 'settled');
  assert.equal(v.rewards.released, true);
  assert.equal(v.rewards.totalPaise, v.rewards.perPerson.reduce((t, p) => t + p.rewardPaise, 0));
  assert.equal(v.captured.verifiedStudents, 6);
  assert.equal(v.captured.dineoutPayPaise, st.billToPayPaise);
});

test('validation: budget range, unknown diet, unknown session, no token', async () => {
  const c = await call('POST', '/api/sessions', { hostName: 'H3', studentToken: await student() });
  const sid = c.j.sessionId, H = c.j.me;
  assert.equal((await call('PUT', `/api/sessions/${sid}/me`, { budget: 5 }, H.token)).status, 400);
  assert.equal((await call('PUT', `/api/sessions/${sid}/me`, { diet: 'keto' }, H.token)).status, 400);
  assert.equal((await call('GET', '/api/sessions/deadbeef')).status, 404);
  assert.equal((await call('PUT', `/api/sessions/${sid}/me`, { budget: 300 })).status, 401);
});

test('votes, last-minute opt-out, cancel, and history', async () => {
  const tH = await student(), tA = await student(), tB = await student();
  const c = await call('POST', '/api/sessions', { hostName: 'Host', title: 'Votes', studentToken: tH });
  const sid = c.j.sessionId, H = c.j.me;
  const A = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Asha', studentToken: tA })).j.me;
  const Bm = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Bilal', studentToken: tB })).j.me;
  for (const [m, d] of [[H, 'nonveg'], [A, 'veg'], [Bm, 'nonveg']]) await call('PUT', `/api/sessions/${sid}/me`, { budget: 400, diet: d }, m.token);
  let v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  const second = v.solution.ranked[1].venue.id, first = v.solution.ranked[0].venue.id;
  // a "not for me" is advice for the host: the place stays on the list, lower down, with the count
  v = (await call('POST', `/api/sessions/${sid}/vote`, { venueId: first, value: 'no' }, A.token)).j;
  const stillThere = v.solution.ranked.find((r) => r.venue.id === first);
  assert.ok(stillThere, 'not hidden');
  assert.equal(stillThere.nos, 1);
  assert.deepEqual(v.votes[first].nos, [A.id]);
  assert.notEqual(v.solution.ranked[0].venue.id, first, 'moved down');
  // the host has the final say, even on a place someone said no to
  assert.equal((await call('POST', `/api/sessions/${sid}/select`, { venueId: first }, A.token)).status, 403);
  assert.equal((await call('POST', `/api/sessions/${sid}/select`, { venueId: first }, H.token)).status, 200);
  await call('POST', `/api/sessions/${sid}/select`, { venueId: null }, H.token);
  // likes lift a place
  await call('POST', `/api/sessions/${sid}/vote`, { venueId: second, value: 'like' }, H.token);
  v = (await call('POST', `/api/sessions/${sid}/vote`, { venueId: second, value: 'like' }, Bm.token)).j;
  assert.equal(v.solution.ranked[0].venue.id, second);
  assert.equal(v.votes[second].likes.length, 2);
  // opt out
  assert.equal((await call('POST', `/api/sessions/${sid}/leave`, {}, H.token)).status, 409, 'host cancels instead');
  assert.equal((await call('POST', `/api/sessions/${sid}/leave`, {}, Bm.token)).status, 200);
  v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  assert.equal(v.people.length, 2);
  assert.match(v.notice.text, /Bilal can't make it/);
  // cancel archives the group
  assert.equal((await call('POST', `/api/sessions/${sid}/cancel`, {}, A.token)).status, 403);
  v = (await call('POST', `/api/sessions/${sid}/cancel`, {}, H.token)).j;
  assert.equal(v.archived, true);
  assert.equal(v.endedAs, 'cancelled');
  assert.equal((await call('PUT', `/api/sessions/${sid}/me`, { budget: 300 }, A.token)).status, 409);
  const hist = await fetch(B + '/api/history', { headers: { 'x-student': tA } }).then((r) => r.json());
  assert.ok(hist.some((h) => h.id === sid && h.status === 'cancelled'));
});

test('host tools: remove a silent member, unlock hints, pick problem, past slots, cover a share', async () => {
  const c = await call('POST', '/api/sessions', { hostName: 'Host', studentToken: await student() });
  const sid = c.j.sessionId, H = c.j.me;
  const A = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Asha', studentToken: await student() })).j.me;
  const G = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Ghost', studentToken: await student() })).j.me;
  await call('PUT', `/api/sessions/${sid}/me`, { budget: 400, diet: 'nonveg' }, H.token);
  await call('PUT', `/api/sessions/${sid}/me`, { budget: 120, diet: 'meat' }, A.token);

  // Only the host removes, never themselves; the removed member loses access.
  assert.equal((await call('POST', `/api/sessions/${sid}/remove`, { personId: G.id }, A.token)).status, 403);
  assert.equal((await call('POST', `/api/sessions/${sid}/remove`, { personId: H.id }, H.token)).status, 400);
  let v = (await call('POST', `/api/sessions/${sid}/remove`, { personId: G.id }, H.token)).j;
  assert.ok(!v.people.some((p) => p.id === G.id));
  assert.match(v.notice.text, /Ghost was removed/);
  assert.equal((await call('GET', `/api/sessions/${sid}`, null, G.token)).j.me, null);

  // Nothing fits Asha's ₹120: hints name the smallest budget that opens a place, to the nearest ₹10.
  assert.equal(v.solution.ranked.length, 0);
  assert.ok(v.unlock.length > 0);
  for (const h of v.unlock) { assert.equal(h.name, 'Asha'); assert.equal(h.need % 10, 0); assert.ok(h.need > 120); }
  const best = v.unlock[0];
  v = (await call('PUT', `/api/sessions/${sid}/me`, { budget: best.need }, A.token)).j;
  v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  assert.ok(v.solution.ranked.some((r) => r.venue.name === best.venueName), 'the suggested budget really opens that place');
  const lower = (await call('PUT', `/api/sessions/${sid}/me`, { budget: best.need - 10 }, A.token)).j;
  void lower;
  v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  assert.ok(!v.solution.ranked.some((r) => r.venue.name === best.venueName), '₹10 less does not');

  // Pick a place, then a budget change breaks it: the host is told why.
  await call('PUT', `/api/sessions/${sid}/me`, { budget: 450 }, A.token);
  v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  const pick = v.solution.ranked[0].venue.id;
  await call('POST', `/api/sessions/${sid}/select`, { venueId: pick }, H.token);
  await call('PUT', `/api/sessions/${sid}/me`, { budget: 120 }, A.token);
  v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  assert.ok(v.pickProblem?.length && /Asha/.test(v.pickProblem[0]));
  v = (await call('PUT', `/api/sessions/${sid}/me`, { budget: 450 }, A.token)).j;
  v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  assert.equal(v.pickProblem, null);

  // Yesterday's tables are never offered or bookable.
  const yesterday = new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  assert.equal((await call('GET', `/api/sessions/${sid}/slots?venueId=${pick}&date=${yesterday}`, null, H.token)).j.slots.length, 0);
  const tomorrow = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const slot = (await call('GET', `/api/sessions/${sid}/slots?venueId=${pick}&date=${tomorrow}`, null, H.token)).j.slots.find((s) => s.availableInventory > 0);
  assert.equal((await call('POST', `/api/sessions/${sid}/book`, { confirm: true, slotId: slot.slotId, date: yesterday }, H.token)).status, 409);
  assert.equal((await call('POST', `/api/sessions/${sid}/book`, { confirm: true, slotId: slot.slotId, date: tomorrow }, H.token)).status, 200);

  // Bill, then the host covers Asha. Removing people is closed once the bill is split.
  const billed = await call('POST', `/api/sessions/${sid}/bill`, { mode: 'equal', billTotal: 800, items: [{ name: 'Bill', price: 800, consumers: [H.id] }] }, H.token);
  assert.equal(billed.status, 200, JSON.stringify(billed.j));
  assert.equal((await call('POST', `/api/sessions/${sid}/remove`, { personId: A.id }, H.token)).status, 409);
  assert.equal((await call('POST', `/api/sessions/${sid}/cover`, { personId: A.id }, A.token)).status, 403);
  v = (await call('POST', `/api/sessions/${sid}/cover`, { personId: A.id }, H.token)).j;
  assert.equal(v.payments[A.id].status, 'paid');
  assert.equal(v.payments[A.id].coveredBy, H.id);
  assert.equal(v.settlement, null);
  v = (await call('POST', `/api/sessions/${sid}/pay`, {}, H.token)).j;
  assert.ok(v.settlement, 'settles once the host pays too');
  assert.equal(v.archived, true);
});

test('the plan: host sets date and time; picks wait for everyone; names stay distinct', async () => {
  const istDay = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const tok = await student();
  assert.equal((await call('POST', '/api/sessions', { hostName: 'H', studentToken: tok, date: istDay(0), time: '00:05' })).status, 400, 'not in the past');
  assert.equal((await call('POST', '/api/sessions', { hostName: 'H', studentToken: tok, date: istDay(9), time: '20:00' })).status, 400, 'within a week');
  assert.equal((await call('POST', '/api/sessions', { hostName: 'H', studentToken: tok, date: istDay(1), time: '25:00' })).status, 400);
  const c = await call('POST', '/api/sessions', { hostName: 'Anwesha', studentToken: tok, date: istDay(2), time: '13:30' });
  assert.equal(c.status, 201);
  const sid = c.j.sessionId, H = c.j.me;
  let v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  assert.deepEqual([v.plan.date, v.plan.time], [istDay(2), '13:30']);

  // two people with the same name would be impossible to tell apart
  const dup = await call('POST', `/api/sessions/${sid}/join`, { name: 'anwesha', studentToken: await student() });
  assert.equal(dup.status, 409);
  assert.match(dup.j.error, /surname initial/);
  const A = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Anwesha B', studentToken: await student() })).j.me;

  // availability answers for the planned time
  await call('PUT', `/api/sessions/${sid}/me`, { budget: 500, diet: 'nonveg' }, H.token);
  v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  const id = v.solution.ranked[0].venue.id;
  const av = (await call('GET', `/api/sessions/${sid}/availability?venues=${id}`, null, H.token)).j;
  assert.equal(av.date, istDay(2));
  assert.equal(av.venues[id].atPlan.time, '1:30 PM');

  // the host decides once everyone has chosen
  const wait = await call('POST', `/api/sessions/${sid}/select`, { venueId: id }, H.token);
  assert.equal(wait.status, 409);
  assert.match(wait.j.error, /Anwesha B still choosing/);
  await call('PUT', `/api/sessions/${sid}/me`, { budget: 500, diet: 'veg' }, A.token);
  assert.equal((await call('POST', `/api/sessions/${sid}/select`, { venueId: id }, H.token)).status, 200);

  // only the host moves the plan
  assert.equal((await call('POST', `/api/sessions/${sid}/plan`, { date: istDay(3), time: '20:00' }, A.token)).status, 403);
  v = (await call('POST', `/api/sessions/${sid}/plan`, { date: istDay(3), time: '20:00' }, H.token)).j;
  assert.deepEqual([v.plan.date, v.plan.time], [istDay(3), '20:00']);
  assert.match(v.notice.text, /moved the plan/);
});

test('after the meal: shared dishes, someone who had nothing, never a negative payment', async () => {
  const c = await call('POST', '/api/sessions', { hostName: 'Host', studentToken: await student() });
  const sid = c.j.sessionId, H = c.j.me;
  const A = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Asha', studentToken: await student() })).j.me;
  const Z = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Zoe', studentToken: await student() })).j.me;
  for (const m of [H, A, Z]) await call('PUT', `/api/sessions/${sid}/me`, { budget: 600, diet: 'nonveg' }, m.token);
  assert.equal((await call('POST', `/api/sessions/${sid}/order`, { name: 'Too early', price: 100 }, A.token)).status, 409, 'dishes come after booking');
  let v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  const id = v.solution.ranked[0].venue.id;
  await call('POST', `/api/sessions/${sid}/select`, { venueId: id }, H.token);
  const day = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const slot = (await call('GET', `/api/sessions/${sid}/slots?venueId=${id}&date=${day}`, null, H.token)).j.slots.find((x) => x.availableInventory > 0);
  v = (await call('POST', `/api/sessions/${sid}/book`, { confirm: true, slotId: slot.slotId, date: day }, H.token)).j;
  assert.ok(v.menuForBill.length > 0, 'the booked restaurant\'s dishes are offered with prices');

  await call('POST', `/api/sessions/${sid}/order`, { name: 'Butter Chicken', price: 300 }, H.token);
  await call('POST', `/api/sessions/${sid}/order`, { name: 'Garlic Naan', price: 60, qty: 2, sharedWith: [H.id] }, A.token);
  await call('POST', `/api/sessions/${sid}/orders-done`, {}, A.token);
  // Zoe had nothing; the host splits anyway
  v = (await call('POST', `/api/sessions/${sid}/bill`, { billTotal: 441, force: true }, H.token)).j;
  const pp = Object.fromEntries(v.bill.settlement.perPerson.map((p) => [p.id, p]));
  assert.equal(pp[Z.id].payPaise, 0);
  assert.equal(v.payments[Z.id].status, 'nothing');
  assert.ok(v.bill.checks.some((t) => /Zoe added no dishes/.test(t)));
  assert.ok(v.bill.items.some((i) => i.name === 'Garlic Naan ×2' && i.pricePaise === 12000));
  assert.ok(Object.values(pp).every((p) => p.payPaise >= 0));
  assert.equal((await call('POST', `/api/sessions/${sid}/pay`, {}, Z.token)).status, 409, 'nothing to pay');
  // the host can reopen before anyone pays, and dishes can change again
  v = (await call('POST', `/api/sessions/${sid}/reopen`, {}, H.token)).j;
  assert.equal(v.stage, 'booked');
  await call('POST', `/api/sessions/${sid}/order`, { name: 'Lime Soda', price: 81 }, Z.token);
  v = (await call('POST', `/api/sessions/${sid}/bill`, { billTotal: 522, force: true }, H.token)).j;
  assert.equal(v.payments[Z.id].status, 'due');
  for (const m of [A, Z, H]) v = (await call('POST', `/api/sessions/${sid}/pay`, {}, m.token)).j;
  assert.ok(v.settlement);
  assert.equal(v.settlement.paidPaise, v.bill.settlement.billToPayPaise);
});

test('names come from the college email; clashes use the surname initial', async () => {
  const s = await call('POST', '/api/verify/start', { email: `satrajit_b25${n++}cs@nitc.ac.in` });
  const conf = await call('POST', '/api/verify/confirm', { challengeId: s.j.challengeId, code: s.j.demoCode });
  assert.equal(conf.j.name, 'Satrajit');
  assert.ok(!JSON.stringify(conf.j).includes('b25'), 'the roll number is not echoed back');
  const c = await call('POST', '/api/sessions', { studentToken: conf.j.studentToken }); // no name typed
  assert.equal(c.status, 201);
  const sid = c.j.sessionId;
  let v = (await call('GET', `/api/sessions/${sid}`, null, c.j.me.token)).j;
  assert.equal(v.people[0].name, 'Satrajit');
  const A1 = (await call('POST', `/api/sessions/${sid}/join`, { studentToken: await student(`anwesha.dutta.x${n++}@iitm.ac.in`) })).j.me;
  const A2 = await call('POST', `/api/sessions/${sid}/join`, { studentToken: await student(`anwesha.bose.x${n++}@iitm.ac.in`) });
  assert.equal(A2.status, 201);
  v = (await call('GET', `/api/sessions/${sid}`, null, c.j.me.token)).j;
  assert.deepEqual(v.people.map((p) => p.name), ['Satrajit', 'Anwesha', 'Anwesha B']);
  void A1;
  const roll = await call('POST', `/api/sessions/${sid}/join`, { studentToken: await student(`b25${n++}cs@nitc.ac.in`) });
  assert.equal(roll.status, 400, 'a bare roll number has no name, so one must be typed');
});

test('history keeps what each person paid, saved and ate; plan again; past dinners open on any device', async () => {
  const tH = await student(), tA = await student();
  const c = await call('POST', '/api/sessions', { hostName: 'Host', title: 'Biryani night', studentToken: tH });
  const sid = c.j.sessionId, H = c.j.me;
  const A = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Asha', studentToken: tA })).j.me;
  for (const m of [H, A]) await call('PUT', `/api/sessions/${sid}/me`, { budget: 600, diet: 'nonveg' }, m.token);
  await call('POST', `/api/sessions/${sid}/select`, { venueId: 'v_spice' }, H.token);
  const day = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const slot = (await call('GET', `/api/sessions/${sid}/slots?venueId=v_spice&date=${day}`, null, H.token)).j.slots.find((x) => x.availableInventory > 0);
  await call('POST', `/api/sessions/${sid}/book`, { confirm: true, slotId: slot.slotId, date: day }, H.token);
  await call('POST', `/api/sessions/${sid}/order`, { name: 'Chicken Biryani', price: 320 }, A.token);
  await call('POST', `/api/sessions/${sid}/order`, { name: 'Raita', price: 60, sharedWith: [A.id] }, H.token);
  await call('POST', `/api/sessions/${sid}/orders-done`, {}, A.token);
  let v = (await call('POST', `/api/sessions/${sid}/bill`, { billTotal: 400 }, H.token)).j;
  const ashaShare = v.bill.settlement.perPerson.find((p) => p.id === A.id);
  for (const m of [A, H]) v = (await call('POST', `/api/sessions/${sid}/pay`, {}, m.token)).j;
  assert.equal(v.archived, true);

  const hist = await fetch(B + '/api/history', { headers: { 'x-student': tA } }).then((r) => r.json());
  const h = hist.find((x) => x.id === sid);
  assert.equal(h.mine.paidPaise, ashaShare.payPaise);
  assert.equal(h.mine.savedPaise, ashaShare.discountPaise);
  assert.ok(h.mine.savedPaise > 0, 'Spice Route has a Dineout offer');
  assert.deepEqual(h.others, ['Host']);
  assert.equal(h.when.date, day);
  assert.ok(h.myDishes.includes('Chicken Biryani') && h.myDishes.includes('Raita'));

  // Asha opens the past dinner on a new phone: verifying again gets her back in, read-only
  const back = await call('POST', `/api/sessions/${sid}/join`, { studentToken: tA });
  assert.equal(back.status, 200);
  assert.equal(back.j.rejoined, true);
  assert.equal((await call('POST', `/api/sessions/${sid}/join`, { name: 'Stranger', studentToken: await student() })).status, 409, 'strangers cannot join a finished dinner');
  assert.equal((await call('PUT', `/api/sessions/${sid}/me`, { budget: 300 }, back.j.me.token)).status, 409, 'still read-only');

  // plan again: the new group remembers who came, for the host's invite
  const again = await call('POST', '/api/sessions', { hostName: 'Asha', title: 'Biryani night', studentToken: tA, again: sid });
  v = (await call('GET', `/api/sessions/${again.j.sessionId}`, null, again.j.me.token)).j;
  assert.deepEqual(v.again.names, ['Host']);
  const notMine = await call('POST', '/api/sessions', { hostName: 'X', studentToken: await student(), again: sid });
  v = (await call('GET', `/api/sessions/${notMine.j.sessionId}`, null, notMine.j.me.token)).j;
  assert.equal(v.again, null, "can't read someone else's history through plan again");
});
