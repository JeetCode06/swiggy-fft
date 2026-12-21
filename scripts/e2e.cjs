// Full end-to-end journey in real browsers (Playwright): host + 4 guests on phones, every stage,
// screenshots of each screen, console errors and sideways-overflow checks.
//   node scripts/e2e.cjs http://localhost:3000 out/e2e
// Needs Playwright (npx playwright install chromium) — not a project dependency.
const { chromium, devices } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const BASE = process.argv[2] || 'http://localhost:3000';
const OUT = process.argv[3] || 'out/e2e';
const DARK = process.env.DARK === '1';
fs.mkdirSync(OUT, { recursive: true });
const BILL = path.join(__dirname, '..', 'test', 'fixtures', 'bill.png');

const problems = [];
let shot = 0, k = 0;
const T0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);
const fail = (m) => { problems.push(m); console.log('  ✗', m); };
const ok = (cond, m) => (cond ? console.log('  ✓', m) : fail(m));

(async () => {
  const browser = await chromium.launch();
  const make = async (name, dev = 'iPhone 13') => {
    const ctx = await browser.newContext({ ...(dev === 'desktop' ? { viewport: { width: 1280, height: 860 } } : devices[dev]), colorScheme: DARK ? 'dark' : 'light' });
    const p = await ctx.newPage();
    p._name = name;
    p.on('pageerror', (e) => fail(`${name}: page error ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_TUNNEL|net::/.test(m.text())) fail(`${name}: console ${m.text().slice(0, 160)}`); });
    p.on('response', (r) => { if (r.status() >= 500) fail(`${name}: HTTP ${r.status()} ${r.url()}`); });
    return p;
  };
  const check = async (p, label, sel) => {
    await p.waitForTimeout(250);
    if (sel) await p.evaluate((q) => { const el = document.querySelector(q); if (el) { el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -70); } }, sel);
    else await p.evaluate(() => window.scrollTo(0, 0));
    const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 1) fail(`${p._name} @ ${label}: page is ${over}px wider than the screen`);
    // anything sticking out of its panel
    const clipped = await p.evaluate(() => [...document.querySelectorAll('.panel, .receipt, .venue')].flatMap((panel) => {
      const r = panel.getBoundingClientRect();
      return [...panel.querySelectorAll('*')].filter((el) => { const b = el.getBoundingClientRect(); if (!b.width || b.right <= r.right + 2 || getComputedStyle(el).position === 'fixed') return false; for (let a = el.parentElement; a && a !== panel; a = a.parentElement) if (/(auto|scroll|hidden)/.test(getComputedStyle(a).overflowX)) return false; return true; }).slice(0, 1).map((el) => `${el.tagName}.${el.className} "${(el.textContent || '').trim().slice(0, 30)}" by ${Math.round(el.getBoundingClientRect().right - r.right)}px in "${(panel.querySelector('h2,h3')?.textContent || '').trim().slice(0, 30)}"`);
    }).slice(0, 3));
    if (clipped.length) fail(`${p._name} @ ${label}: content sticks out of its card: ${clipped.join(', ')}`);
    await p.waitForTimeout(150);
    await p.screenshot({ path: path.join(OUT, `${String(++shot).padStart(2, '0')}-${label}-${p._name}.png`), fullPage: !!process.env.FULL });
  };
  const email = (first) => `${first ? first.toLowerCase() + '_' : 'b25'}${Date.now() % 1e5}${++k}cs@nitc.ac.in`;
  const verify = async (p, addr) => {
    await p.fill('#vEmail', addr); await p.click('#vSend'); await p.waitForSelector('#vCode');
    await p.fill('#vCode', (await p.textContent('#verify')).match(/Demo code\s*(\d{6})/)[1]); await p.click('#vOk'); await p.waitForSelector('.verified');
  };
  const prefs = async (p, diet, bud) => {
    await p.click(`#diets [data-k=${diet}]`);
    await p.evaluate((v) => { const r = document.querySelector('#bud'); r.value = v; r.dispatchEvent(new Event('input')); }, bud);
    await p.click('#save'); await p.waitForTimeout(350);
  };
  const text = async (p, sel) => (await p.textContent(sel).catch(() => '') || '').replace(/\s+/g, ' ').trim();

  // ---------------------------------------------------------------- start screen
  log('Start screen');
  const desk = await make('desktop', 'desktop');
  await desk.goto(BASE); await check(desk, 'start');
  const host = await make('host');
  await host.goto(BASE); await check(host, 'start');
  ok(/One link\. Nobody fronts the bill\./.test(await text(host, 'h1')), 'headline matches the deck');
  await host.fill('#vEmail', 'someone@gmail.com'); await host.click('#vSend'); await host.waitForTimeout(400);
  ok(/college/i.test(await text(host, '#verify')), 'a Gmail address is refused');
  await host.fill('#vEmail', '');
  await verify(host, email('Satrajit'));
  ok(/You'll appear as Satrajit/.test(await text(host, '#nameBox')), 'host name comes from the email');
  const days = await host.locator('#daySeg button').allTextContents();
  ok(days.length >= 6, `day choices: ${days.join(', ')}`);
  await host.locator('#daySeg button', { hasText: 'Tomorrow' }).click();
  await host.selectOption('#hTime', '20:00');
  await host.fill('#ht', 'Friday dinner');
  await check(host, 'start-filled');
  await host.click('#go'); await host.waitForSelector('#prefs');
  const url = host.url(), join = url.replace('/s/', '/join/');
  ok(/8:00 PM/.test(await text(host, '#planLine')), `plan line: ${await text(host, '#planLine')}`);
  await check(host, 'group-new', '#prefs');

  // ---------------------------------------------------------------- guests join
  log('Guests join');
  const g = {};
  for (const [n, dev, addr] of [['Anwesha', 'Pixel 7', `anwesha.dutta.x${k++}@nitc.ac.in`], ['Anwesha2', 'iPhone SE', `anwesha.bose.x${k++}@nitc.ac.in`], ['Rahul', 'iPhone 13', email('Rahul')], ['Siv', 'Pixel 7', email(null)]]) {
    const p = await make(n, dev); g[n] = p;
    await p.goto(join);
    if (n === 'Anwesha') { ok(/Satrajit invited you/.test(await text(p, 'h1')), 'invite says who invited you'); await check(p, 'invite'); }
    await verify(p, addr);
    if (n === 'Siv') { ok(await p.locator('#jn').count() === 1, 'a roll-number email asks for a name'); await p.fill('#jn', 'Siv'); }
    await p.click('#jb');
    try { await p.waitForSelector('#prefs', { timeout: 8000 }); } catch { fail(`${n} could not join: ${await text(p, '#app')}`.slice(0, 300)); await check(p, 'join-failed'); throw new Error('join failed'); }
  }
  await host.waitForTimeout(1500);
  const names = await host.locator('#members .person .nm').allTextContents();
  ok(names.some((x) => /Anwesha B/.test(x)), `second Anwesha got her initial: ${names.map((x) => x.trim()).join(' | ')}`);

  // ---------------------------------------------------------------- preferences
  log('Preferences');
  await host.fill('#ask', 'non veg, under 600, spicy, biryani'); await host.click('#askBtn'); await host.waitForTimeout(500);
  ok(/600/.test(await text(host, '#budv')), `free text set the budget: ${await text(host, '#budv')}`);
  await host.click('#save'); await host.waitForTimeout(400);
  const A = g.Anwesha;
  await A.fill('#cuisQ', 'south'); await A.waitForTimeout(150);
  const hits = await A.locator('#cuis .chip').allTextContents();
  ok(hits.includes('South Indian'), `cuisine search finds South Indian (${hits.length} shown)`);
  await A.locator('#cuis .chip', { hasText: 'South Indian' }).click();
  await A.fill('#cuisQ', '');
  await A.locator('#cravs [data-more]').click();
  ok((await A.locator('#cravs .chip').count()) >= 25, `all moods listed: ${await A.locator('#cravs .chip').count()}`);
  await check(A, 'prefs', '#prefs');
  await prefs(A, 'veg', 450);
  await prefs(g.Anwesha2, 'egg', 500);
  await prefs(g.Rahul, 'nonveg', 550);
  await host.waitForTimeout(1200);
  ok(await host.locator('[data-select]').first().isDisabled(), 'host cannot pick while Siv is still choosing');
  ok((await host.locator('#members a', { hasText: 'Nudge' }).count()) >= 1, 'host can nudge Siv');
  await prefs(g.Siv, 'nonveg', 120); // too low on purpose
  await host.waitForTimeout(1500);
  const res = await text(host, '#results');
  if (/No place meets/.test(res)) { ok((await host.locator('#results .fix').count()) >= 1, 'nothing fits, and it shows what would open a place'); await check(host, 'nothing-fits', '#results'); }
  await prefs(g.Siv, 'nonveg', 500);
  await host.waitForTimeout(1500);
  await check(host, 'results', '#results'); await desk.goto(join); await check(desk, 'invite-desktop');
  { const first = await host.locator('#results .venue .stack-offers > :first-child').first().getAttribute('class').catch(() => ''); ok(/reward-pill/.test(first || ''), 'the student reward is the first offer on a card, stacked on Dineout\'s'); }
  { // Swiggy's attribution: on Dineout places (and Swiggy Food menus) only, never on a demo place
    const cards = await host.$$eval('#results .venue', (cs) => cs.map((c) => ({ demo: !!c.querySelector('.demo-tag'), badge: c.querySelector('.top .pby')?.innerText.trim() || '', logo: c.querySelector('.top .pby img')?.naturalWidth || 0 })));
    const real = cards.filter((c) => !c.demo);
    if (real.length) ok(real.every((c) => c.badge === 'Powered by Dineout' && c.logo > 0) && (await host.locator('#results > .pby').count()) === 1, `${real.length} Dineout places say "Powered by Dineout", with one above the list`);
    ok(cards.filter((c) => c.demo).every((c) => !c.badge), 'no demo place says "Powered by"');
  }

  // ---------------------------------------------------------------- votes and the host's pick
  log('Votes and pick');
  await g.Siv.locator('[data-vote][data-val=no]').first().click(); await g.Siv.waitForTimeout(300);
  await g.Rahul.locator('[data-vote][data-val=like]').first().click(); await g.Rahul.waitForTimeout(300);
  await A.locator('[data-vote][data-val=like]').first().click(); await A.waitForTimeout(300);
  await host.waitForTimeout(1500);
  const noName = await g.Siv.locator('#results .venue').filter({ has: g.Siv.locator('.btn.on-no') }).locator('h3').first().textContent();
  ok((await host.locator('#results .venue h3', { hasText: noName }).count()) === 1, `"not for me" keeps ${noName} on the list`);
  await check(g.Rahul, 'votes', '#results .venue');
  // host moves the plan, then picks
  await host.click('#pEdit'); await host.selectOption('#pTime', '19:30'); await host.click('#pSave'); await host.waitForTimeout(800);
  ok(/7:30 PM/.test(await text(host, '#planLine')), 'host moved the plan to 7:30 PM');
  ok(/moved the plan/.test(await text(g.Rahul, '#app')), 'guests are told the plan moved');
  const top = host.locator('#results .venue').first();
  const topName = (await top.locator('h3').textContent()).trim();
  const pick = top.locator('[data-select]');
  await pick.click(); if (/Pick anyway/.test(await pick.textContent().catch(() => ''))) await pick.click();
  await host.waitForSelector('#bk'); await host.waitForTimeout(1500);
  ok(/7:30 PM|7:00 PM|8:00 PM/.test(await text(host, '#bk')), `booking starts on the planned time: ${await text(host, '#bk')}`);
  await check(host, 'book', '#book');

  // ---------------------------------------------------------------- someone drops out, then book
  log('Drop out, remove, book');
  await g.Anwesha2.click('#exitBtn'); await g.Anwesha2.click('#exitBtn'); await g.Anwesha2.waitForTimeout(800);
  ok(/left|no longer/i.test(await text(g.Anwesha2, '#app')), 'Anwesha B left the plan');
  await host.waitForTimeout(1200);
  await host.click('#bk'); await host.waitForSelector('#scanFile', { state: 'attached', timeout: 10000 });
  ok(/Table booked/.test(await text(host, '#book')), `table booked at ${topName}`);
  ok(/Waiting for the bill/.test(await text(g.Rahul, '#bill')), 'guests wait for the host to scan');
  await check(g.Rahul, 'waiting-bill', '#bill');

  // ---------------------------------------------------------------- scan the bill and claim lines
  log('Scan and claim');
  ok((await host.locator('#scanCam').count()) === 1 && (await host.locator('#scanFile:not([capture])').count()) === 1, 'host can take a photo or pick one from the gallery');
  await check(host, 'scan', '#bill');
  await host.setInputFiles('#scanFile', BILL);
  await host.waitForSelector('.bline', { timeout: 30000 });
  const lines = await host.locator('.bline').count(), taxes = await host.locator('.taxbox .taxl').count();
  ok(lines === 6 && taxes === 3, `bill photo became ${lines} dishes and ${taxes} tax lines`);
  const tap = async (p, name) => { await p.waitForSelector('.bline'); await p.locator('.bline').filter({ hasText: name }).first().locator('[data-claim]').click(); await p.waitForTimeout(300); };
  await tap(host, 'Chicken Biryani'); await tap(g.Rahul, 'Chicken Biryani');
  await tap(A, 'Paneer'); await tap(A, 'Fresh Lime'); await tap(host, 'Butter Naan');
  await host.waitForTimeout(800);
  { const w = await text(host, '.bline:has-text("Chicken Biryani") .bl-who'); ok(/Satrajit/.test(w) && /Rahul/.test(w), `shared biryani shows both names: ${w}`); }
  ok(/CGST/.test(await text(host, '.taxbox')) && (await host.locator('.taxbox [data-claim]').count()) === 0, 'tax sits apart and nobody taps it');
  ok(/Everyone/.test(await text(host, '.bline:has-text("Mineral") .bl-who')), 'water is split between everyone');
  // host fixes a line and adds one the scan missed
  await host.locator('.bline').filter({ hasText: 'Gulab' }).locator('[data-edit]').click();
  await host.fill('#lfPrice', '150'); await host.click('#lfSave'); await host.waitForTimeout(500);
  ok(/₹150/.test(await text(host, '.bline:has-text("Gulab")')), 'host corrected a misread price');
  await host.click('#addLine'); await host.fill('#lfName', 'Masala Chai'); await host.fill('#lfPrice', '40'); await host.click('#lfSave'); await host.waitForTimeout(500);
  await host.click('#lfCancel').catch(() => {});
  await host.locator('.bline').filter({ hasText: 'Masala Chai' }).locator('[data-assign]').click();
  await host.locator('.bline').filter({ hasText: 'Masala Chai' }).locator('[data-for]', { hasText: 'Siv' }).click(); await host.waitForTimeout(500);
  ok(/Siv/.test(await text(host, '.bline:has-text("Masala Chai") .bl-who')), 'host put Siv on the chai');
  await check(A, 'claim', '#bill');
  await check(host, 'claim-host', '#bill .panel:nth-child(2)');
  for (const p of [A, g.Rahul, g.Siv]) { await p.click('#oFin').catch(() => {}); await p.waitForTimeout(250); }
  // Gulab Jamun is unclaimed: the host is warned, then splits anyway
  await host.waitForTimeout(800);
  await host.click('#bSplit'); await host.waitForTimeout(300);
  ok(/Split anyway/.test(await text(host, '#bSplit')), `unclaimed line warning: ${await text(host, '#bErr')}`);
  await host.click('#bSplit'); await host.waitForSelector('#settle .stack-card', { timeout: 10000 });
  await host.waitForTimeout(800);
  // reopen and claim properly
  await host.click('#reopen'); await host.waitForSelector('.bline'); await host.waitForTimeout(500);
  await tap(g.Rahul, 'Gulab');
  await host.click('#bSplit'); await host.waitForSelector('#settle .stack-card', { timeout: 10000 }); await host.waitForTimeout(800);
  await check(host, 'settle-host', '#settle');

  // ---------------------------------------------------------------- pay
  log('Pay');
  const shares = await host.locator('.share .amt b').allTextContents();
  ok(shares.every((s) => !/-/.test(s)), `no negative shares: ${shares.join(', ')}`);
  await host.locator('[data-cover]').first().click(); await host.locator('[data-cover]').first().click(); await host.waitForTimeout(600);
  ok((await host.locator('.pill', { hasText: 'Covered by host' }).count()) === 1, 'host covered one share');
  for (const p of [A, g.Rahul, g.Siv]) { if (await p.locator('#payMine').count()) { await p.click('#payMine'); await p.waitForTimeout(400); } }
  await check(g.Rahul, 'paid-waiting', '.mypay');
  await host.click('#payMine'); await host.waitForTimeout(1200);
  await A.waitForSelector('.receipt', { timeout: 8000 });
  ok(/Dinner's paid for/.test(await text(A, '.receipt')), 'receipt after everyone paid');
  await check(A, 'receipt', '.receipt'); await check(host, 'receipt-host', '#settle');
  ok(/What this table brought Swiggy/.test(await text(A, '.receipt')), 'everyone sees what the table brought Swiggy');
  {
    const href = await host.locator('a[href^="/restaurant/"]').first().getAttribute('href');
    const R = await make('Restaurant');
    await R.goto(BASE + href); await R.waitForSelector('.resto-net.in', { timeout: 8000 });
    const t = await text(R, '.resto');
    ok(/Net to you/.test(t) && /One payment through Swiggy/.test(t) && /funded by you/.test(t), 'the restaurant sees one payment, the reward it funds and its net payout');
    ok(!/Satrajit|Anwesha|Rahul|Siv|@/.test(t), 'the restaurant sees no names or emails');
    await check(R, 'restaurant', '.resto');
  }

  // ---------------------------------------------------------------- history, plan again, past dinner on a new phone
  log('History');
  await A.click('.rc-actions a[href="/history"]'); await A.waitForSelector('.hcard');
  ok((await A.locator('.hcard').count()) >= 1, 'dinner is in Your dinners');
  await check(A, 'history');
  await A.click('[data-again]'); await A.waitForSelector('#go'); await A.waitForTimeout(900);
  ok(/Going again with/.test(await text(A, '#againNote')), 'plan again remembers who came');
  const fresh = await make('newphone');
  await fresh.goto(join); await fresh.waitForTimeout(500);
  ok(/has finished/.test(await text(fresh, 'h2')), 'a finished group says so to strangers');
  await check(fresh, 'finished-link');

  // ---------------------------------------------------------------- a cancelled plan
  log('Cancel');
  const h2 = await make('host2');
  await h2.goto(BASE); await verify(h2, email('Meera')); await h2.click('#go'); await h2.waitForSelector('#prefs');
  await h2.click('#exitBtn'); await h2.click('#exitBtn'); await h2.waitForTimeout(800);
  ok(/cancelled/i.test(await text(h2, '#app')), 'host cancelled the plan');
  await check(h2, 'cancelled', '#ended');

  console.log(`\n${problems.length ? `${problems.length} problem(s):\n- ${problems.join('\n- ')}` : 'No problems found.'}`);
  console.log(`Screenshots: ${OUT} (${shot})`);
  await browser.close();
  process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.log('CRASH', e.message.split('\n').slice(0, 3).join(' | ')); console.log(problems.join('\n')); process.exit(2); });
