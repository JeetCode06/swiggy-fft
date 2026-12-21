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

  // After the meal the host types (or scans) the bill; everyone puts their name on what they had.
  const line = (body, who = H) => call('POST', `/api/sessions/${sid}/line`, body, who.token);
  assert.equal((await line({ name: 'Biryanis', price: 1320 }, members[0])).status, 403, 'only the host edits the bill');
  assert.equal((await line({ name: 'Free air', price: -50 })).status, 400, 'no negative amounts');
  assert.equal((await line({ name: '', price: 100 })).status, 400, 'every line needs a name');
  let v2 = (await line({ name: 'Biryanis', price: 1320 })).j;
  v2 = (await line({ name: 'Veg Biryani', price: 510 })).j;
  v2 = (await line({ name: 'Naans', price: 400 })).j;
  const id = (n) => v2.lines.find((l) => l.name === n).id;
  const claim = (who, lineId, extra = {}) => call('POST', `/api/sessions/${sid}/claim`, { lineId, ...extra }, who.token);
  for (const m of [H, members[1], members[3]]) await claim(m, id('Biryanis'));
  for (const m of [members[0], members[2], members[4]]) await claim(m, id('Veg Biryani'));
  assert.equal((await claim(members[0], id('Naans'), { personId: members[1].id })).status, 403, "can't put someone else's name on a line");

  // non-host can't split; every line needs a name first (host can override)
  assert.equal((await call('POST', `/api/sessions/${sid}/bill`, { billTotal: 2341.5 }, members[0].token)).status, 403);
  const early = await call('POST', `/api/sessions/${sid}/bill`, { billTotal: 2341.5 }, H.token);
  assert.equal(early.status, 409);
  assert.match(early.j.error, /Nobody has put their name on Naans/);
  await claim(members[2], id('Naans'), { op: 'everyone' });
  const billed = await call('POST', `/api/sessions/${sid}/bill`, { billTotal: 2341.5, items: [{ name: 'Sneaky', price: 99999, consumers: [members[0].id] }] }, H.token);
  assert.equal(billed.status, 200, JSON.stringify(billed.j));
  assert.ok(!billed.j.bill.items.some((i) => i.name === 'Sneaky'), 'lines come only from the bill');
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
  assert.equal((await call('POST', `/api/sessions/${sid}/claim`, { lineId: billed.j.lines[0].id }, members[0].token)).status, 409, 'names lock once split');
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

