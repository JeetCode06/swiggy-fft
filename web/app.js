// Swiggy Group Dine: single-page UI (no framework). All user text goes through esc().
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = (n) => '₹' + Math.round(Number(n)).toLocaleString('en-IN');
const rs2 = (paise) => '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });
const initials = (n) => esc((n || '?').trim().slice(0, 1).toUpperCase());
const app = $('#app');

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
  toastT = setTimeout(() => t.classList.remove('show'), 3200);
}

let config = null;
async function api(method, path, body, sid) {
  const tok = sid && store.get('tok:' + sid);
  const r = await fetch('/api' + path, { method, headers: { 'content-type': 'application/json', ...(tok ? { 'x-token': tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(j.error || `Request failed (${r.status})`);
    e.status = r.status;
    throw e;
  }
  return j;
}
const guard = (fn) => async (...a) => {
  try { return await fn(...a); } catch (e) { toast(e.message); }
};

// ---------------- routing ----------------
async function boot() {
  config = await api('GET', '/config');
  $('#modeTag').textContent = config.mode === 'live' ? 'live Dineout' : 'demo data';
  if (config.mode === 'live') renderLiveBox();
  const m = location.pathname.match(/^\/(?:s|join)\/([a-f0-9]+)/);
  if (m) return session(m[1]);
  landing();
}

function landing() {
  app.innerHTML = `
    <h1>Dinner for everyone, decided in two minutes.</h1>
    <p class="mute">Start a session, share the link, and everyone enters their own budget, diet and cravings. Group Dine finds the restaurant that works for all of you, shows what each person can order, and splits the bill fairly afterwards.</p>
    <div class="card">
      <label for="hn">Your name</label><input id="hn" type="text" maxlength="30" autocomplete="given-name">
      <label for="ht">What's the plan?</label><input id="ht" type="text" maxlength="60" value="Friday dinner">
      <p><button class="primary" id="go">Start a session</button></p>
    </div>
    <p class="small mute">${config.mode === 'live' ? 'Connected mode: real Dineout venues, estimated spend.' : 'Demo mode: six fictional venues with full menus, so dish-level matching works. Real Dineout returns venue-level data only.'}</p>`;
  $('#go').onclick = guard(async () => {
    const r = await api('POST', '/sessions', { hostName: $('#hn').value, title: $('#ht').value });
    store.set('tok:' + r.sessionId, r.me.token);
    location.href = '/s/' + r.sessionId;
  });
}

// ---------------- session ----------------
let SID, V = null, es = null, mountedStage = null, pending = null;

async function session(sid) {
  SID = sid;
  if (!store.get('tok:' + sid)) return joinScreen();
  try { V = await api('GET', `/sessions/${sid}`, null, sid); } catch (e) { app.innerHTML = `<div class="card"><h2>Session not found</h2><p class="mute">${esc(e.message)}</p><a href="/">Start a new one</a></div>`; return; }
  if (!V.me) { store.set('tok:' + sid, ''); return joinScreen(); }
  buildShell();
  render();
  es = new EventSource(`/api/sessions/${sid}/events`);
  es.onmessage = async () => { V = await api('GET', `/sessions/${sid}`, null, sid); render(); };
}

function joinScreen() {
  app.innerHTML = `<h1>You're invited to dinner</h1><p class="mute">Add your name, then tell the group what you can eat and spend. Nobody sees your exact budget; the app only uses it to find places that work for everyone.</p>
  <div class="card"><label for="jn">Your name</label><input id="jn" type="text" maxlength="30" autocomplete="given-name"><p><button class="primary" id="jb">Join</button></p></div>`;
  $('#jb').onclick = guard(async () => {
    const r = await api('POST', `/sessions/${SID}/join`, { name: $('#jn').value });
    store.set('tok:' + SID, r.me.token);
    session(SID);
  });
}

function buildShell() {
  app.innerHTML = `
    <div id="steps"></div>
    <h1 id="title"></h1>
    <div id="share" class="card"></div>
    <div id="members" class="card"></div>
    <div id="prefs" class="card"></div>
    <div id="swbox"></div>
    <div id="results"></div>
    <div id="book"></div>
    <div id="bill"></div>
    <div id="settle"></div>`;
  mountedStage = null;
}

function render() {
  $('#title').textContent = V.title;
  renderSteps();
  renderShare();
  renderMembers();
  if (!$('#prefs').dataset.mounted) mountPrefs();
  $('#prefs').style.display = V.stage === 'gather' ? '' : 'none';
  renderSwitch();
  renderResults();
  renderBook();
  renderBill();
  renderSettle();
}

function renderSteps() {
  const order = ['gather', 'booked', 'billed', 'settled'];
  const names = { gather: '1 Choose', booked: '2 Booked', billed: '3 Split', settled: '4 Rewards' };
  const at = order.indexOf(V.stage);
  $('#steps').innerHTML = `<div class="steps">${order.map((k, i) => `<span class="${i === at ? 'on' : i < at ? 'done' : ''}">${i < at ? '✓ ' : ''}${names[k]}</span>`).join('')}</div>`;
}

function renderShare() {
  const el = $('#share');
  if (V.stage !== 'gather') { el.style.display = 'none'; return; }
  el.style.display = '';
  const link = `${location.origin}/join/${V.id}`;
  if (el.dataset.link === link) return;
  el.dataset.link = link;
  el.innerHTML = `<h2>Invite the group</h2><div class="share"><img alt="QR code for the invite link" src="/api/qr?text=${encodeURIComponent(link)}"><div class="grow"><div class="linkbox" id="lk">${esc(link)}</div><p class="row"><button id="cp" class="sm">Copy link</button>${navigator.share ? '<button id="sh" class="sm">Share…</button>' : ''}</p><p class="small mute">On the same Wi-Fi, replace <b>localhost</b> with this computer's IP address so phones can open it.</p></div></div>`;
  $('#cp').onclick = async () => { try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch { toast('Select and copy the link'); } };
  if ($('#sh')) $('#sh').onclick = () => navigator.share({ title: V.title, url: link }).catch(() => {});
}

function renderMembers() {
  const rdy = (p) => p.budget && p.diet;
  $('#members').innerHTML = `<div class="row between"><h2>Who's in (${V.people.length})</h2><span class="small mute">${V.readyCount} of ${V.people.length} have set their choices</span></div>` +
    V.people.map((p) => `<div class="person"><span class="avatar">${initials(p.name)}</span><span class="grow">${esc(p.name)}${p.isHost ? ' <span class="pill mute">host</span>' : ''}${p.id === V.me.id ? ' <span class="pill mute">you</span>' : ''}</span>${rdy(p) ? '<span class="pill ok">ready</span>' : '<span class="pill warn">waiting</span>'}</div>`).join('');
}

// ---------------- my preferences ----------------
let draft = { budget: 300, diet: null, cuisines: [], cravings: [], wants: [] };
function mountPrefs() {
  const el = $('#prefs');
  el.dataset.mounted = '1';
  const mine = V.people.find((p) => p.id === V.me.id);
  if (mine?.budget) draft = { budget: mine.budget, diet: mine.diet, cuisines: mine.cuisines || [], cravings: mine.cravings || [], wants: mine.wants || [] };
  el.innerHTML = `
    <h2>Your choices</h2>
    <label for="txt">Tell us in your own words <span class="mute">(optional)</span></label>
    <div class="row"><input id="txt" type="text" class="grow" maxlength="200" placeholder="e.g. veg, spicy, under 250, paneer butter masala" list="dishes"><button id="fill" class="sm">Fill in for me</button></div>
    <datalist id="dishes">${config.dishNames.map((d) => `<option value="${esc(d)}">`).join('')}</datalist>
    <p class="small mute" id="parseNote"></p>
    <label for="bud">Budget per person: <b id="budv"></b> <span class="mute">(including tax)</span></label>
    <input id="bud" type="range" min="80" max="1500" step="10">
    <label>Diet <span class="mute">(always respected)</span></label>
    <div class="chips" id="diets">${Object.entries(config.diets).map(([k, v]) => `<button class="chip" data-k="${k}" aria-pressed="false">${esc(v)}</button>`).join('')}</div>
    <label>Cuisines you'd enjoy <span class="mute">(a preference, not a rule)</span></label>
    <div class="chips" id="cuis">${config.cuisines.map((c) => `<button class="chip" data-k="${esc(c)}" aria-pressed="false">${esc(c)}</button>`).join('')}</div>
    <label>Cravings</label>
    <div class="chips" id="cravs">${config.cravings.map((c) => `<button class="chip" data-k="${esc(c)}" aria-pressed="false">${esc(c)}</button>`).join('')}</div>
    <label for="want">Something specific? <span class="mute">(dish name, press Enter to add)</span></label>
    <input id="want" type="text" maxlength="60" list="dishes" placeholder="e.g. Chicken Biryani">
    <div class="chips" id="wants" style="margin-top:6px"></div>
    <p class="row"><button class="primary" id="save">Save my choices</button><span class="small mute" id="saveNote"></span></p>`;
  const sync = () => {
    $('#budv').textContent = rs(draft.budget);
    $('#bud').value = draft.budget;
    for (const b of el.querySelectorAll('#diets .chip')) b.setAttribute('aria-pressed', String(b.dataset.k === draft.diet));
    for (const b of el.querySelectorAll('#cuis .chip')) b.setAttribute('aria-pressed', String(draft.cuisines.includes(b.dataset.k)));
    for (const b of el.querySelectorAll('#cravs .chip')) b.setAttribute('aria-pressed', String(draft.cravings.includes(b.dataset.k)));
    $('#wants').innerHTML = draft.wants.map((w, i) => `<button class="chip on" data-i="${i}" title="Remove">${esc(w)} ✕</button>`).join('');
    for (const b of el.querySelectorAll('#wants .chip')) b.onclick = () => { draft.wants.splice(Number(b.dataset.i), 1); sync(); };
  };
  $('#bud').oninput = (e) => { draft.budget = Number(e.target.value); $('#budv').textContent = rs(draft.budget); };
  $('#diets').onclick = (e) => { const b = e.target.closest('.chip'); if (b) { draft.diet = b.dataset.k; sync(); } };
  const toggle = (arr) => (e) => { const b = e.target.closest('.chip'); if (!b) return; const i = draft[arr].indexOf(b.dataset.k); i >= 0 ? draft[arr].splice(i, 1) : draft[arr].push(b.dataset.k); sync(); };
  $('#cuis').onclick = toggle('cuisines');
  $('#cravs').onclick = toggle('cravings');
  $('#want').onkeydown = (e) => { if (e.key === 'Enter') { const v = e.target.value.trim(); if (v && !draft.wants.includes(v)) draft.wants.push(v); e.target.value = ''; sync(); } };
  $('#fill').onclick = guard(async () => {
    const r = await api('POST', '/parse', { text: $('#txt').value });
    if (r.budget) draft.budget = Math.min(1500, Math.max(80, r.budget));
    if (r.diet) draft.diet = r.diet;
    draft.cuisines = [...new Set([...draft.cuisines, ...r.cuisines])];
    draft.cravings = [...new Set([...draft.cravings, ...r.cravings])];
    draft.wants = [...new Set([...draft.wants, ...r.wants])];
    $('#parseNote').textContent = `Filled from your text${r.via === 'claude' ? ' (AI)' : ''}. Check the chips, then save.`;
    sync();
  });
  $('#save').onclick = guard(async () => {
    if (!draft.diet) { toast('Pick a diet option (choose "Non-vegetarian" if you eat anything)'); return; }
    V = await api('PUT', `/sessions/${SID}/me`, { budget: draft.budget, diet: draft.diet, cuisines: draft.cuisines, cravings: draft.cravings, wants: draft.wants }, SID);
    $('#saveNote').textContent = 'Saved. Everyone sees the updated result.';
    render();
  });
  sync();
}

// ---------------- results ----------------
function renderSwitch() {
  const sw = V.switch;
  const el = $('#swbox');
  if (!sw || V.stage !== 'gather') { el.innerHTML = ''; return; }
  const cls = sw.status === 'infeasible' ? 'bad' : sw.status === 'better_alternative' ? 'warn' : 'ok';
  const icon = cls === 'bad' ? '⚠️' : cls === 'warn' ? '🔀' : '✅';
  const changes = (sw.changes || []).map((c) => `<li><b>${esc(c.name)}</b>: ${esc(c.from)} (${rs(c.costFrom)}) → ${esc(c.to)} (${rs(c.costTo)})</li>`).join('');
  const blockers = (sw.blockers || []).map((b) => `<li><b>${esc(b.name)}</b>: ${esc(b.reason)}</li>`).join('');
  el.innerHTML = `<div class="banner ${cls}" role="status"><b>${icon} ${esc(sw.changedBy || 'Someone')} updated their choices.</b> ${esc(sw.headline)}${changes ? `<ul class="plain">${changes}</ul>` : ''}${blockers ? `<ul class="plain">${blockers}</ul>` : ''}${sw.alternative && sw.status !== 'still_feasible' ? `<p>${V.me.isHost ? `<button class="sm" data-pick="${esc(sw.alternative.id)}">Switch to ${esc(sw.alternative.name)}</button>` : ''}</p>` : ''}</div>`;
  const b = el.querySelector('[data-pick]');
  if (b) b.onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/select`, { venueId: b.dataset.pick }, SID); render(); });
}

const prefLine = (pp) => [
  ...pp.satisfied.map((p) => `<span class="pill ok">✓ ${esc(p.label)}</span>`),
  ...pp.missed.map((p) => `<span class="pill warn">✗ ${esc(p.label)}</span>`),
].join(' ');

function venueCard(r, rank) {
  const v = r.venue, isSel = V.selectedVenueId === v.id;
  const o = r.offer;
  return `<div class="venue ${isSel ? 'sel' : rank === 0 ? 'best' : ''}" data-v="${esc(v.id)}">
    <div class="row between"><div class="grow"><h3>${esc(v.name)}${v.source === 'fixture' ? '<span class="sim">demo menu</span>' : ''}</h3>
      <div class="small mute">${esc((v.cuisines || []).join(', '))} · ${esc(v.area || '')} ${v.distance ? '· ' + esc(v.distance) : ''} ${v.rating ? '· ★ ' + v.rating : ''}</div></div>
      <div style="text-align:right"><div class="score">${r.compat}%</div><div class="small mute">group fit</div></div></div>
    <div class="bar" style="margin:8px 0"><i style="width:${r.compat}%"></i></div>
    ${rank === 0 && !isSel ? '<span class="pill ok">Best fit</span> ' : ''}${isSel ? '<span class="pill ok">Selected</span> ' : ''}
    ${o ? (o.eligible ? `<span class="pill ok">${esc(o.label)}: about ${rs(o.estReward)} back</span>` : `<span class="pill warn">${esc(o.label)}: needs ${[o.needGuests ? o.needGuests + ' more guest' + (o.needGuests > 1 ? 's' : '') : '', o.needSpend ? rs(o.needSpend) + ' more spend' : ''].filter(Boolean).join(' + ')}</span>`) : ''}
    <ul class="plain small" style="margin-top:8px">${r.why.map((w) => `<li>• ${esc(w)}</li>`).join('')}</ul>
    <details><summary class="small"><b>What each person could order</b></summary>
      <table><thead><tr><th>Person</th><th>Meal</th><th class="n">Est. cost</th></tr></thead><tbody>
      ${r.perPerson.map((pp) => `<tr><td>${esc(pp.name)}${pp.dietUnverified ? ' <span class="pill warn" title="No menu data for this venue">diet unverified</span>' : ''}</td><td>${pp.meal.items.map((i) => esc(i.name)).join(' + ')}<div style="margin-top:3px">${prefLine(pp)}</div></td><td class="n">${rs(pp.cost)}<div class="small mute">of ${rs(pp.budget)}</div></td></tr>`).join('')}
      </tbody></table></details>
    ${V.me.isHost && V.stage === 'gather' ? `<p><button class="${isSel ? '' : 'primary'} sm" data-select="${esc(v.id)}">${isSel ? 'Selected ✓' : 'Choose this place'}</button></p>` : ''}
  </div>`;
}

function renderResults() {
  const el = $('#results');
  if (V.stage !== 'gather') { el.innerHTML = ''; return; }
  const { ranked, rejected } = V.solution;
  let html = '';
  if (V.readyCount === 0) {
    html = `<div class="card"><h2>Recommendations</h2><p class="mute">Set your choices above. As soon as one person has, places start to appear, and they update live as friends join.</p></div>`;
  } else {
    html = `<div class="row between"><h2 style="margin-top:18px">Where to eat (${ranked.length} work for everyone)</h2></div>`;
    if (V.readyCount < V.people.length) html += `<div class="banner warn small">${V.people.length - V.readyCount} friend(s) haven't set their choices yet. Results are for the ${V.readyCount} who have.</div>`;
    html += ranked.length ? ranked.map(venueCard).map((h, i) => h).join('') : '<div class="banner bad">No venue satisfies everyone\'s budget and diet. See why below, then adjust a budget.</div>';
    if (rejected.length) {
      html += `<details class="card"><summary><b>${rejected.length} place(s) ruled out</b> <span class="small mute">and exactly why</span></summary>${rejected.map((r) => `<div style="margin-top:10px"><b>${esc(r.venue.name)}</b><ul class="plain small">${r.blockers.map((b) => `<li>• <b>${esc(b.name)}</b>: ${esc(b.reason)}</li>`).join('')}</ul></div>`).join('')}</details>`;
    }
    if (config.mode === 'live' && V.me.isHost) html += `<div class="card"><h3>Add real Dineout venues</h3><div class="row"><input id="lq" type="text" class="grow" placeholder="e.g. biryani" maxlength="60"><button id="lsearch">Search Dineout</button></div><p class="small mute">Live venues use estimated spend from cost for two; diet fit can't be verified without a menu.</p></div>`;
  }
  el.innerHTML = html;
  for (const b of el.querySelectorAll('[data-select]')) b.onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/select`, { venueId: b.dataset.select }, SID); render(); });
  if ($('#lsearch')) $('#lsearch').onclick = guard(async () => { const r = await api('POST', `/sessions/${SID}/live-venues`, { query: $('#lq').value }, SID); toast(`Added ${r.added} venues`); });
}

// ---------------- booking ----------------
let slotState = { date: null, slots: null, slotId: null, venueId: null };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const addDays = (d, n) => new Date(new Date(d + 'T00:00:00+05:30').getTime() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

function renderBook() {
  const el = $('#book');
  if (V.stage === 'gather') {
    if (!V.me.isHost || !V.selected || !V.selected.feasible) { el.innerHTML = ''; return; }
    const v = V.selected.venue;
    if (slotState.venueId !== v.id) slotState = { date: today(), slots: null, slotId: null, venueId: v.id };
    const allReady = V.readyCount === V.people.length;
    el.innerHTML = `<div class="card"><h2>Book a table at ${esc(v.name)}</h2>
      <div class="row"><label for="dt" style="margin:0">Date</label><select id="dt">${[0, 1, 2, 3, 4, 5, 6].map((n) => { const d = addDays(today(), n); return `<option value="${d}" ${d === slotState.date ? 'selected' : ''}>${new Date(d + 'T12:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</option>`; }).join('')}</select><span class="small mute">${V.people.length} guests</span></div>
      <div class="chips" id="slots" style="margin:10px 0">${slotState.slots ? slotState.slots.map((s) => `<button class="chip ${s.slotId === slotState.slotId ? 'on' : ''}" data-s="${s.slotId}" ${s.availableInventory <= 0 ? 'disabled' : ''}>${esc(s.displayTime)}${s.availableInventory <= 0 ? ' (full)' : ''}</button>`).join('') : '<span class="mute small">Loading slots…</span>'}</div>
      ${allReady ? '' : `<div class="banner warn small">Waiting for ${V.people.length - V.readyCount} friend(s) to set choices. Booking opens when everyone is ready.</div>`}
      <p class="row"><button class="primary" id="bk" ${slotState.slotId && allReady ? '' : 'disabled'}>Confirm booking for ${V.people.length}</button>${config.mode === 'fixture' ? '<span class="sim">simulated — no real booking is made</span>' : ''}</p></div>`;
    $('#dt').onchange = (e) => { slotState.date = e.target.value; slotState.slots = null; slotState.slotId = null; loadSlots(); renderBook(); };
    $('#slots').onclick = (e) => { const b = e.target.closest('[data-s]'); if (b) { slotState.slotId = Number(b.dataset.s); renderBook(); } };
    $('#bk').onclick = guard(async () => {
      V = await api('POST', `/sessions/${SID}/book`, { confirm: true, slotId: slotState.slotId, date: slotState.date }, SID);
      render();
    });
    if (!slotState.slots) loadSlots();
    return;
  }
  const b = V.booking;
  el.innerHTML = `<div class="banner ok"><b>🎉 Table booked at ${esc(b.venueName)}</b><br>${b.dateStr ? esc(new Date(b.dateStr + 'T12:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })) + ' · ' + esc(b.displayTime) + ' · ' : ''}${b.guests} guests · ref ${esc(b.orderId || '—')}${b.mode === 'simulated' ? '<span class="sim">simulated</span>' : ''}</div>`;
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
const peopleOf = () => V.people;
function prefillBill() {
  const sel = V.selected;
  const items = [];
  if (sel?.feasible) {
    for (const pp of sel.perPerson) for (const it of pp.meal.items) {
      const ex = items.find((x) => x.name === it.name && !x.custom);
      if (ex) ex.consumers.push(pp.personId); else items.push({ name: it.name, price: it.price, consumers: [pp.personId], w: {} });
    }
  }
  return { items: items.length ? items : [{ name: '', price: '', consumers: [], w: {} }], total: '', mode: 'items', adj: {}, vpa: '', receipt: null, wOpen: {} };
}

function renderBill() {
  const el = $('#bill');
  if (V.stage === 'gather') { el.innerHTML = ''; el.dataset.mounted = ''; return; }
  if (!V.me.isHost) { el.innerHTML = V.bill ? '' : '<div class="card"><h2>Bill</h2><p class="mute">The host will add the bill after dinner. You\'ll see your share here.</p></div>'; return; }
  if (el.dataset.mounted) return;
  if (V.stage !== 'booked' && !V.bill) return;
  el.dataset.mounted = '1';
  billDraft ??= prefillBill();
  drawBill();
}

function drawBill() {
  const el = $('#bill'), d = billDraft, ppl = peopleOf();
  const sub = d.items.reduce((t, i) => t + (Number(i.price) || 0), 0);
  const locked = V.rewards?.released;
  el.innerHTML = `<div class="card"><h2>Split the bill</h2>
    <p class="small mute">Add what was ordered and tap who had it. Shared dishes are divided between the people you tick. Taxes and charges are split in proportion to each person's food.</p>
    <div class="chips" style="margin-bottom:8px"><button class="chip ${d.mode === 'items' ? 'on' : ''}" data-mode="items">By what each person had</button><button class="chip ${d.mode === 'equal' ? 'on' : ''}" data-mode="equal">Split equally</button></div>
    ${d.items.map((it, k) => `<div class="itemrow" data-k="${k}"><div class="row"><input type="text" class="grow" data-f="name" placeholder="Dish" value="${esc(it.name)}" maxlength="60" aria-label="Dish name"><input type="number" data-f="price" style="width:110px" placeholder="₹ price" min="0" step="0.01" value="${esc(it.price)}" aria-label="Price in rupees"><button class="sm ghost" data-rm="${k}" aria-label="Remove item">✕</button></div>
      ${d.mode === 'items' ? `<div class="chips">${ppl.map((p) => `<button class="chip ${it.consumers.includes(p.id) ? 'on' : ''}" data-c="${esc(p.id)}">${esc(p.name)}${it.consumers.includes(p.id) && d.wOpen[k] ? ` <input type="number" data-w="${esc(p.id)}" value="${it.w[p.id] || 1}" min="0.5" step="0.5" style="width:46px;padding:0 4px">` : ''}</button>`).join('')}</div>${it.consumers.length > 1 ? `<button class="sm ghost" data-wt="${k}">${d.wOpen[k] ? 'Equal shares' : 'Unequal shares…'}</button>` : ''}` : ''}</div>`).join('')}
    <p><button class="sm" id="addI">+ Add item</button></p>
    <div class="row"><div class="grow"><label for="tot">Bill total printed on the bill (₹)</label><input id="tot" type="number" min="0" step="0.01" value="${esc(d.total)}" placeholder="${(sub * (1 + V.taxRate)).toFixed(2)} (items + ${Math.round(V.taxRate * 100)}% tax)"></div>
      <div class="grow"><label for="vpa">Your UPI ID (so friends can pay you)</label><input id="vpa" type="text" value="${esc(d.vpa)}" placeholder="name@bank" maxlength="60"></div></div>
    <details style="margin-top:10px"><summary class="small"><b>Manual adjustments</b> (must net to ₹0)</summary>${ppl.map((p) => `<div class="row" style="margin-top:6px"><span class="grow">${esc(p.name)}</span><input type="number" data-a="${esc(p.id)}" style="width:110px" step="0.01" value="${esc(d.adj[p.id] || '')}" placeholder="± ₹"></div>`).join('')}</details>
    <label>Photo of the bill <span class="mute">(used for verification)</span></label>
    <div class="row"><input type="file" id="rc" accept="image/*,application/pdf"><button class="sm" id="sample">Use sample bill</button><button class="sm" id="reuse" title="Demo: submit a bill image that was already used">Reuse an old bill</button></div>
    <p class="small mute">${d.receipt ? '📎 ' + esc(d.receipt.name) : 'No image yet'}</p>
    <p class="row"><button class="primary" id="calc" ${locked ? 'disabled' : ''}>Calculate split & verify bill</button><span class="small mute" id="billErr"></span></p></div>`;
  const q = (s) => el.querySelectorAll(s);
  for (const b of q('[data-mode]')) b.onclick = () => { d.mode = b.dataset.mode; drawBill(); };
  for (const row of q('.itemrow')) {
    const k = Number(row.dataset.k), it = d.items[k];
    row.querySelector('[data-f=name]').oninput = (e) => (it.name = e.target.value);
    row.querySelector('[data-f=price]').oninput = (e) => (it.price = e.target.value);
    row.querySelector('[data-rm]').onclick = () => { d.items.splice(k, 1); if (!d.items.length) d.items.push({ name: '', price: '', consumers: [], w: {} }); drawBill(); };
    for (const c of row.querySelectorAll('[data-c]')) c.onclick = (e) => { if (e.target.closest('[data-w]')) return; const id = c.dataset.c, i = it.consumers.indexOf(id); i >= 0 ? it.consumers.splice(i, 1) : it.consumers.push(id); drawBill(); };
    for (const w of row.querySelectorAll('[data-w]')) w.oninput = (e) => (it.w[w.dataset.w] = Number(e.target.value) || 1);
    const wt = row.querySelector('[data-wt]');
    if (wt) wt.onclick = () => { d.wOpen[k] = !d.wOpen[k]; drawBill(); };
  }
  $('#addI').onclick = () => { d.items.push({ name: '', price: '', consumers: [], w: {} }); drawBill(); };
  $('#tot').oninput = (e) => (d.total = e.target.value);
  $('#vpa').oninput = (e) => (d.vpa = e.target.value);
  for (const a of q('[data-a]')) a.oninput = () => (d.adj[a.dataset.a] = a.value);
  $('#rc').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const buf = await f.arrayBuffer();
    let hash;
    try { hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((x) => x.toString(16).padStart(2, '0')).join(''); } catch { hash = `${f.name}-${f.size}`; }
    d.receipt = { name: f.name, hash }; drawBill();
  };
  $('#sample').onclick = () => { d.receipt = { name: 'sample-bill.jpg', hash: 'sample-' + V.id }; drawBill(); };
  $('#reuse').onclick = () => { d.receipt = { name: 'old-bill.jpg', hash: 'old-bill-reused' }; drawBill(); };
  $('#calc').onclick = async () => {
    const body = {
      mode: d.mode, billTotal: d.total === '' ? null : d.total, vpa: d.vpa, receipt: d.receipt,
      items: d.items.filter((i) => i.name || i.price).map((i) => ({ name: i.name || 'Item', price: i.price, consumers: d.mode === 'equal' ? [V.me.id] : i.consumers.map((id) => (d.wOpen[d.items.indexOf(i)] ? { id, w: i.w[id] || 1 } : id)) })),
      adjustments: Object.fromEntries(Object.entries(d.adj).filter(([, v]) => Number(v))),
    };
    try { V = await api('POST', `/sessions/${SID}/bill`, body, SID); $('#billErr').textContent = ''; render(); }
    catch (err) { $('#billErr').textContent = err.message; toast(err.message); }
  };
}

// ---------------- settle ----------------
function renderSettle() {
  const el = $('#settle');
  if (!V.bill) { el.innerHTML = ''; return; }
  const { split, verification } = V.bill;
  const me = V.me.id, host = V.me.isHost;
  const vcls = { verified: 'ok', needs_review: 'warn', rejected: 'bad' }[verification.result];
  const vtxt = { verified: 'Bill verified', needs_review: 'Needs a manual look', rejected: 'Bill rejected' }[verification.result];
  const status = (id) => V.payments[id]?.status;
  const pill = (s) => ({ owed: '<span class="pill warn">owes</span>', claimed: '<span class="pill warn">says paid</span>', confirmed: '<span class="pill ok">paid</span>' }[s] || '');
  el.innerHTML = `
    <div class="card"><h2>Who pays what</h2>
      <table><thead><tr><th>Person</th><th class="n">Food</th><th class="n">Tax & charges</th>${Object.values(V.bill.split.perPerson).some((p) => p.adjustmentPaise) ? '<th class="n">Adj.</th>' : ''}<th class="n">Pays</th><th></th></tr></thead><tbody>
      ${split.perPerson.map((p) => { const nm = V.people.find((x) => x.id === p.id)?.name || p.name; return `<tr><td>${esc(nm)}${p.lines.length ? `<details><summary class="small mute">${p.lines.length} item(s)</summary><ul class="plain small">${p.lines.map((l) => `<li>${esc(l.name)} ${l.sharedWith ? `<span class="mute">(shared with ${l.sharedWith})</span>` : ''} ${rs2(l.sharePaise)}</li>`).join('')}</ul></details>` : ''}</td><td class="n">${rs2(p.foodPaise)}</td><td class="n">${rs2(p.extrasPaise)}</td>${split.perPerson.some((x) => x.adjustmentPaise) ? `<td class="n">${p.adjustmentPaise ? rs2(p.adjustmentPaise) : ''}</td>` : ''}<td class="n"><b>${rs2(p.totalPaise)}</b></td><td>${pill(status(p.id))}${p.id === me && status(p.id) === 'owed' ? ` <button class="sm primary" data-pay>I've paid</button> <button class="sm" data-upi>Pay by UPI</button>` : ''}${host && status(p.id) === 'claimed' ? ` <button class="sm" data-confirm="${esc(p.id)}">Confirm</button>` : ''}</td></tr>`; }).join('')}
      <tr><td><b>Total</b></td><td class="n">${rs2(split.subtotalPaise)}</td><td class="n">${rs2(split.extrasPaise)}</td>${split.perPerson.some((x) => x.adjustmentPaise) ? '<td></td>' : ''}<td class="n"><b>${rs2(split.totalPaise)}</b></td><td>${split.sumMatches ? '<span class="pill ok">adds up</span>' : '<span class="pill bad">mismatch</span>'}</td></tr></tbody></table>
      ${split.warnings.map((w) => `<p class="small mute">⚠ ${esc(w)}</p>`).join('')}
      <p class="small mute">The UPI button opens a normal pay link in your UPI app. The app never pulls money from anyone. Payment status here is self-reported and confirmed by the host.</p></div>
    <div class="banner ${vcls}"><b>${vtxt}</b> <span class="sim">simulated checks</span><ul class="plain small">${verification.checks.map((c) => `<li>${c.pass ? '✅' : c.severity === 'warn' ? '⚠️' : '❌'} ${esc(c.label)}: <span class="mute">${esc(c.detail)}</span></li>`).join('')}</ul><p class="small mute">${esc(verification.note)}</p></div>
    ${renderRewards(host)}`;
  const pay = el.querySelector('[data-pay]');
  if (pay) pay.onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/pay`, {}, SID); render(); });
  const upi = el.querySelector('[data-upi]');
  if (upi) upi.onclick = guard(async () => { const r = await api('GET', `/sessions/${SID}/upi`, null, SID); location.href = r.link; });
  for (const b of el.querySelectorAll('[data-confirm]')) b.onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/confirm-payment`, { personId: b.dataset.confirm }, SID); render(); });
  const rel = el.querySelector('#rel');
  if (rel) rel.onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/release-rewards`, {}, SID); render(); });
}

function renderRewards(host) {
  const r = V.rewards;
  if (r) {
    if (!r.eligible) return `<div class="card"><h2>Group reward</h2><p>No reward this time: ${esc(r.reason)}.</p></div>`;
    return `<div class="card"><h2>🎁 Group reward <span class="sim">simulated ledger</span></h2><p>${r.percent}% of what each person ate, credited as Dine Cash. Total ${rs2(r.totalPaise)}.</p>
      <table><tbody>${r.perPerson.map((p) => `<tr><td>${esc(V.people.find((x) => x.id === p.id)?.name || p.name)}</td><td class="n">${rs2(p.rewardPaise)}${p.capped ? ' <span class="pill mute">capped</span>' : ''}</td></tr>`).join('')}</tbody></table>
      <p class="small mute">Not a Swiggy feature today: Dineout tools can't create wallet credit. This is the ledger a restaurant-funded group reward would need.</p></div>`;
  }
  const unpaid = Object.values(V.payments).filter((p) => p.status !== 'confirmed').length;
  const ok = V.bill.verification.result === 'verified';
  return `<div class="card"><h2>Group reward</h2><p class="mute">Released once the bill is verified and everyone has paid.</p>
    <ul class="plain small"><li>${ok ? '✅' : '⬜'} Bill verified</li><li>${unpaid ? '⬜' : '✅'} All payments confirmed ${unpaid ? `(${unpaid} pending)` : ''}</li></ul>
    ${host ? `<button class="primary" id="rel" ${ok && !unpaid ? '' : 'disabled'}>Release rewards</button>` : ''}</div>`;
}

// ---------------- live connection (optional) ----------------
async function renderLiveBox() {
  const box = $('#liveBox');
  try {
    const s = await api('GET', '/live/status');
    box.innerHTML = s.loggedIn ? '<span class="pill ok">Swiggy connected</span>' : '<button class="sm primary" id="lc">Connect Swiggy</button>';
    const b = $('#lc');
    if (b) b.onclick = guard(async () => {
      try { const r = await api('POST', '/live/login'); if (r.needsAuth && r.authUrl) location.href = r.authUrl; else renderLiveBox(); }
      catch (e) { toast(e.message); }
    });
  } catch { box.textContent = ''; }
}

boot().catch((e) => { app.innerHTML = `<div class="card"><h2>Couldn't start</h2><p>${esc(e.message)}</p></div>`; });
