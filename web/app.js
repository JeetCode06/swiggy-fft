// Group Dine UI (no framework). All user-supplied text goes through esc().
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = (n) => '₹' + Math.round(Number(n)).toLocaleString('en-IN');
const rs2 = (p) => '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 });
const app = $('#app');
const PALETTE = ['#FF5200', '#2F6FED', '#1E8E3E', '#C2255C', '#7048E8', '#0B7285', '#D9480F', '#5C940D', '#AE3EC9', '#1864AB'];
const colorFor = (id) => PALETTE[[...String(id)].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length];
const av = (p, cls = '', ring) => `<span class="av ${cls}" style="background:${colorFor(p.id || p.personId)}${ring ? `;--ring:${ring}` : ''}" ${ring ? 'data-ring' : ''} aria-hidden="true">${esc((p.name || '?').trim().slice(0, 1).toUpperCase())}</span>`;
const mark = (diet) => (diet ? `<i class="mark ${esc(diet)}" title="${esc(diet)}"></i>` : '');

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), 3400);
}

let config = null;
async function api(method, path, body, sid) {
  const tok = sid && store.get('tok:' + sid);
  const r = await fetch('/api' + path, { method, headers: { 'content-type': 'application/json', ...(tok ? { 'x-token': tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Request failed (${r.status})`), { status: r.status });
  return j;
}
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message); } };

// ---------------- routing ----------------
async function boot() {
  config = await api('GET', '/config');
  $('#modeTag').textContent = config.mode === 'live' ? 'Live Dineout' : 'Demo restaurants';
  if (config.mode === 'live') renderLiveBox();
  const m = location.pathname.match(/^\/(?:s|join)\/([a-f0-9]+)/);
  if (m) return session(m[1]);
  landing();
}

function landing() {
  const demo = [
    { id: 'a1', name: 'Asha', sat: 1 }, { id: 'b2', name: 'Bilal', sat: 1 }, { id: 'c3', name: 'Chen', sat: 0.5 },
    { id: 'd4', name: 'Dev', sat: 1 }, { id: 'e5', name: 'Esha', sat: 1 }, { id: 'f6', name: 'Farhan', sat: 0.66 },
  ];
  app.innerHTML = `
  <section class="hero">
    <div>
      <h1>Dinner plans that work for the whole group.</h1>
      <p class="lede">Share one link. Everyone adds their own budget, diet and cravings. Group Dine finds the place that fits all of you, shows what each person can order, then splits the bill fairly.</p>
      <div class="panel" style="max-width:440px">
        <label class="f" for="hn" style="margin-top:0">Your name</label><input id="hn" type="text" maxlength="30" autocomplete="given-name" placeholder="e.g. Satrajit">
        <label class="f" for="ht">What's the plan?</label><input id="ht" type="text" maxlength="60" value="Friday dinner">
        <button class="btn primary block" id="go" style="margin-top:18px;height:50px">Start a group</button>
      </div>
      <p class="tiny faint" style="margin-top:12px">${config.mode === 'live' ? 'Live mode: real Dineout restaurants, spend estimated from cost for two.' : 'Demo mode uses six made-up restaurants with full menus, so dish-level matching works.'}</p>
    </div>
    <div class="demo" aria-hidden="true">
      <div class="venue best">
        <div class="top"><div><span class="pill ok flag">Best fit for all 6</span><h3>Spice Route Biryani Co.</h3><div class="meta"><span class="rating">★ 4.4</span><span>Mughlai, North Indian</span><span>3.1 km</span></div></div><div class="fit"><b>94%</b><span>group fit</span></div></div>
        <div class="body"><div class="plate">${demo.map((p) => `<div class="who">${av(p, '', p.sat >= 1 ? 'var(--ok)' : p.sat >= 0.5 ? 'var(--egg)' : 'var(--bad)')}<span class="lbl">${p.name}</span></div>`).join('')}</div>
        <ul class="why"><li>Everyone's meal is within their own budget</li><li>Asha and Dev (vegetarian) each have a full meal</li><li>Unlocks 5% back for groups of 5+</li></ul></div>
        <div class="offer ok"><b>5% back</b><span>about ₹74 across the group</span></div>
      </div>
    </div>
  </section>`;
  $('#go').onclick = guard(async () => {
    const r = await api('POST', '/sessions', { hostName: $('#hn').value, title: $('#ht').value });
    store.set('tok:' + r.sessionId, r.me.token);
    location.href = '/s/' + r.sessionId;
  });
  $('#hn').focus();
}

// ---------------- session ----------------
let SID, V = null;

async function session(sid) {
  SID = sid;
  if (!store.get('tok:' + sid)) return joinScreen();
  try { V = await api('GET', `/sessions/${sid}`, null, sid); } catch (e) {
    app.innerHTML = `<div class="panel empty"><div class="ill">🍽️</div><h2>This group doesn't exist</h2><p class="mute">${esc(e.message)}. Check the link, or start a new group.</p><a class="btn primary" href="/" style="margin-top:12px">Start a group</a></div>`;
    return;
  }
  if (!V.me) { store.set('tok:' + sid, ''); return joinScreen(); }
  buildShell();
  render();
  const es = new EventSource(`/api/sessions/${sid}/events`);
  es.onmessage = async () => { V = await api('GET', `/sessions/${sid}`, null, sid); render(); };
}

async function joinScreen() {
  let title = 'dinner';
  try { title = (await api('GET', `/sessions/${SID}`)).title; } catch { /* shown below */ }
  app.innerHTML = `<section class="hero" style="grid-template-columns:1fr"><div style="max-width:520px">
    <h1>You're invited to ${esc(title)}.</h1>
    <p class="lede">Add your name, then tell the group what you can eat and spend. Nobody sees your exact budget. It's only used to find places that work for everyone.</p>
    <div class="panel"><label class="f" for="jn" style="margin-top:0">Your name</label><input id="jn" type="text" maxlength="30" autocomplete="given-name"><button class="btn primary block" id="jb" style="margin-top:16px;height:50px">Join the group</button></div>
  </div></section>`;
  $('#jb').onclick = guard(async () => {
    const r = await api('POST', `/sessions/${SID}/join`, { name: $('#jn').value });
    store.set('tok:' + SID, r.me.token);
    session(SID);
  });
  $('#jn').focus();
}

function buildShell() {
  app.innerHTML = `
    <div class="titlebar"><div><div id="steps"></div><h1 id="title"></h1></div><div id="titleSide"></div></div>
    <div class="layout">
      <aside class="rail"><div id="share" class="panel"></div><div id="members" class="panel"></div><div id="prefs" class="panel"></div></aside>
      <section class="flow"><div id="swbox"></div><div id="results" class="stack" style="gap:16px"></div><div id="book"></div><div id="bill"></div><div id="settle" class="stack" style="gap:16px"></div></section>
    </div>
    <div class="dock" id="dock"></div>`;
}

function render() {
  $('#title').textContent = V.title;
  renderSteps();
  renderShare();
  renderMembers();
  if (!$('#prefs').dataset.mounted) mountPrefs();
  const dl = $('#dishes'), names = dishList();
  if (dl && dl.dataset.n !== String(names.length)) { dl.dataset.n = String(names.length); dl.innerHTML = names.map((d) => `<option value="${esc(d)}">`).join(''); }
  $('#prefs').style.display = V.stage === 'gather' ? '' : 'none';
  $('.layout').classList.toggle('flowfirst', V.stage !== 'gather');
  renderSwitch();
  renderResults();
  renderBook();
  renderBill();
  renderSettle();
  renderDock();
}

function renderSteps() {
  const order = ['gather', 'booked', 'billed', 'settled'];
  const names = { gather: 'Choose', booked: 'Booked', billed: 'Split', settled: 'Rewards' };
  const at = order.indexOf(V.stage);
  $('#steps').innerHTML = `<div class="steps" aria-label="Progress">${order.map((k, i) => `${i ? '<span class="sep"></span>' : ''}<span class="s ${i === at ? 'on' : i < at ? 'done' : ''}" ${i === at ? 'aria-current="step"' : ''}><i>${i < at ? '✓' : i + 1}</i>${names[k]}</span>`).join('')}</div>`;
}

function renderShare() {
  const el = $('#share');
  if (V.stage !== 'gather') { el.style.display = 'none'; return; }
  el.style.display = '';
  const link = `${location.origin}/join/${V.id}`;
  if (el.dataset.link === link) return;
  el.dataset.link = link;
  el.innerHTML = `<h2>Invite your group</h2><div class="invite"><img class="qr" alt="QR code for the invite link" src="/api/qr?text=${encodeURIComponent(link)}"><div class="grow stack"><div class="link">${esc(link)}</div><div class="row"><button id="cp" class="btn sm">Copy link</button>${navigator.share ? '<button id="sh" class="btn sm">Share</button>' : ''}</div></div></div>
  ${location.hostname === 'localhost' ? '<p class="tiny faint" style="margin-top:10px">Phones can\'t open localhost. Open this page using your computer\'s Wi-Fi IP address instead, then share.</p>' : ''}`;
  $('#cp').onclick = async () => { try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch { toast('Select the link and copy it'); } };
  if ($('#sh')) $('#sh').onclick = () => navigator.share({ title: V.title, url: link }).catch(() => {});
}

function renderMembers() {
  const ready = (p) => p.budget && p.diet;
  $('#members').innerHTML = `<div class="row between"><h2>Who's coming</h2><span class="pill ${V.readyCount === V.people.length ? 'ok' : 'plain'}">${V.readyCount}/${V.people.length} ready</span></div><div style="margin-top:8px">` +
    V.people.map((p) => `<div class="person">${av(p)}<div class="grow"><div class="nm">${esc(p.name)} ${p.id === V.me.id ? '<span class="faint small">(you)</span>' : ''}</div><div class="tiny faint">${p.isHost ? 'Host' : 'Guest'}</div></div>${ready(p) ? `${markFor(p.diet)}<span class="pill ok">Ready</span>` : '<span class="tiny faint row" style="gap:6px">Choosing <span class="dots"><i></i><i></i><i></i></span></span>'}</div>`).join('') + '</div>';
}

// ---------------- my choices ----------------
const BUDGET_MIN = 50, BUDGET_MAX = 3000;
let draft = { budget: 300, diet: null, cuisines: [], cravings: [], avoid: [], wants: [] };
let dirty = false;
const DIET_LABEL = { veg: 'Vegetarian', egg: 'Eggetarian', jain: 'Jain', nonveg: 'Eats anything', meat: 'Non-veg only' };
const DIET_HINT = { veg: 'No meat, fish or egg', egg: 'Vegetarian plus egg', jain: 'No onion, garlic or root veg', nonveg: 'Veg or non-veg, no restrictions', meat: 'Main dish must have meat or fish' };
const markFor = (d) => mark(d === 'jain' ? 'veg' : d === 'meat' ? 'nonveg' : d);
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** Merge what the parser understood into the draft. Returns a plain-English summary of changes. */
function applyParsed(r) {
  const got = [], notes = [...(r.notes || [])];
  if (r.budget) {
    const b = Math.min(BUDGET_MAX, Math.max(BUDGET_MIN, Math.round(r.budget / 10) * 10));
    if (b !== r.budget) notes.push(`The slider goes from ${rs(BUDGET_MIN)} to ${rs(BUDGET_MAX)}, so I set ${rs(b)}.`);
    draft.budget = b; got.push(`${rs(b)} budget`);
  }
  if (r.diet) {
    if (draft.diet && draft.diet !== r.diet) notes.push(`Changed what you eat from ${DIET_LABEL[draft.diet]} to ${DIET_LABEL[r.diet]}.`);
    draft.diet = r.diet; got.push(DIET_LABEL[r.diet].toLowerCase());
  }
  for (const c of r.cuisines || []) if (!draft.cuisines.includes(c)) { draft.cuisines.push(c); got.push(c); }
  for (const c of r.cravings || []) { draft.avoid = draft.avoid.filter((x) => x !== c); if (!draft.cravings.includes(c)) { draft.cravings.push(c); got.push(c); } }
  for (const c of r.avoid || []) { draft.cravings = draft.cravings.filter((x) => x !== c); if (!draft.avoid.includes(c)) { draft.avoid.push(c); got.push(`not ${c}`); } }
  for (const w of r.wants || []) if (!draft.wants.some((x) => x.toLowerCase() === w.toLowerCase())) { draft.wants.push(w); got.push(w); }
  draft.wants = draft.wants.slice(0, 6);
  return { got, notes };
}

function mountPrefs() {
  const el = $('#prefs');
  el.dataset.mounted = '1';
  const mine = V.people.find((p) => p.id === V.me.id);
  if (mine?.budget) draft = { budget: mine.budget, diet: mine.diet, cuisines: mine.cuisines || [], cravings: mine.cravings || [], avoid: mine.avoid || [], wants: mine.wants || [] };
  el.innerHTML = `
    <h2>Your choices</h2>
    <label class="f" for="ask">What are you in the mood for?</label>
    <div class="row" style="flex-wrap:nowrap"><input id="ask" type="text" maxlength="200" placeholder="Biryani, or 'veg, under 250'" list="dishes" autocomplete="off" enterkeyhint="done"><button id="askBtn" class="btn sm" style="height:46px;white-space:nowrap">Add</button></div>
    <datalist id="dishes"></datalist>
    <p class="tiny" id="askNote" aria-live="polite" style="min-height:1em"></p>
    <div class="chips" id="wants"></div>
    <label class="f" for="bud">Most you'll spend, including tax <span class="faint">(only the app sees this)</span></label>
    <div class="budget"><b id="budv"></b><span class="faint">per person</span></div>
    <input id="bud" type="range" min="${BUDGET_MIN}" max="${BUDGET_MAX}" step="10" aria-describedby="budv">
    <label class="f">What do you eat? <span class="faint">(always respected)</span></label>
    <div class="chips" id="diets">${Object.keys(DIET_LABEL).filter((k) => config.diets[k]).map((k) => `<button class="chip" data-k="${k}" aria-pressed="false" title="${esc(DIET_HINT[k])}">${markFor(k)}${esc(DIET_LABEL[k])}</button>`).join('')}</div>
    <p class="tiny faint" id="dietHint"></p>
    <label class="f">Cuisines you'd enjoy <span class="faint">(nice to have)</span></label>
    <div class="chips" id="cuis">${config.cuisines.map((c) => `<button class="chip" data-k="${esc(c)}" aria-pressed="false">${esc(c)}</button>`).join('')}</div>
    <label class="f">In the mood for</label>
    <div class="chips" id="cravs">${config.cravings.map((c) => `<button class="chip" data-k="${esc(c)}" aria-pressed="false">${esc(cap(c))}</button>`).join('')}</div>
    <button class="btn primary block" id="save" style="margin-top:20px;height:50px">Save my choices</button>
    <p class="tiny faint" id="saveNote" style="text-align:center"></p>`;
  const touch = () => { dirty = true; $('#saveNote').textContent = 'Unsaved changes'; renderDock(); };
  const sync = () => {
    $('#budv').textContent = rs(draft.budget);
    $('#bud').value = draft.budget;
    for (const b of $$('#diets .chip', el)) b.setAttribute('aria-pressed', String(b.dataset.k === draft.diet));
    $('#dietHint').textContent = draft.diet ? DIET_HINT[draft.diet] : '';
    for (const b of $$('#cuis .chip', el)) b.setAttribute('aria-pressed', String(draft.cuisines.includes(b.dataset.k)));
    for (const b of $$('#cravs .chip', el)) b.setAttribute('aria-pressed', String(draft.cravings.includes(b.dataset.k)));
    $('#wants').innerHTML = [
      ...draft.wants.map((w, i) => `<button class="chip on" data-w="${i}" aria-label="Remove ${esc(w)}">${esc(w)} <span aria-hidden="true">✕</span></button>`),
      ...draft.avoid.map((a, i) => `<button class="chip" data-a="${i}" aria-label="Remove not ${esc(a)}">Not ${esc(a)} <span aria-hidden="true">✕</span></button>`),
    ].join('');
    for (const b of $$('#wants [data-w]', el)) b.onclick = () => { draft.wants.splice(Number(b.dataset.w), 1); touch(); sync(); };
    for (const b of $$('#wants [data-a]', el)) b.onclick = () => { draft.avoid.splice(Number(b.dataset.a), 1); touch(); sync(); };
  };
  $('#bud').oninput = (e) => { draft.budget = Number(e.target.value); $('#budv').textContent = rs(draft.budget); touch(); };
  $('#diets').onclick = (e) => { const b = e.target.closest('.chip'); if (b) { draft.diet = b.dataset.k; touch(); sync(); } };
  const toggle = (arr) => (e) => { const b = e.target.closest('.chip'); if (!b) return; const k = b.dataset.k, i = draft[arr].indexOf(k); if (i >= 0) draft[arr].splice(i, 1); else { draft[arr].push(k); if (arr === 'cravings') draft.avoid = draft.avoid.filter((x) => x !== k); } touch(); sync(); };
  $('#cuis').onclick = toggle('cuisines');
  $('#cravs').onclick = toggle('cravings');
  const note = (html, tone = 'mute') => { $('#askNote').innerHTML = html; $('#askNote').style.color = tone === 'ok' ? 'var(--ok)' : tone === 'warn' ? 'var(--warn)' : 'var(--ink-2)'; };
  let busy = false;
  const ask = async () => {
    const input = $('#ask'), text = input.value.trim();
    if (!text) { note('Type a dish, a cuisine, or something like "veg, not spicy, under 250".', 'warn'); input.focus(); return; }
    if (busy) return;
    busy = true; $('#askBtn').disabled = true;
    try {
      // A dish picked straight from the suggestions is added as-is.
      const exact = dishList().find((d) => d.toLowerCase() === text.toLowerCase());
      const r = exact ? { wants: [exact], understood: true, notes: [] } : await api('POST', '/parse', { text });
      if (!r.understood) { note(esc((r.notes || [])[0] || "Couldn't find anything to use in that. Try a dish name or 'under 300'."), 'warn'); return; }
      const { got, notes } = applyParsed(r);
      note(`${got.length ? `Added: ${esc(got.join(', '))}.` : 'Already had all of that.'}${notes.length ? ` <span style="color:var(--warn)">${esc(notes.join(' '))}</span>` : ''}`, got.length ? 'ok' : 'mute');
      input.value = '';
      if (got.length) touch();
      sync();
    } catch (e) { note(esc(e.message), 'warn'); }
    finally { busy = false; $('#askBtn').disabled = false; }
  };
  $('#askBtn').onclick = ask;
  $('#ask').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); ask(); } };
  $('#save').onclick = saveChoices;
  sync();
}
const saveChoices = guard(async () => {
  if (!draft.diet) { toast('Pick what you eat first. Choose "Eats anything" if you have no restrictions.'); $('#diets').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  const pending = $('#ask')?.value.trim();
  if (pending) { toast('You typed something but didn\'t add it. Press Add first, or clear the box.'); $('#ask').focus(); return; }
  V = await api('PUT', `/sessions/${SID}/me`, { budget: draft.budget, diet: draft.diet, cuisines: draft.cuisines, cravings: draft.cravings, avoid: draft.avoid, wants: draft.wants }, SID);
  dirty = false;
  $('#saveNote').textContent = 'Saved. The group sees the update now.';
  render();
  if (window.innerWidth < 980) $('#results')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

// ---------------- results ----------------
function renderSwitch() {
  const sw = V.switch, el = $('#swbox');
  if (!sw || V.stage !== 'gather') { el.innerHTML = ''; el.dataset.at = ''; return; }
  if (el.dataset.at === String(sw.at)) return; // keep the animation from replaying on every update
  el.dataset.at = String(sw.at);
  const cls = sw.status === 'infeasible' ? 'bad' : sw.status === 'better_alternative' ? 'warn' : 'ok';
  const changes = (sw.changes || []).map((c) => `<b>${esc(c.name)}</b><span><span class="from">${esc(c.from)}</span> ${esc(c.to)} <span class="faint">(${rs(c.costTo)})</span></span>`).join('');
  const blockers = (sw.blockers || []).map((b) => `<b>${esc(b.name)}</b><span>${esc(b.reason)}</span>`).join('');
  el.innerHTML = `<div class="switch ${cls}" role="status"><h3>${esc(sw.changedBy || 'Someone')} changed their choices.</h3><p class="small">${esc(sw.headline)}</p>${changes || blockers ? `<div class="chg">${changes}${blockers}</div>` : ''}${sw.alternative && sw.status !== 'still_feasible' && V.me.isHost ? `<button class="btn sm dark" data-pick="${esc(sw.alternative.id)}" style="margin-top:12px">Switch to ${esc(sw.alternative.name)}</button>` : ''}</div>`;
  const b = el.querySelector('[data-pick]');
  if (b) b.onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/select`, { venueId: b.dataset.pick }, SID); render(); });
}

const menuBadge = (v) => v.source === 'fixture' ? '<span class="sim">demo menu</span>'
  : v.menuSource === 'structured' ? '<span class="pill ok" title="Dishes and prices from this restaurant\'s Swiggy delivery menu">Real menu</span>'
  : v.menuStatus === 'pending' ? '<span class="sim">loading menu…</span>' : '<span class="sim" title="No matching Swiggy menu found">spend estimated</span>';
const dishList = () => (V?.dishNames?.length ? V.dishNames : config.dishNames);
const ringFor = (sat) => (sat >= 0.99 ? 'var(--ok)' : sat >= 0.5 ? 'var(--egg)' : 'var(--bad)');
function venueCard(r, rank) {
  const v = r.venue, isSel = V.selectedVenueId === v.id, o = r.offer;
  const flag = isSel ? '<span class="pill ok flag">Your group\'s pick</span>' : rank === 0 ? `<span class="pill ok flag">Best fit for all ${r.perPerson.length}</span>` : '';
  const offer = o ? (o.eligible
    ? `<div class="offer ok"><b>${o.percent}% back</b><span>about ${rs(o.estReward)} across the group${r.offerNudged ? ', with small upgrades that stay inside budgets' : ''}</span></div>`
    : `<div class="offer"><b>${o.percent}% back</b><span class="mute">if you add ${[o.needGuests ? `${o.needGuests} more ${o.needGuests > 1 ? 'people' : 'person'}` : '', o.needSpend ? `${rs(o.needSpend)} more food` : ''].filter(Boolean).join(' and ')}</span></div>`) : '';
  return `<article class="venue ${isSel ? 'sel' : rank === 0 ? 'best' : ''}">
    <div class="top"><div>${flag}<h3>${esc(v.name)}</h3><div class="meta">${v.rating ? `<span class="rating">★ ${v.rating}</span>` : ''}<span>${esc((v.cuisines || []).join(', '))}</span>${v.area ? `<span>${esc(v.area)}</span>` : ''}${v.distance ? `<span>${esc(v.distance)}</span>` : ''}${menuBadge(v)}</div>${(v.offers || []).length ? `<div class="prefs" style="margin-top:8px">${v.offers.map((o) => `<span class="pill plain">Dineout: ${esc(o)}</span>`).join('')}</div>` : ''}</div>
      <div class="fit"><b class="num">${r.compat}%</b><span>group fit</span></div></div>
    <div class="body"><div class="plate" aria-label="How happy each person is">${r.perPerson.map((pp) => `<div class="who" title="${esc(pp.name)}: ${pp.satisfied.length} of ${pp.satisfied.length + pp.missed.length} wishes met">${av({ id: pp.personId, name: pp.name }, '', ringFor(pp.sat))}<span class="lbl">${esc(pp.name)}</span></div>`).join('')}</div>
      <ul class="why">${r.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>
      <details style="margin-top:12px"><summary>What each person could order</summary><div class="orders">
      ${r.perPerson.map((pp) => `<div class="order">${av({ id: pp.personId, name: pp.name }, 's')}<div class="items"><b>${esc(pp.name)}</b>${pp.meal.items.map((i) => `<div>${mark(i.diet)}${esc(i.name)}</div>`).join('')}<div class="prefs">${pp.satisfied.map((p) => `<span class="pill ok">${esc(p.label)}</span>`).join('')}${pp.missed.map((p) => `<span class="pill warn">No ${esc(p.label)}</span>`).join('')}${pp.dietUnverified ? '<span class="pill warn">Diet not verified</span>' : ''}</div></div><div class="cost">${rs(pp.cost)}<span>of ${rs(pp.budget)}</span></div></div>`).join('')}
      </div>${v.source === 'live' && v.menuSource === 'structured' ? '<p class="tiny faint" style="margin-top:8px">Dish prices come from this restaurant\'s Swiggy delivery menu. Dine-in prices can differ. Egg dishes count as non-veg, and Jain can\'t be checked.</p>' : ''}</details></div>
    ${offer}
    ${V.me.isHost && V.stage === 'gather' ? `<div class="foot"><span class="small mute">${r.compromises.length ? `${r.compromises.length} small compromise${r.compromises.length > 1 ? 's' : ''}` : 'No compromises'}</span><button class="btn sm ${isSel ? '' : 'primary'}" data-select="${esc(v.id)}" ${isSel ? 'disabled' : ''}>${isSel ? 'Picked' : 'Pick this place'}</button></div>` : ''}
  </article>`;
}

function renderResults() {
  const el = $('#results');
  if (V.stage !== 'gather') { el.innerHTML = ''; return; }
  const { ranked, rejected } = V.solution;
  if (V.readyCount === 0) {
    el.innerHTML = `<div class="panel empty"><div class="ill">🍛</div><h2>Places appear as soon as someone saves</h2><p class="mute">Add your choices, then share the link. The list updates live as each friend joins.</p></div>`;
    return;
  }
  const ls = V.liveStatus;
  const liveBanner = config.mode !== 'live' ? '' : !ls ? '<div class="switch warn"><h3>Showing demo restaurants.</h3><p class="small">Click "Connect Swiggy" at the top to load real restaurants near NIT Calicut with their real menus.</p></div>'
    : ls.state === 'searching' ? '<div class="switch ok"><h3>Finding real restaurants near you…</h3></div>'
    : ls.state === 'menus' ? `<div class="switch ok"><h3>Loading real restaurants: ${ls.done} of ${ls.total} ready</h3><p class="small">Checked ${ls.checked}. Keeping only places with a real menu or a price, so they can be matched to budgets.</p></div>`
    : ls.state === 'error' ? `<div class="switch bad"><h3>Couldn't load real restaurants.</h3><p class="small">${esc(ls.message)} Showing demo restaurants instead.</p></div>`
    : `<p class="tiny faint">${ls.total} real Dineout restaurants ${esc(ls.where || '')}. ${ls.real} with real menus${ls.noAddress ? ' (add a delivery address in the Swiggy app to get menus)' : ''}; the rest use spend estimated from cost for two.${ls.skipped ? ` Skipped ${ls.skipped} listing${ls.skipped > 1 ? 's' : ''} with no menu or price.` : ''}${V.liveAddress ? ` Menus are the ones Swiggy shows for your saved address "${esc(V.liveAddress.label)}" (only you see this).` : ''}</p>`;
  if (ls && ['searching', 'menus'].includes(ls.state) && !ranked.length && !rejected.length) { el.innerHTML = liveBanner; return; }
  let html = liveBanner + `<div class="row between" style="align-items:flex-end"><div><h2>${ranked.length ? `${ranked.length} place${ranked.length > 1 ? 's' : ''} work for everyone` : 'Nothing works for everyone yet'}</h2><p class="small mute">${V.readyCount < V.people.length ? `Based on ${V.readyCount} of ${V.people.length}. Waiting for the rest.` : 'Everyone has chosen. Ranked by how well each place fits the whole group.'}</p></div></div>`;
  html += ranked.length ? ranked.map(venueCard).join('') : '<div class="switch bad"><h3>No place meets every budget and diet.</h3><p class="small">See what\'s blocking each place below. Usually one budget is a little too tight.</p></div>';
  if (rejected.length) {
    html += `<details class="out"><summary>${rejected.length} place${rejected.length > 1 ? 's' : ''} ruled out, and why</summary><div style="margin-top:8px">${rejected.map((r) => `<div class="v"><b>${esc(r.venue.name)}</b>${r.blockers.map((b) => `<div class="small mute">${esc(b.name)}: ${esc(b.reason)}</div>`).join('')}</div>`).join('')}</div></details>`;
  }
  if (config.mode === 'live' && V.me.isHost) html += `<div class="panel"><h3>Search other real restaurants</h3><div class="row" style="margin-top:10px;flex-wrap:nowrap"><input id="lq" type="text" placeholder="biryani, cafe, rooftop" maxlength="60"><button id="lsearch" class="btn">Search</button></div><p class="tiny faint">Replaces the list with Dineout results for your search. Menus are borrowed from each restaurant's Swiggy delivery listing when one exists.</p></div>`;
  el.innerHTML = html;
  for (const b of $$('[data-select]', el)) b.onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/select`, { venueId: b.dataset.select }, SID); render(); $('#book')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  if ($('#lsearch')) $('#lsearch').onclick = guard(async () => { await api('POST', `/sessions/${SID}/live-venues`, { query: $('#lq').value }, SID); toast('Searching Dineout. Results appear as menus load.'); });
}

// ---------------- booking ----------------
let slotState = { date: null, slots: null, slotId: null, venueId: null };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const addDays = (d, n) => new Date(new Date(d + 'T00:00:00+05:30').getTime() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const dayLabel = (d, n) => (n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : new Date(d + 'T12:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' }));
const bookTable = guard(async () => { V = await api('POST', `/sessions/${SID}/book`, { confirm: true, slotId: slotState.slotId, date: slotState.date }, SID); render(); window.scrollTo({ top: 0, behavior: 'smooth' }); });

function renderBook() {
  const el = $('#book');
  if (V.stage === 'gather') {
    if (!V.me.isHost || !V.selected || !V.selected.feasible) { el.innerHTML = ''; return; }
    const v = V.selected.venue;
    if (slotState.venueId !== v.id) slotState = { date: today(), slots: null, slotId: null, venueId: v.id };
    const allReady = V.readyCount === V.people.length;
    const slot = slotState.slots?.find((s) => String(s.slotId) === String(slotState.slotId));
    el.innerHTML = `<div class="panel"><h2>Book a table at ${esc(v.name)}</h2><p class="small mute">Table for ${V.people.length}.</p>
      <div class="seg" role="tablist" style="margin-top:14px;max-width:100%;overflow-x:auto">${[0, 1, 2, 3, 4].map((n) => { const d = addDays(today(), n); return `<button role="tab" data-d="${d}" class="${d === slotState.date ? 'on' : ''}" aria-selected="${d === slotState.date}">${dayLabel(d, n)}</button>`; }).join('')}</div>
      ${slotState.slots ? (slotState.slots.length ? slotGroups(slotState.slots).map(([g, list]) => `<p class="small mute" style="margin:14px 0 0;font-weight:600">${esc(g)}</p><div class="slots" style="margin-top:8px">${list.map((s) => `<button class="slot ${String(s.slotId) === String(slotState.slotId) ? 'on' : ''}" data-s="${esc(s.slotId)}" ${s.availableInventory <= 0 ? 'disabled aria-label="' + esc(s.displayTime) + ', full"' : ''}>${esc(s.displayTime)}</button>`).join('')}</div>`).join('') : '<p class="mute small" style="margin:14px 0">No tables left this day. Try another day.</p>') : '<p class="faint small" style="margin:14px 0">Finding free tables…</p>'}
      ${allReady ? '' : `<p class="small" style="color:var(--warn)">Waiting for ${V.people.length - V.readyCount} more ${V.people.length - V.readyCount > 1 ? 'people' : 'person'} to choose. You can book once everyone has.</p>`}
      <button class="btn primary block" id="bk" style="height:50px" ${slotState.slotId && allReady ? '' : 'disabled'}>${slot ? `Book for ${V.people.length} at ${esc(slot.displayTime)}` : 'Pick a time'}</button>
      ${config.mode === 'fixture' ? '<p class="tiny faint" style="text-align:center;margin-top:8px">Demo booking. No real reservation is made.</p>' : ''}</div>`;
    for (const b of $$('[data-d]', el)) b.onclick = () => { slotState.date = b.dataset.d; slotState.slots = null; slotState.slotId = null; loadSlots(); renderBook(); renderDock(); };
    for (const b of $$('[data-s]', el)) b.onclick = () => { slotState.slotId = b.dataset.s; renderBook(); renderDock(); };
    $('#bk').onclick = bookTable;
    if (!slotState.slots) loadSlots();
    return;
  }
  const b = V.booking;
  el.innerHTML = `<div class="confirm"><span class="tick" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><div><h2>Table booked at ${esc(b.venueName)}</h2><p class="mute small">${b.dateStr ? esc(new Date(b.dateStr + 'T12:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })) + ', ' + esc(b.displayTime) + '. ' : ''}${b.guests} people. Booking ${esc(b.orderId || '')}${b.mode === 'simulated' ? ' (demo)' : ''}</p></div></div>`;
}

function slotGroups(slots) {
  const groups = new Map();
  for (const s of slots) { const g = s.slotGroupName || 'Times'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(s); }
  return [...groups];
}
const loadSlots = guard(async () => {
  const want = { ...slotState };
  const r = await api('GET', `/sessions/${SID}/slots?venueId=${encodeURIComponent(want.venueId)}&date=${want.date}`, null, SID);
  if (slotState.date !== want.date || slotState.venueId !== want.venueId) return;
  slotState.slots = r.slots || [];
  renderBook();
});

// ---------------- bill ----------------
let billDraft = null;
function prefillBill() {
  const items = [];
  if (V.selected?.feasible) {
    for (const pp of V.selected.perPerson) for (const it0 of pp.meal.items) {
      const it = it0.estimated ? { ...it0, name: `${pp.name}'s meal` } : it0; // estimated spend has no dish name
      const ex = items.find((x) => x.name === it.name);
      if (ex) ex.consumers.push(pp.personId); else items.push({ name: it.name, price: it.price * 1, consumers: [pp.personId], w: {}, diet: it.diet });
    }
  }
  return { items: items.length ? items : [{ name: '', price: '', consumers: [], w: {} }], total: '', mode: 'items', adj: {}, vpa: '', receipt: null, wOpen: {} };
}

function renderBill() {
  const el = $('#bill');
  if (V.stage === 'gather') { el.innerHTML = ''; el.dataset.mounted = ''; return; }
  if (!V.me.isHost) { el.innerHTML = V.bill ? '' : '<div class="panel empty"><div class="ill">🧾</div><h2>Your share shows up here after dinner</h2><p class="mute">The host adds the bill. You\'ll see exactly what you owe and why.</p></div>'; return; }
  if (el.dataset.mounted) return;
  el.dataset.mounted = '1';
  billDraft ??= prefillBill();
  drawBill();
}

function drawBill() {
  const el = $('#bill'), d = billDraft, ppl = V.people;
  const sub = d.items.reduce((t, i) => t + (Number(i.price) || 0), 0);
  const locked = V.rewards?.released;
  el.innerHTML = `<div class="panel"><div class="row between"><h2>Split the bill</h2><div class="seg"><button data-mode="items" class="${d.mode === 'items' ? 'on' : ''}">By what each had</button><button data-mode="equal" class="${d.mode === 'equal' ? 'on' : ''}">Equally</button></div></div>
    <p class="small mute">${d.mode === 'items' ? 'We filled in the meals from your plan. Fix anything that changed, and tap everyone who shared a dish. Tax is shared in proportion to what each person ate.' : 'The total is divided equally between everyone.'}</p>
    ${d.items.map((it, k) => `<div class="item" data-k="${k}"><div class="row"><input type="text" data-f="name" placeholder="Dish" value="${esc(it.name)}" maxlength="60" aria-label="Dish name"><input type="number" class="price" data-f="price" placeholder="₹" min="0" step="0.01" value="${esc(it.price)}" aria-label="Price in rupees"><button class="x" data-rm="${k}" aria-label="Remove ${esc(it.name || 'item')}">✕</button></div>
      ${d.mode === 'items' ? `<div class="chips">${ppl.map((p) => { const on = it.consumers.includes(p.id); return `<button class="chip ${on ? 'on' : ''}" data-c="${esc(p.id)}" aria-pressed="${on}">${esc(p.name)}${on && d.wOpen[k] ? ` <input class="w" type="number" data-w="${esc(p.id)}" value="${it.w[p.id] || 1}" min="0.5" step="0.5" aria-label="${esc(p.name)}'s share">` : ''}</button>`; }).join('')}${it.consumers.length > 1 ? `<button class="btn ghost sm" data-wt="${k}">${d.wOpen[k] ? 'Equal shares' : 'Uneven shares'}</button>` : ''}</div>` : ''}</div>`).join('')}
    <button class="btn sm" id="addI" style="margin-top:12px">Add a dish</button>
    <div class="row" style="align-items:flex-start;margin-top:4px"><div class="grow" style="min-width:200px"><label class="f" for="tot">Total printed on the bill</label><input id="tot" type="number" min="0" step="0.01" value="${esc(d.total)}" placeholder="${(sub * (1 + V.taxRate)).toFixed(0)} (dishes + ${Math.round(V.taxRate * 100)}% tax)"></div>
      <div class="grow" style="min-width:200px"><label class="f" for="vpa">Your UPI ID, so friends can pay you</label><input id="vpa" type="text" value="${esc(d.vpa)}" placeholder="name@okbank" maxlength="60"></div></div>
    <details style="margin-top:16px"><summary>Adjust someone's share by hand</summary><p class="tiny faint">Amounts must add up to ₹0. For example, +50 for one person and −50 for another.</p>${ppl.map((p) => `<div class="row" style="margin-top:8px;flex-wrap:nowrap">${av(p, 's')}<span class="grow">${esc(p.name)}</span><input type="number" data-a="${esc(p.id)}" style="width:120px" step="0.01" value="${esc(d.adj[p.id] || '')}" placeholder="± ₹"></div>`).join('')}</details>
    <label class="f">Photo of the bill <span class="faint">(checked before rewards are paid)</span></label>
    <div class="upload"><input type="file" id="rc" accept="image/*,application/pdf" aria-label="Upload bill photo"><button class="btn sm" id="sample">Use sample bill</button><button class="btn sm ghost" id="reuse">Try a reused bill</button><span class="small mute grow">${d.receipt ? '📎 ' + esc(d.receipt.name) : ''}</span></div>
    <button class="btn primary block" id="calc" style="margin-top:18px;height:50px" ${locked ? 'disabled' : ''}>Split and check the bill</button><p class="small" id="billErr" style="color:var(--bad)"></p></div>`;
  for (const b of $$('[data-mode]', el)) b.onclick = () => { d.mode = b.dataset.mode; drawBill(); };
  for (const row of $$('.item', el)) {
    const k = Number(row.dataset.k), it = d.items[k];
    row.querySelector('[data-f=name]').oninput = (e) => (it.name = e.target.value);
    row.querySelector('[data-f=price]').oninput = (e) => (it.price = e.target.value);
    row.querySelector('[data-rm]').onclick = () => { d.items.splice(k, 1); if (!d.items.length) d.items.push({ name: '', price: '', consumers: [], w: {} }); drawBill(); };
    for (const c of $$('[data-c]', row)) c.onclick = (e) => { if (e.target.closest('[data-w]')) return; const id = c.dataset.c, i = it.consumers.indexOf(id); i >= 0 ? it.consumers.splice(i, 1) : it.consumers.push(id); drawBill(); };
    for (const w of $$('[data-w]', row)) { w.onclick = (e) => e.stopPropagation(); w.oninput = (e) => (it.w[w.dataset.w] = Number(e.target.value) || 1); }
    const wt = row.querySelector('[data-wt]');
    if (wt) wt.onclick = () => { d.wOpen[k] = !d.wOpen[k]; drawBill(); };
  }
  $('#addI').onclick = () => { d.items.push({ name: '', price: '', consumers: [], w: {} }); drawBill(); el.querySelector('.item:last-of-type input')?.focus(); };
  $('#tot').oninput = (e) => (d.total = e.target.value);
  $('#vpa').oninput = (e) => (d.vpa = e.target.value);
  for (const a of $$('[data-a]', el)) a.oninput = () => (d.adj[a.dataset.a] = a.value);
  $('#rc').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    let hash;
    try { hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))].map((x) => x.toString(16).padStart(2, '0')).join(''); } catch { hash = `${f.name}-${f.size}-${f.lastModified}`; }
    d.receipt = { name: f.name, hash }; drawBill();
  };
  $('#sample').onclick = () => { d.receipt = { name: 'sample-bill.jpg', hash: 'sample-' + V.id }; drawBill(); };
  $('#reuse').onclick = () => { d.receipt = { name: 'old-bill.jpg', hash: 'old-bill-reused' }; drawBill(); };
  $('#calc').onclick = async () => {
    const body = {
      mode: d.mode, billTotal: d.total === '' ? null : d.total, vpa: d.vpa, receipt: d.receipt,
      items: d.items.filter((i) => i.name || i.price).map((i, k) => ({ name: i.name || 'Dish', price: i.price, consumers: d.mode === 'equal' ? [V.me.id] : i.consumers.map((id) => (d.wOpen[d.items.indexOf(i)] ? { id, w: i.w[id] || 1 } : id)) })),
      adjustments: Object.fromEntries(Object.entries(d.adj).filter(([, v]) => Number(v))),
    };
    try { V = await api('POST', `/sessions/${SID}/bill`, body, SID); $('#billErr').textContent = ''; render(); $('#settle').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    catch (err) { $('#billErr').textContent = err.message; }
  };
}

// ---------------- settle ----------------
function renderSettle() {
  const el = $('#settle');
  if (!V.bill) { el.innerHTML = ''; return; }
  const { split, verification } = V.bill;
  const me = V.me.id, host = V.me.isHost;
  const hasAdj = split.perPerson.some((x) => x.adjustmentPaise);
  const st = (id) => V.payments[id]?.status;
  const pill = (s) => ({ owed: '<span class="pill warn">To pay</span>', claimed: '<span class="pill plain">Says paid</span>', confirmed: '<span class="pill ok">Paid</span>' }[s] || '');
  const vt = { verified: ['ok', 'Bill checked'], needs_review: ['warn', 'Bill needs a closer look'], rejected: ['bad', 'Bill didn\'t pass the checks'] }[verification.result];
  el.innerHTML = `
    <div class="panel"><h2>Who pays what</h2>
      <table class="tbl" style="margin-top:12px"><thead><tr><th>Person</th><th class="n hide-s">Food</th><th class="n hide-s">Tax</th>${hasAdj ? '<th class="n hide-s">Adjusted</th>' : ''}<th class="n">Pays</th><th class="n"></th></tr></thead><tbody>
      ${split.perPerson.map((p) => { const nm = V.people.find((x) => x.id === p.id)?.name || p.name; return `<tr><td><div class="row" style="flex-wrap:nowrap">${av({ id: p.id, name: nm }, 's')}<div><b>${esc(nm)}</b>${p.lines.length ? `<details><summary class="tiny">${p.lines.length} dish${p.lines.length > 1 ? 'es' : ''}</summary><div class="tiny mute">${p.lines.map((l) => `<div>${esc(l.name)}${l.sharedWith ? ` <span class="faint">(shared by ${l.sharedWith + 1})</span>` : ''}: ${rs2(l.sharePaise)}</div>`).join('')}</div></details>` : ''}</div></div></td><td class="n hide-s">${rs2(p.foodPaise)}</td><td class="n hide-s">${rs2(p.extrasPaise)}</td>${hasAdj ? `<td class="n hide-s">${p.adjustmentPaise ? rs2(p.adjustmentPaise) : ''}</td>` : ''}<td class="n"><b class="num" style="font-size:17px">${rs2(p.totalPaise)}</b></td><td class="n"><div class="act">${pill(st(p.id))}${p.id === me && st(p.id) === 'owed' ? `<button class="btn sm primary" data-upi>Pay by UPI</button><button class="btn sm" data-pay>I've paid</button>` : ''}${host && st(p.id) === 'claimed' ? `<button class="btn sm dark" data-confirm="${esc(p.id)}">Got it</button>` : ''}</div></td></tr>`; }).join('')}
      </tbody><tfoot><tr><td>Total</td><td class="n hide-s">${rs2(split.subtotalPaise)}</td><td class="n hide-s">${rs2(split.extrasPaise)}</td>${hasAdj ? '<td class="hide-s"></td>' : ''}<td class="n">${rs2(split.totalPaise)}</td><td class="n">${split.sumMatches ? '<span class="pill ok">Adds up</span>' : '<span class="pill bad">Doesn\'t add up</span>'}</td></tr></tfoot></table>
      ${split.warnings.map((w) => `<p class="small" style="color:var(--warn)">${esc(w)}</p>`).join('')}
      <p class="tiny faint" style="margin-top:12px">"Pay by UPI" opens your UPI app with the amount filled in. Nobody's money is pulled automatically; the host confirms each payment.</p></div>
    <div class="panel"><div class="verdict"><span class="ic ${vt[0]}">${vt[0] === 'ok' ? '✓' : '!'}</span><h2>${vt[1]}</h2><span class="sim">demo checks</span></div>
      <ul class="checks">${verification.checks.map((c) => `<li><span class="ic ${c.pass ? 'ok' : c.severity === 'warn' ? 'warn' : 'bad'}">${c.pass ? '✓' : '!'}</span><span>${esc(c.label)}<br><span class="small faint">${esc(c.detail)}</span></span></li>`).join('')}</ul></div>
    ${renderRewards(host)}`;
  const pay = el.querySelector('[data-pay]');
  if (pay) pay.onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/pay`, {}, SID); render(); });
  const upi = el.querySelector('[data-upi]');
  if (upi) upi.onclick = guard(async () => { const r = await api('GET', `/sessions/${SID}/upi`, null, SID); location.href = r.link; });
  for (const b of $$('[data-confirm]', el)) b.onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/confirm-payment`, { personId: b.dataset.confirm }, SID); render(); });
  const rel = el.querySelector('#rel');
  if (rel) rel.onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/release-rewards`, {}, SID); render(); });
}

function renderRewards(host) {
  const r = V.rewards;
  if (r) {
    if (!r.eligible) return `<div class="panel"><h2>No group reward this time</h2><p class="mute">${esc(r.reason)}.</p></div>`;
    return `<div class="reward"><div class="row between"><h2>Group reward unlocked</h2><span class="sim" style="color:rgba(255,255,255,.7);border-color:rgba(255,255,255,.3)">demo ledger</span></div><div class="big num">${rs2(r.totalPaise)}</div><p class="faint small">${r.percent}% of what each person ate, credited as Dine Cash.</p>
      <table style="margin-top:12px"><tbody>${r.perPerson.map((p) => `<tr><td>${esc(V.people.find((x) => x.id === p.id)?.name || p.name)}</td><td style="text-align:right" class="num">${rs2(p.rewardPaise)}${p.capped ? ' <span class="faint tiny">(max)</span>' : ''}</td></tr>`).join('')}</tbody></table>
      <p class="tiny faint" style="margin-top:12px">Dineout can't credit wallets today. This shows what a restaurant-funded group reward would look like.</p></div>`;
  }
  const unpaid = Object.values(V.payments).filter((p) => p.status !== 'confirmed').length;
  const ok = V.bill.verification.result === 'verified';
  return `<div class="panel"><h2>Group reward</h2><p class="mute small">Paid out once the bill passes the checks and everyone has paid.</p>
    <ul class="checks"><li><span class="ic ${ok ? 'ok' : 'todo'}">${ok ? '✓' : ''}</span><span>Bill checked</span></li><li><span class="ic ${unpaid ? 'todo' : 'ok'}">${unpaid ? '' : '✓'}</span><span>Everyone has paid${unpaid ? ` <span class="faint">(${unpaid} to go)</span>` : ''}</span></li></ul>
    ${host ? `<button class="btn primary block" id="rel" style="margin-top:16px;height:50px" ${ok && !unpaid ? '' : 'disabled'}>Release rewards</button>` : ''}</div>`;
}

// ---------------- phone action dock ----------------
function renderDock() {
  const el = $('#dock');
  if (!el) return;
  if (V.stage === 'gather' && dirty) {
    el.innerHTML = `<div class="grow"><b>${rs(draft.budget)}</b> <span class="small mute">${draft.diet ? esc(DIET_LABEL[draft.diet]) : 'Pick what you eat'}</span></div><button class="btn primary" id="dockSave">Save my choices</button>`;
    $('#dockSave').onclick = saveChoices;
  } else if (V.stage === 'gather' && V.me.isHost && V.selected?.feasible && slotState.slotId && V.readyCount === V.people.length) {
    el.innerHTML = `<div class="grow small"><b>${esc(V.selected.venue.name)}</b></div><button class="btn primary" id="dockBook">Book table</button>`;
    $('#dockBook').onclick = bookTable;
  } else if (V.stage === 'gather' && V.me.isHost && V.selected?.feasible) {
    el.innerHTML = `<div class="grow small"><span class="mute">Picked</span><br><b>${esc(V.selected.venue.name)}</b></div><button class="btn primary" id="dockTime">Pick a time</button>`;
    $('#dockTime').onclick = () => $('#book').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (V.stage === 'gather' && V.solution.ranked.length) {
    const top = V.solution.ranked[0];
    el.innerHTML = `<div class="grow small"><span class="mute">Top pick</span><br><b>${esc(top.venue.name)}</b> <span class="mute">${top.compat}% fit</span></div><button class="btn" id="dockSee">See places</button>`;
    $('#dockSee').onclick = () => $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else { el.innerHTML = ''; el.style.display = 'none'; return; }
  el.style.display = '';
}

// ---------------- live connection (optional) ----------------
async function renderLiveBox() {
  const box = $('#liveBox');
  try {
    const s = await api('GET', '/live/status');
    box.innerHTML = s.loggedIn ? '<span class="pill ok">Swiggy connected</span>' : '<button class="btn sm primary" id="lc">Connect Swiggy</button>';
    const b = $('#lc');
    if (b) b.onclick = guard(async () => { const r = await api('POST', '/live/login'); if (r.needsAuth && r.authUrl) location.href = r.authUrl; else renderLiveBox(); });
  } catch { box.textContent = ''; }
}

boot().catch((e) => { app.innerHTML = `<div class="panel empty"><h2>Couldn't start</h2><p>${esc(e.message)}. Is the server running?</p></div>`; });