test('after the meal: scan the bill, claim lines, water split evenly, tax by what each had, nobody pays a negative amount', async () => {
  const c = await call('POST', '/api/sessions', { hostName: 'Host', studentToken: await student() });
  const sid = c.j.sessionId, H = c.j.me;
  const A = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Asha', studentToken: await student() })).j.me;
  const Z = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Zoe', studentToken: await student() })).j.me;
  for (const m of [H, A, Z]) await call('PUT', `/api/sessions/${sid}/me`, { budget: 900, diet: 'nonveg' }, m.token);
  const photo = 'data:image/png;base64,' + fs.readFileSync(new URL('./fixtures/bill.png', import.meta.url)).toString('base64');
  assert.equal((await call('POST', `/api/sessions/${sid}/scan`, { image: photo }, H.token)).status, 409, 'the bill comes after booking');
  let v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  const vid = v.solution.ranked[0].venue.id;
  await call('POST', `/api/sessions/${sid}/select`, { venueId: vid }, H.token);
  const day = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const slot = (await call('GET', `/api/sessions/${sid}/slots?venueId=${vid}&date=${day}`, null, H.token)).j.slots.find((x) => x.availableInventory > 0);
  await call('POST', `/api/sessions/${sid}/book`, { confirm: true, slotId: slot.slotId, date: day }, H.token);

  // only the host scans; the photo of a real-looking bill becomes lines
  assert.equal((await call('POST', `/api/sessions/${sid}/scan`, { image: photo }, A.token)).status, 403);
  const scanned = await call('POST', `/api/sessions/${sid}/scan`, { image: photo }, H.token);
  assert.equal(scanned.status, 200, JSON.stringify(scanned.j));
  v = scanned.j;
  assert.equal(v.lines.length, 9);
  assert.equal(v.scan.printedTotalPaise, 151800);
  const L = (n) => v.lines.find((l) => l.name.toLowerCase().startsWith(n));
  assert.equal(L('chicken biryani').qty, 2);
  assert.ok(L('mineral').everyone, 'water is split between everyone');
  assert.ok(['cgst', 'sgst', 'service'].every((n) => L(n).kind === 'tax' && !L(n).everyone), 'taxes and service are tax lines, not dishes');
  assert.equal((await call('POST', `/api/sessions/${sid}/claim`, { lineId: L('cgst').id }, A.token)).status, 400, 'nobody taps a tax line');
  const claim = (who, n, extra = {}) => call('POST', `/api/sessions/${sid}/claim`, { lineId: L(n).id, ...extra }, who.token);
  await claim(H, 'chicken biryani'); await claim(A, 'chicken biryani'); // shared by two
  await claim(A, 'paneer'); await claim(H, 'butter naan'); await claim(A, 'fresh lime'); await claim(H, 'gulab');
  // Zoe had nothing of her own; the host fixes a misread price
  v = (await call('POST', `/api/sessions/${sid}/line`, { id: L('gulab').id, price: 140 }, H.token)).j;
  v = (await call('POST', `/api/sessions/${sid}/bill`, {}, H.token)).j; // total defaults to the printed one
  assert.equal(v.bill.billTotalPaise, 151800);
  const pp = Object.fromEntries(v.bill.settlement.perPerson.map((p) => [p.id, p]));
  // Zoe had only her even part of the water (60 / 3 = 20), so she pays tax and service on ₹20 of food, not a third of it.
  const st = v.bill.settlement, foodAll = st.perPerson.reduce((t, p) => t + p.foodPaise, 0);
  assert.equal(pp[Z.id].foodPaise, 2000);
  assert.equal(st.extrasPaise, 151800 - foodAll, 'tax, service and the rest are what the dishes leave');
  for (const p of st.perPerson) assert.ok(Math.abs(p.extrasPaise - (st.extrasPaise * p.foodPaise) / foodAll) <= 1, `${p.name}'s tax is in proportion to their food`);
  assert.ok(pp[Z.id].extrasPaise < 300, 'not an equal third of ₹138 tax and service');
  assert.ok(Object.values(pp).every((p) => p.payPaise >= 0));
  assert.equal(v.bill.settlement.payTotalPaise, v.bill.settlement.billToPayPaise);
  // the host can reopen before anyone pays; names stay
  v = (await call('POST', `/api/sessions/${sid}/reopen`, {}, H.token)).j;
  assert.equal(v.stage, 'booked');
  assert.ok(v.lines.find((l) => l.name.toLowerCase().startsWith('chicken biryani')).claims.length === 2);
  v = (await call('POST', `/api/sessions/${sid}/bill`, {}, H.token)).j;
  // the restaurant's side, before and after the money lands: no names, emails or budgets
  let rv = (await call('GET', `/api/sessions/${sid}/restaurant`)).j;
  assert.equal(rv.booking.guests, 3);
  assert.equal(rv.settlement, null);
  assert.deepEqual(rv.paying, { paid: 0, of: 3 });
  assert.match(rv.reward.reason || '', /verified students/, 'three students: the restaurant is told no reward is coming, and why');
  for (const m of [A, Z, H]) v = (await call('POST', `/api/sessions/${sid}/pay`, {}, m.token)).j;
  assert.ok(v.settlement);
  rv = (await call('GET', `/api/sessions/${sid}/restaurant`)).j;
  assert.equal(rv.settlement.paidPaise, v.bill.settlement.billToPayPaise);
  assert.equal(rv.netPaise, rv.settlement.paidPaise - (v.rewards?.released ? v.rewards.totalPaise : 0));
  assert.ok(!/Asha|Zoe|Host|@|budget/i.test(JSON.stringify(rv)), 'the restaurant sees no names, emails or budgets');
});

