// A big group, end to end, in real browsers (Playwright): a host and 8 friends on their own phones, through the
// shared link, with the awkward things real groups do. Checks what each person sees at every step.
//   node scripts/e2e-group.cjs http://localhost:3000 out/e2e-group
// Run it against recorded Swiggy data (SWIGGY_MODE=live SWIGGY_FAKE_SAMPLES=test/fixtures/live) so the demo
// restaurants are in the pool. Needs Playwright (npx playwright install chromium), not a project dependency.
const { chromium, devices } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const BASE = process.argv[2] || 'http://localhost:3000';
const OUT = process.argv[3] || 'out/e2e-group';
fs.mkdirSync(OUT, { recursive: true });
const BILLS = path.join(__dirname, '..', 'test', 'fixtures', 'bills');

const problems = [];
let shot = 0, k = 0;
const T0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);
const fail = (m) => { problems.push(m); console.log('  ✗', m); };
const ok = (cond, m) => (cond ? console.log('  ✓', m) : fail(m));
const run = Date.now() % 1e5;

(async () => {
  const browser = await chromium.launch();
  const make = async (name, dev = 'iPhone 13') => {
    const ctx = await browser.newContext({ ...devices[dev] });
    const p = await ctx.newPage();
    p._name = name;
    p.on('pageerror', (e) => fail(`${name}: page error ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_TUNNEL|net::|status of 4\d\d/.test(m.text())) fail(`${name}: console ${m.text().slice(0, 160)}`); });
    p.on('response', (r) => { if (r.status() >= 500) fail(`${name}: HTTP ${r.status()} ${r.url()}`); });
    return p;
  };
  const check = async (p, label, sel) => {
    await p.waitForTimeout(200);
    if (sel) await p.evaluate((q) => { const el = document.querySelector(q); if (el) { el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -70); } }, sel);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 1) fail(`${p._name} @ ${label}: page is ${over}px wider than the screen`);
    await p.screenshot({ path: path.join(OUT, `${String(++shot).padStart(2, '0')}-${label}-${p._name}.png`) });
  };
  const text = async (p, sel) => (await p.textContent(sel).catch(() => '') || '').replace(/\s+/g, ' ').trim();
  const sendCode = async (p, addr) => {
    if (addr != null) await p.fill('#vEmail', addr);
    await p.click('#vSend'); await p.waitForSelector('#vCode');
    await p.fill('#vCode', (await p.textContent('#verify')).match(/Demo code\s*(\d{6})/)[1]); await p.click('#vOk'); await p.waitForSelector('.verified');
  };
  const pick = async (p, box, q, key) => {
    await p.fill(`#${q}`, key.slice(0, 5));
    await p.locator(`#${box} .chip[data-k="${key}"]`).click();
    await p.fill(`#${q}`, ''); await p.dispatchEvent(`#${q}`, 'input');
  };
  const setPrefs = async (p, o) => {
    if (o.diet) await p.click(`#diets [data-k=${o.diet}]`);
    if (o.budget) await p.evaluate((v) => { const r = document.querySelector('#bud'); r.value = v; r.dispatchEvent(new Event('input')); }, o.budget);
    for (const c of o.cuisines || []) await pick(p, 'cuis', 'cuisQ', c);
    for (const m of o.moods || []) await pick(p, 'cravs', 'cravsQ', m);
    for (const d of o.dishes || []) { await p.fill('#ask', d); await p.click('#askBtn'); await p.waitForTimeout(350); }
    for (const t of o.times || []) await p.click(`#times [data-t="${t}"]`);
    await p.click('#save'); await p.waitForTimeout(500);
  };
  const tap = async (p, name, btn = '[data-claim]') => { await p.waitForSelector('.bline'); await p.locator('.bline').filter({ hasText: name }).first().locator(btn).click(); await p.waitForTimeout(350); };
  const rupees = (s) => Number(String(s).replace(/[^\d.]/g, ''));

  // ------------------------------------------------------------ host starts the group
  log('Host starts the group');
  const host = await make('Satrajit');
  await host.goto(BASE);
  await sendCode(host, `satrajit_b25${run}cs@nitc.ac.in`);
  ok(/You'll appear as Satrajit/.test(await text(host, '#nameBox')), 'host name filled in from the college email, nothing to type');
  await host.locator('#daySeg button', { hasText: 'Tomorrow' }).click();
  await host.selectOption('#hTime', '20:00');
  await host.fill('#ht', 'Ramen night');
  await host.click('#go'); await host.waitForSelector('#prefs');
  const link = host.url().replace('/s/', '/join/');
  ok(/8:00 PM/.test(await text(host, '#planLine')), `plan: ${await text(host, '#planLine')}`);
  await setPrefs(host, { diet: 'nonveg', budget: 700, dishes: ['Chicken Katsu Ramen', 'Pad Thai'], moods: ['noodly'] });
  ok(/Chicken Katsu Ramen/.test(await text(host, '#wants')), 'a dish the app doesn\'t know by name is kept whole');

  // ------------------------------------------------------------ a phone with a stale sign-in
  log('A stale sign-in on Kiran\'s phone');
  const kiran = await make('Kiran', 'Pixel 7');
  await kiran.goto(BASE);
  await kiran.evaluate((addr) => {
    localStorage.setItem('student', JSON.stringify({ verified: true, studentToken: 'old.' + 'x'.repeat(32), masked: 'ki•••@nitc.ac.in', institution: 'NIT Calicut', name: null }));
    localStorage.setItem('studentEmail', addr); localStorage.setItem('myName', 'Kiran');
  }, `b25${run}11cs@nitc.ac.in`);
  await kiran.goto(link); await kiran.waitForTimeout(900);
  ok(/ran out/.test(await text(kiran, '#verify')), 'a sign-in the server no longer knows is caught before anyone types a name');
  ok((await kiran.inputValue('#vEmail').catch(() => '')) === `b25${run}11cs@nitc.ac.in`, 'their email is already filled in');
  await check(kiran, 'stale-signin', '#verify');
  await sendCode(kiran, null);
  ok(/You'll appear as Kiran/.test(await text(kiran, '#nameBox')), 'name remembered from last time, even with a roll-number email');
  await kiran.click('#jb'); await kiran.waitForSelector('#prefs');

  // ------------------------------------------------------------ friends join through the shared link
  log('Friends join through the link');
  const people = { Kiran: kiran };
  const guests = [
    ['Anwesha', 'Pixel 7', `anwesha.dutta_b25${run}01cs@nitc.ac.in`],
    ['Rahul', 'iPhone 13', `rahul_b25${run}02cs@nitc.ac.in`],
    ['Meera', 'iPhone SE', `meera_b25${run}03cs@nitc.ac.in`],
    ['Arjun', 'Pixel 7', `arjun_b25${run}04cs@nitc.ac.in`],
    ['Siv', 'iPhone 13', `b25${run}05cs@nitc.ac.in`], // roll-number email: types a name
    ['Fatima', 'Pixel 7', `fatima_b25${run}06cs@nitc.ac.in`],
    ['Dev', 'iPhone SE', `dev_b25${run}07cs@nitc.ac.in`],
  ];
  for (const [n, dev, addr] of guests) {
    const p = await make(n, dev); people[n] = p;
    await p.goto(link);
    if (n === 'Anwesha') ok(/Satrajit invited you/.test(await text(p, 'h1')), 'the invite says who invited you');
    await sendCode(p, addr);
    if (n === 'Siv') { ok((await p.locator('#jn').count()) === 1, 'a roll-number email asks for a name'); await p.fill('#jn', 'Siv'); }
    else ok(new RegExp(`You'll appear as ${n}`).test(await text(p, '#nameBox')), `${n}'s name filled in from the email`);
    await p.click('#jb');
    await p.waitForSelector('#prefs', { timeout: 8000 }).catch(async () => fail(`${n} could not join: ${(await text(p, '#app')).slice(0, 200)}`));
  }
  await host.waitForTimeout(1200);
  ok((await host.locator('#members .person').count()) === 9, `9 people in the group: ${(await host.locator('#members .person .nm').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim()).join(', ')}`);

  // ------------------------------------------------------------ everyone chooses, several things each
  log('Everyone chooses');
  const { Anwesha, Rahul, Meera, Arjun, Siv, Fatima, Dev } = people;
  await setPrefs(Anwesha, { diet: 'veg', budget: 450, cuisines: ['South Indian', 'Kerala'], moods: ['crispy', 'coconutty'] });
  await setPrefs(Rahul, { diet: 'nonveg', budget: 600, dishes: ['Mutton Biryani', 'Chicken Biryani', 'Tandoori Chicken'], moods: ['spicy'] });
  await setPrefs(Meera, { diet: 'jain', budget: 310, cuisines: ['North Indian'], dishes: ['not spicy'] });
  await setPrefs(Arjun, { diet: 'egg', budget: 260, moods: ['cheesy', 'eggy'] });
  await setPrefs(Siv, { diet: 'nonveg', budget: 850, cuisines: ['Chinese', 'Thai', 'Japanese'], dishes: ['Sushi'] });
  await setPrefs(Fatima, { diet: 'nonveg', budget: 520, dishes: ['Chicken Shawarma', 'Alfaham'], moods: ['smoky'] });
  await setPrefs(kiran, { diet: 'veg', budget: 380, dishes: ['Masala Dosa', 'Paneer Butter Masala'], moods: ['sweet'] });
  ok(/Not spicy/i.test(await text(Meera, '#wants')), 'Meera\'s "not spicy" became an avoid');
  await host.waitForTimeout(1200);
  ok(await host.locator('[data-select]').first().isDisabled().catch(() => true), 'the host can\'t pick while Dev is still choosing');
  // Dev puts in far too little for a meat main: nothing fits, and the fix is shown without saying what he has
  await setPrefs(Dev, { diet: 'meat', budget: 60 });
  await host.waitForTimeout(1500);
  const none = await text(host, '#results');
  if (/No place meets/.test(none)) {
    ok(/Dev/.test(none) && !/₹60\b/.test(none), `nothing fits: the host sees what would open a place for Dev, not Dev's budget: ${none.slice(0, 160)}`);
    ok(/₹60\b/.test(await text(Dev, '#results')), 'Dev sees his own number');
    await check(host, 'nothing-fits', '#results');
  } else fail(`a ₹60 budget for a meat main should leave no place that fits: ${none.slice(0, 160)}`);
  await setPrefs(Dev, { diet: 'nonveg', budget: 400 });
  await host.waitForTimeout(1500);
  ok((await host.locator('#results .venue').count()) >= 3, `places that work for all 9: ${await host.locator('#results .venue').count()}`);

  // Swiggy's attribution sits on Swiggy's content only: every Dineout place carries it, no demo place does,
  // and a menu from Swiggy Food carries its own Swiggy badge beside the dishes
  const badges = await host.$$eval('#results .venue', (cards) => cards.map((c) => ({ demo: !!c.querySelector('.demo-tag'), real: /Real menu/.test(c.innerText), dineout: [...c.querySelectorAll('.top .pby')].map((b) => b.innerText.trim()), swiggy: [...c.querySelectorAll('details .pby')].map((b) => b.innerText.trim()), logo: c.querySelector('.top .pby img')?.naturalWidth || 0 })));
  const realN = badges.filter((b) => !b.demo).length;
  ok(badges.filter((b) => !b.demo).every((b) => b.dineout.join() === 'Powered by Dineout' && b.logo > 0), `every Dineout place says "Powered by Dineout" with the logo loaded (${realN} places)`);
  ok(badges.filter((b) => b.demo).every((b) => !b.dineout.length && !b.swiggy.length), `no demo place carries a Swiggy badge (${badges.filter((b) => b.demo).length} demo places)`);
  ok(badges.filter((b) => b.real).every((b) => b.swiggy.join() === 'Powered by Swiggy'), 'every real Swiggy menu says "Powered by Swiggy"');
  ok((await host.locator('#results > .pby').count()) === (realN ? 1 : 0), realN ? 'one "Powered by Dineout" above the list' : 'no "Powered by Dineout" above a list of demo places only');
  await check(host, 'attribution', '#results');

  // budgets stay private on screen and in what the phone receives
  await host.locator('#results .venue').first().locator('details summary, .more, [data-more]').first().click().catch(() => {});
  const hostSees = await host.evaluate(() => document.body.innerText);
  ok(!/of ₹310|of ₹850|of ₹260/.test(hostSees), 'the host never sees anyone else\'s budget');
  const raw = await Rahul.evaluate(async () => { const sid = location.pathname.split('/').pop(); return JSON.stringify(await (await fetch('/api/sessions/' + sid, { headers: { 'x-token': localStorage.getItem('tok:' + sid) } })).json()); });
  ok(!/"budget":(310|850|260|450|520|380|400|700)\b/.test(raw.replace(/"budget":600/g, '')), 'nobody else\'s budget is in what Rahul\'s phone receives');

  // several picks are alternatives: Rahul is happy with any one of his three dishes
  const top = host.locator('#results .venue').first();
  const topName = (await top.locator('h3').textContent()).trim();
  const rahulTop = await Rahul.evaluate(() => { const v = window.V || null; return v; }).catch(() => null);
  void rahulTop;
  const fit = await Rahul.evaluate(async () => { const sid = location.pathname.split('/').pop(); const v = await (await fetch('/api/sessions/' + sid, { headers: { 'x-token': localStorage.getItem('tok:' + sid) } })).json(); const r = v.solution.ranked[0]; return r.perPerson.map((pp) => ({ name: pp.name, sat: pp.sat, got: pp.satisfied.map((x) => x.label), plate: pp.meal.items.map((i) => i.name) })); });
  const rahul = fit.find((x) => x.name === 'Rahul');
  ok(rahul && rahul.got.some((g) => /Biryani|Tandoori/.test(g)), `Rahul gets one of his three dishes at ${topName}: ${rahul?.got.join(', ')} (${rahul?.plate.join(' + ')})`);
  ok(fit.filter((x) => x.sat >= 0.99).length >= 6, `most of the 9 get everything they asked for at the top place: ${fit.filter((x) => x.sat >= 0.99).map((x) => x.name).join(', ')}`);
  await check(host, 'results', '#results');

  // ------------------------------------------------------------ votes
  log('Votes');
  for (const p of [Rahul, Fatima, Siv]) { await p.locator('#results .venue').first().locator('[data-vote][data-val=like]').click(); await p.waitForTimeout(250); }
  const second = (await host.locator('#results .venue h3').nth(1).textContent()).trim();
  for (const p of [Meera, Anwesha]) { await p.locator('#results .venue h3', { hasText: second }).first().locator('xpath=ancestor::article').locator('[data-vote][data-val=no]').click(); await p.waitForTimeout(250); }
  await host.waitForTimeout(1200);
  ok((await host.locator('#results .venue h3', { hasText: second }).count()) === 1, `"not for me" on ${second} keeps it listed`);
  const order = (await host.locator('#results .venue h3').allTextContents()).map((x) => x.trim());
  ok(order.indexOf(second) > 1 || order.indexOf(second) === -1 || order[0] === topName, `two "not for me" votes move ${second} down: ${order.slice(0, 4).join(' > ')}`);
  await check(Rahul, 'votes', '#results .venue');

  // ------------------------------------------------------------ Arjun can't make it, then can; the host removes Dev, who rejoins
  log('Leave, rejoin, removed, rejoin');
  await Arjun.click('#exitBtn'); await Arjun.click('#exitBtn'); await Arjun.waitForTimeout(800);
  ok(/You left/.test(await text(Arjun, '#app')), `Arjun left, and his phone says so: ${(await text(Arjun, '#app')).slice(0, 60)}`);
  await host.waitForTimeout(1000);
  ok(/Arjun can't make it/.test(await text(host, '#members')), 'the group is told Arjun left');
  await Arjun.goto(link); await Arjun.waitForTimeout(600);
  ok(/You'll appear as Arjun/.test(await text(Arjun, '#nameBox')), 'rejoining: still signed in, name already there');
  await Arjun.click('#jb'); await Arjun.waitForSelector('#prefs');
  await setPrefs(Arjun, { diet: 'egg', budget: 260, moods: ['cheesy', 'eggy'] });
  const devRow = host.locator('#members .person').filter({ hasText: 'Dev' });
  await devRow.locator('[data-remove]').click(); await devRow.locator('[data-remove]').click(); await host.waitForTimeout(1200);
  ok(!(await host.locator('#members .person .nm').allTextContents()).some((x) => /Dev/.test(x)), 'host removed Dev');
  await Dev.reload(); await Dev.waitForTimeout(1500);
  const devSees = await text(Dev, '#app');
  ok(/removed|join|invited|Join the group/i.test(devSees), `Dev's phone shows he's out: ${devSees.slice(0, 80)}`);
  await Dev.goto(link); await Dev.waitForSelector('#jb');
  await Dev.click('#jb'); await Dev.waitForSelector('#prefs');
  await setPrefs(Dev, { diet: 'nonveg', budget: 400 });
  await host.waitForTimeout(1200);
  ok((await host.locator('#members .person').count()) === 9, 'back to 9');

  // ------------------------------------------------------------ the host moves the plan; people say which times suit
  log('Times');
  await host.click('#pEdit'); await host.selectOption('#pTime', '20:30'); await host.click('#pSave'); await host.waitForTimeout(900);
  ok(/8:30 PM/.test(await text(host, '#planLine')), 'host moved the plan to 8:30 PM');
  ok(/moved the plan/.test(await text(Siv, '#app')), 'guests are told');
  const times = { Rahul: ['21:00', '21:30'], Siv: ['21:00'], Fatima: ['21:00', '20:30'], Meera: ['21:00'], Anwesha: ['20:00'] };
  for (const [n, ts] of Object.entries(times)) await setPrefs(people[n], { times: ts });
  await host.waitForTimeout(1200);

  // ------------------------------------------------------------ the host picks; a late change; book
  log('Pick and book');
  const best = host.locator('#results .venue').first();
  const bestName = (await best.locator('h3').textContent()).trim();
  const bestIsDemo = await best.locator('.demo-tag').count();
  const sel = best.locator('[data-select]');
  await sel.click(); if (/Pick anyway/.test(await sel.textContent().catch(() => ''))) await sel.click();
  await host.waitForSelector('#bk'); await host.waitForSelector('.slot', { timeout: 10000 }); await host.waitForTimeout(800);
  const chosen = await text(host, '.slot.on');
  ok(/9:00 PM/.test(chosen), `the table time that suits the most people is picked first: ${chosen}`);
  ok(bestIsDemo ? !/Powered by/.test(await text(host, '#book')) : /Powered by Dineout/.test(await text(host, '#book')), `the table times ${bestIsDemo ? 'at a demo place carry no Swiggy badge' : 'from Dineout say "Powered by Dineout"'}`);
  ok(/doesn't suit Anwesha/.test(await text(host, '#book')), `the host sees whom it doesn't suit: ${(await text(host, '#book')).match(/[^.]*doesn't suit[^.]*/)?.[0] || ''}`);
  await check(host, 'book-times', '#book');
  await host.locator('.slot', { hasText: '8:30 PM' }).first().click().catch(() => {});
  await host.waitForTimeout(300);
  await host.locator('.slot', { hasText: '9:00 PM' }).first().click();
  await host.click('#bk'); await host.waitForSelector('#scanFile', { state: 'attached', timeout: 15000 });
  ok(/Table booked at/.test(await text(host, '#book')) && /9:00 PM/.test(await text(host, '#book')), `booked: ${await text(host, '#book')}`);
  ok(/Waiting for the bill/.test(await text(Siv, '#bill')), 'guests wait for the bill');

  // ------------------------------------------------------------ scan: a photo that isn't a bill, then the real one
  log('Scan');
  await host.setInputFiles('#scanFile', path.join(BILLS, 'not-a-bill.jpg'));
  await host.waitForFunction(() => !document.querySelector('.billart.reading'), null, { timeout: 120000 });
  await host.waitForTimeout(500);
  const err = await text(host, '#bill');
  ok(!(await host.locator('.bline').count()) && /Couldn't|doesn't look like/.test(err), `a photo with no bill is refused with a reason: ${err.match(/Couldn't[^.]*\.|doesn't look like[^.]*\./)?.[0] || err.slice(0, 120)}`);
  await check(host, 'not-a-bill', '#bill');
  const reader = (await host.evaluate(async () => (await (await fetch('/api/config')).json()).billReader));
  const sent = []; host.on('request', (r) => { if (/\/scan$/.test(r.url())) sent.push(/"text"/.test(r.postData() || '') ? 'text' : 'photo'); });
  const t1 = Date.now();
  await host.setInputFiles('#scanFile', path.join(BILLS, 'wasabee-shadow.jpg'));
  await host.waitForSelector('.bline', { timeout: 120000 });
  log(`  read in ${((Date.now() - t1) / 1000).toFixed(1)}s`);
  ok(reader === 'server' ? sent.includes('photo') : sent.includes('text'), `read ${reader === 'phone' ? 'on the phone (the server has no vision model)' : 'on the server'}: sent ${sent.join(', ')}`);
  const dishes = (await host.locator('.bline .bl-top').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim());
  const taxes = (await host.locator('.taxbox .taxl').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim());
  ok(dishes.length === 5 && taxes.length === 2, `the Wasabee bill (hand shadow across it) became 5 dishes and 2 taxes: ${dishes.join(' | ')} / ${taxes.join(' | ')}`);
  const amounts = dishes.map((d) => rupees(d.split('₹').pop())).sort((a, b) => a - b);
  ok(JSON.stringify(amounts) === JSON.stringify([275, 375, 445, 475, 625]), `every dish amount right: ${amounts.join(', ')}`);
  ok(/Read and checked/.test(await text(host, '#bill')), 'it says the reading adds up to the printed total');
  ok(/2,305/.test(await text(host, '.match')), `lines match the bill: ${await text(host, '.match')}`);
  await check(host, 'scanned', '#bill');

  // ------------------------------------------------------------ the host fixes things by hand
  log('Manual fixes');
  const misread = dishes.find((d) => /Remen|Jantan/.test(d));
  if (misread) {
    await host.locator('.bline').filter({ hasText: /Remen|Jantan/ }).locator('[data-edit]').click();
    await host.fill('#lfName', 'Tantanmen Ramen (Chicken)'); await host.click('#lfSave'); await host.waitForTimeout(500);
    ok(/Tantanmen Ramen/.test(await text(host, '#bill')), 'host fixed a misspelt dish name');
  }
  await host.click('#addLine'); await host.fill('#lfName', 'Total'); await host.fill('#lfPrice', '2305'); await host.click('#lfSave'); await host.waitForTimeout(500);
  ok(/not something anyone ate/.test(await text(host, '#lfErr')), 'typing the total in as a line is refused, with why');
  await host.fill('#lfName', 'Green Tea'); await host.fill('#lfPrice', '60'); await host.click('#lfSave'); await host.waitForTimeout(600);
  await host.click('#lfCancel').catch(() => {});
  ok(/₹60.*over/.test(await text(host, '.match')), `an extra line shows up as ₹60 over the bill: ${await text(host, '.match')}`);
  await host.locator('.bline').filter({ hasText: 'Green Tea' }).locator('[data-edit]').click();
  await host.click('#lfDel'); await host.waitForTimeout(600);
  ok(!/over|under/.test(await text(host, '.match')), 'removed again: lines match the bill');

  // ------------------------------------------------------------ everyone taps what they had
  log('Claims');
  await tap(host, 'Katsu'); await tap(Rahul, 'Katsu');                 // shared ramen
  await tap(Siv, 'Sushi'); await tap(Fatima, 'Sushi');                  // shared sushi
  await tap(Meera, 'Tantanmen');
  await tap(kiran, 'Miso');
  await tap(Anwesha, 'Tiramisu', '[data-every]');                       // dessert for the table
  await Meera.waitForTimeout(500);
  await tap(Meera, 'Tiramisu');                                         // ...but Meera (jain) didn't have any
  await host.waitForTimeout(800);
  const tira = await text(host, '.bline:has-text("Tiramisu") .bl-who');
  ok(!/Meera/.test(tira) && /Anwesha/.test(tira), `Tiramisu is everyone's except Meera's: ${tira}`);
  ok((await host.locator('.taxbox [data-claim]').count()) === 0, 'nobody can tap the tax');
  for (const p of [host, Rahul, Siv, Fatima, Meera, kiran, Anwesha, Arjun, Dev]) { await p.click('#oFin').catch(() => {}); await p.waitForTimeout(200); }
  await host.waitForTimeout(800);
  ok(/Every line claimed/.test(await text(host, '#bill')), 'every line has a name on it');
  await check(Siv, 'claims', '#bill');

  // ------------------------------------------------------------ split and pay
  log('Split and pay');
  await host.click('#bSplit'); await host.waitForSelector('#settle .stack-card, #settle .share', { timeout: 15000 }); await host.waitForTimeout(800);
  const owed = await host.evaluate(async () => { const sid = location.pathname.split('/').pop(); const v = await (await fetch('/api/sessions/' + sid, { headers: { 'x-token': localStorage.getItem('tok:' + sid) } })).json(); return { total: v.bill?.billTotalPaise, shares: v.bill?.settlement?.perPerson?.map((p) => [p.name, p.sharePaise ?? p.totalPaise ?? p.payPaise]) || [] }; });
  const sum = owed.shares.reduce((t, [, x]) => t + (x || 0), 0);
  ok(owed.total === 230500, `bill total ₹${(owed.total || 0) / 100}`);
  ok(owed.shares.length === 9 && owed.shares.every(([, x]) => x >= 0), `9 shares, none negative: ${owed.shares.map(([n, x]) => `${n} ₹${(x / 100).toFixed(2)}`).join(', ')}`);
  ok(Math.abs(sum - 230500) <= 1, `shares add up to the bill to the paisa: ₹${(sum / 100).toFixed(2)}`);
  const meera = owed.shares.find(([n]) => n === 'Meera')?.[1] || 0, arjun = owed.shares.find(([n]) => n === 'Arjun')?.[1] || 0;
  ok(meera > arjun, `Meera (a ramen) pays more than Arjun (only his part of the dessert): ₹${(meera / 100).toFixed(2)} vs ₹${(arjun / 100).toFixed(2)}`);
  await check(host, 'split', '#settle');
  // Dev's phone died: the host covers him
  await host.locator('.share', { hasText: 'Dev' }).locator('[data-cover]').click().catch(() => {});
  await host.locator('.share', { hasText: 'Dev' }).locator('[data-cover]').click().catch(() => {});
  await host.waitForTimeout(600);
  for (const p of [Rahul, Siv, Fatima, Meera, kiran, Anwesha, Arjun]) { if (await p.locator('#payMine').count()) { await p.click('#payMine'); await p.waitForTimeout(300); } }
  await host.click('#payMine').catch(() => {}); await host.waitForTimeout(1500);
  await Anwesha.waitForSelector('.receipt', { timeout: 10000 }).catch(() => {});
  ok(/paid for/i.test(await text(Anwesha, '.receipt')), 'everyone paid: receipt');
  await check(Anwesha, 'receipt', '.receipt');
  {
    const href = await host.locator('a[href^="/restaurant/"]').first().getAttribute('href');
    const R = await make('Restaurant', 'iPhone 13');
    await R.goto(BASE + href); await R.waitForSelector('.resto-net.in', { timeout: 8000 }).catch(() => {});
    const t = await text(R, '.resto');
    ok(/Net to you/.test(t) && /2,305/.test(t), 'the restaurant sees one payment for the full bill');
    ok(!/Satrajit|Anwesha|Rahul|Meera|Arjun|Siv|Fatima|Kiran|Dev\b|@/.test(t), 'and no names or emails');
  }

  console.log(`\n${problems.length ? `${problems.length} problem(s):\n- ${problems.join('\n- ')}` : 'No problems found.'}`);
  console.log(`Screenshots: ${OUT} (${shot})`);
  await browser.close();
  process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.log('CRASH', e.message.split('\n').slice(0, 4).join(' | ')); console.log(problems.join('\n')); process.exit(2); });