test('someone with nothing on the bill pays nothing and is never asked to', async () => {
  const c = await call('POST', '/api/sessions', { hostName: 'Host', studentToken: await student() });
  const sid = c.j.sessionId, H = c.j.me;
  const Z = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Zoe', studentToken: await student() })).j.me;
  for (const m of [H, Z]) await call('PUT', `/api/sessions/${sid}/me`, { budget: 900, diet: 'nonveg' }, m.token);
  let v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  await call('POST', `/api/sessions/${sid}/select`, { venueId: v.solution.ranked[0].venue.id }, H.token);
  const day = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const slot = (await call('GET', `/api/sessions/${sid}/slots?venueId=${v.solution.ranked[0].venue.id}&date=${day}`, null, H.token)).j.slots.find((x) => x.availableInventory > 0);
  await call('POST', `/api/sessions/${sid}/book`, { confirm: true, slotId: slot.slotId, date: day }, H.token);
  v = (await call('POST', `/api/sessions/${sid}/line`, { name: 'Butter Chicken', price: 300 }, H.token)).j;
  await call('POST', `/api/sessions/${sid}/claim`, { lineId: v.lines[0].id }, H.token);
  v = (await call('POST', `/api/sessions/${sid}/bill`, { billTotal: 315 }, H.token)).j;
  assert.equal(v.payments[Z.id].status, 'nothing');
  assert.ok(v.bill.checks.some((t) => /Zoe had nothing on the bill/.test(t)));
  assert.equal((await call('POST', `/api/sessions/${sid}/pay`, {}, Z.token)).status, 409);
  v = (await call('POST', `/api/sessions/${sid}/pay`, {}, H.token)).j;
  assert.ok(v.settlement, 'settles without Zoe paying');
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
  let v = (await call('POST', `/api/sessions/${sid}/line`, { name: 'Chicken Biryani', price: 320 }, H.token)).j;
  v = (await call('POST', `/api/sessions/${sid}/line`, { name: 'Raita', price: 60 }, H.token)).j;
  for (const name of ['Total', 'Grand Total', 'Bill Total', 'Cash']) { // typed by hand, a total is still not a dish
    const r = await call('POST', `/api/sessions/${sid}/line`, { name, price: 380 }, H.token);
    assert.equal(r.status, 400, name);
    assert.match(r.j.error, /not something anyone ate/);
  }
  await call('POST', `/api/sessions/${sid}/claim`, { lineId: v.lines[0].id }, A.token);
  await call('POST', `/api/sessions/${sid}/claim`, { lineId: v.lines[1].id }, A.token);
  await call('POST', `/api/sessions/${sid}/claim`, { lineId: v.lines[1].id }, H.token);
  v = (await call('POST', `/api/sessions/${sid}/bill`, { billTotal: 400 }, H.token)).j;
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

test('tax is shared by what each person ate, not equally (the four-friends bill)', async () => {
  // Fries ₹350 shared by three, pizza and pasta ₹225 each, dosa ₹90, biriyani ₹400 = ₹1,290;
  // CGST ₹64.50 + SGST ₹64.50 = ₹129, a flat 10%, so the total is ₹1,419.
  const c = await call('POST', '/api/sessions', { hostName: 'Anwesha', studentToken: await student() });
  const sid = c.j.sessionId, An = c.j.me;
  const Ri = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Riya', studentToken: await student() })).j.me;
  const Ah = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Ahan', studentToken: await student() })).j.me;
  const Po = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Poorna', studentToken: await student() })).j.me;
  for (const m of [An, Ri, Ah, Po]) await call('PUT', `/api/sessions/${sid}/me`, { budget: 900, diet: 'nonveg' }, m.token);
  let v = (await call('GET', `/api/sessions/${sid}`, null, An.token)).j;
  const vid = v.solution.ranked[0].venue.id;
  await call('POST', `/api/sessions/${sid}/select`, { venueId: vid }, An.token);
  const day = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const slot = (await call('GET', `/api/sessions/${sid}/slots?venueId=${vid}&date=${day}`, null, An.token)).j.slots.find((x) => x.availableInventory > 0);
  await call('POST', `/api/sessions/${sid}/book`, { confirm: true, slotId: slot.slotId, date: day }, An.token);
  for (const [name, price, kind] of [['French Fries', 350], ['Pizza', 225], ['Pasta', 225], ['Masala Dosa', 90], ['Biriyani', 400], ['CGST 2.5%', 64.5, 'shared'], ['SGST 2.5%', 64.5, 'tax']]) {
    v = (await call('POST', `/api/sessions/${sid}/line`, { name, price, qty: 1, kind: kind || 'item' }, An.token)).j;
  }
  const L = (n) => v.lines.find((l) => l.name.startsWith(n));
  assert.equal(L('CGST').kind, 'tax', 'a GST line typed as "everyone" still counts as tax');
  const claim = (m, n) => call('POST', `/api/sessions/${sid}/claim`, { lineId: L(n).id }, m.token);
  for (const m of [An, Ri, Ah]) await claim(m, 'French Fries');
  await claim(An, 'Pizza'); await claim(Ri, 'Pasta'); await claim(Ah, 'Masala Dosa'); await claim(Po, 'Biriyani');
  v = (await call('POST', `/api/sessions/${sid}/bill`, { billTotal: 1419 }, An.token)).j;
  const st = v.bill.settlement, by = Object.fromEntries(st.perPerson.map((p) => [p.name, p]));
  assert.equal(st.extrasPaise, 12900);
  // 10% of each person's food: ₹34.17, ₹34.17, ₹20.67, ₹40.00 (to the paisa, adding back to exactly ₹129)
  for (const [n, tax] of [['Anwesha', 3417], ['Riya', 3417], ['Ahan', 2067], ['Poorna', 4000]]) assert.ok(Math.abs(by[n].extrasPaise - tax) <= 1, `${n} tax ${by[n].extrasPaise}`);
  assert.equal(st.perPerson.reduce((t, p) => t + p.extrasPaise, 0), 12900);
  assert.equal(st.perPerson.reduce((t, p) => t + p.totalPaise, 0), 141900);
  assert.deepEqual(v.bill.checks, [], 'the lines add up, so no warnings');
});

test('a broken photo gets a friendly error, the server stays up, and the next real photo still scans', async () => {
  const c = await call('POST', '/api/sessions', { hostName: 'Host', studentToken: await student() });
  const sid = c.j.sessionId, H = c.j.me;
  await call('PUT', `/api/sessions/${sid}/me`, { budget: 900, diet: 'nonveg' }, H.token);
  let v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  const vid = v.solution.ranked[0].venue.id;
  await call('POST', `/api/sessions/${sid}/select`, { venueId: vid }, H.token);
  const day = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const slot = (await call('GET', `/api/sessions/${sid}/slots?venueId=${vid}&date=${day}`, null, H.token)).j.slots.find((x) => x.availableInventory > 0);
  await call('POST', `/api/sessions/${sid}/book`, { confirm: true, slotId: slot.slotId, date: day }, H.token);
  for (const junk of ['data:image/png;base64,AAAA', 'data:image/jpeg;base64,' + Buffer.from('not an image at all').toString('base64')]) {
    const r = await call('POST', `/api/sessions/${sid}/scan`, { image: junk }, H.token);
    assert.equal(r.status, 422);
    assert.match(r.j.error, /Couldn't read that photo/);
  }
  const photo = 'data:image/png;base64,' + fs.readFileSync(new URL('./fixtures/bill.png', import.meta.url)).toString('base64');
  const ok = await call('POST', `/api/sessions/${sid}/scan`, { image: photo }, H.token);
  assert.equal(ok.status, 200);
  assert.equal(ok.j.lines.length, 9);
});

test('budgets stay private: others see "ready" and "tight", never the number; times that suit are saved', async () => {
  const c = await call('POST', '/api/sessions', { hostName: 'Host', studentToken: await student() });
  const sid = c.j.sessionId, H = c.j.me;
  const A = (await call('POST', `/api/sessions/${sid}/join`, { name: 'Asha', studentToken: await student() })).j.me;
  await call('PUT', `/api/sessions/${sid}/me`, { budget: 913, diet: 'nonveg', times: ['20:00', '20:30', 'nope', '25:00'] }, H.token);
  await call('PUT', `/api/sessions/${sid}/me`, { budget: 137, diet: 'veg', wants: ['Chicken Biryani'] }, A.token);
  const v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  const raw = JSON.stringify(v);
  assert.ok(!raw.includes('137'), "Asha's budget never reaches the host's phone");
  assert.equal(v.people.find((p) => p.name === 'Asha').ready, true);
  assert.equal(v.people.find((p) => p.name === 'Host').budget, 913, 'you still see your own');
  assert.deepEqual(v.people.find((p) => p.name === 'Host').times, ['20:00', '20:30']);
  const mine = (await call('GET', `/api/sessions/${sid}`, null, A.token)).j;
  assert.ok(!JSON.stringify(mine).includes('913'), "and the host's never reaches Asha's");
});

test('a remembered sign-in can be checked before anyone types a name', async () => {
  const tok = await student();
  assert.equal((await fetch(B + '/api/verify/me', { headers: { 'x-student': tok } })).status, 200);
  assert.equal((await fetch(B + '/api/verify/me', { headers: { 'x-student': tok.slice(0, -2) + 'xx' } })).status, 401);
  assert.equal((await fetch(B + '/api/verify/me')).status, 401);
});

test('a bill read on the phone arrives as text: the server makes the lines by the same rules and checks them', async () => {
  const c = await call('POST', '/api/sessions', { hostName: 'Host', studentToken: await student() });
  const sid = c.j.sessionId, H = c.j.me;
  await call('PUT', `/api/sessions/${sid}/me`, { budget: 900, diet: 'nonveg' }, H.token);
  const v = (await call('GET', `/api/sessions/${sid}`, null, H.token)).j;
  const vid = v.solution.ranked[0].venue.id;
  await call('POST', `/api/sessions/${sid}/select`, { venueId: vid }, H.token);
  const day = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const slot = (await call('GET', `/api/sessions/${sid}/slots?venueId=${vid}&date=${day}`, null, H.token)).j.slots.find((x) => x.availableInventory > 0);
  await call('POST', `/api/sessions/${sid}/book`, { confirm: true, slotId: slot.slotId, date: day }, H.token);
  const cfg = await fetch(B + '/api/config').then((r) => r.json());
  assert.equal(cfg.billReader, 'phone', 'no vision model on this server, so phones read bills themselves');
  const text = ['KOLKATA : 78', 'Item   Qty. Price   Amount', 'Chicken Katsu Ramen  1 475.00  475.00', 'Tiramisu (Classic)  1 275.00  275.00', 'Total Qty: 2  Sub Total  750.00', 'CGST 2.5%  18.75', 'SGST 2.5%  18.75', 'Round off  -0.50', 'Grand Total  787.00'].join('\n');
  const r = await call('POST', `/api/sessions/${sid}/scan`, { text, confidence: 88 }, H.token);
  assert.equal(r.status, 200);
  assert.deepEqual(r.j.lines.map((l) => l.name), ['Chicken Katsu Ramen', 'Tiramisu (Classic)', 'CGST 2.5%', 'SGST 2.5%']);
  assert.equal(r.j.scan.checked, true);
  const junk = await call('POST', `/api/sessions/${sid}/scan`, { text: 'THANK YOU\nVISIT AGAIN' }, H.token);
  assert.equal(junk.status, 422);
  // the reader itself is served from here, long-cached, never from a third-party CDN
  const w = await fetch(B + '/vendor/tesseract/worker.min.js');
  assert.equal(w.status, 200);
  assert.match(w.headers.get('cache-control'), /max-age=2592000/);
  assert.equal((await fetch(B + '/vendor/tesseract/../../server/index.js')).status, 404);
  assert.equal((await fetch(B + '/vendor/tesseract/core/../package.json')).status, 404);
});

test("Swiggy's logos are served from here, byte for byte the official square logos", async () => {
  const crypto = await import('node:crypto');
  // Square logos from mcp.swiggy.com/builders/docs/operate/brand-guidelines, at 128 px with the 20% corners.
  const official = { 'swiggy-logo-square.png': '657f59e7590a895466e2b0629ba5e1e0a621879d740a72323dc6287d9d983ec5', 'dineout-logo-square.png': 'fabc95e18274dfbb762be06222f390c3356fea4560d40112380ab40781c695b1' };
  for (const [name, sha] of Object.entries(official)) {
    const r = await fetch(`${B}/brand/${name}`);
    assert.equal(r.status, 200, name);
    assert.equal(r.headers.get('content-type'), 'image/png');
    assert.match(r.headers.get('cache-control'), /max-age=604800/);
    assert.equal(crypto.createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex'), sha, `${name} is the untouched original`);
  }
  assert.equal((await fetch(`${B}/brand/../../server/index.js`)).status, 404);
  assert.match((await fetch(B + '/app.js')).headers.get('cache-control'), /no-store/, "the app's own files are never cached");
});

test('the app is called Swiggy Squads everywhere a person can see, and says it is not an official Swiggy app', async () => {
  const page = await fetch(B + '/').then((r) => r.text());
  assert.match(page, /<title>Swiggy Squads<\/title>/);
  assert.match(page, /aria-label="Swiggy Squads home"[\s\S]*<span>Swiggy Squads<\/span>/);
  const app = await fetch(B + '/app.js').then((r) => r.text());
  assert.match(app, /not an official Swiggy app/);
  assert.match(app, /on Swiggy Squads/, 'messages people share name the app');
  for (const f of ['/', '/app.js', '/style.css']) assert.doesNotMatch(await fetch(B + f).then((r) => r.text()), /Group Dine/i, `${f} still says the old name`);
});
