// Group Dine UI (no framework). All user-supplied text goes through esc().
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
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
  if (location.pathname === '/history') return historyPage();
  landing();
}

// ---------------- student verification ----------------
// Simulated: production would use Swiggy's own student verification. The demo shows the one-time
// code on screen instead of emailing it. A verified browser remembers its token for the next group.
function verifyBlock(el, onReady) {
  const saved = (() => { try { return JSON.parse(store.get('student') || 'null'); } catch { return null; } })();
  const draw = (state) => {
    if (state.verified) {
      el.innerHTML = `<div class="verified"><span class="ic ok" aria-hidden="true">✓</span><div class="grow"><b>Verified student</b><div class="tiny mute">${esc(state.masked)}, ${esc(state.institution)}</div></div><button class="btn ghost sm" id="vReset">Use another email</button></div>`;
      $('#vReset', el).onclick = () => { store.set('student', ''); draw({}); onReady(null); };
      onReady(state.studentToken, state);
      return;
    }
    el.innerHTML = `<label class="f" for="vEmail" style="margin-top:0">College email <span class="faint">(students only)</span></label>
      <div class="row" style="flex-wrap:nowrap"><input id="vEmail" type="email" inputmode="email" autocomplete="email" placeholder="b250485cs@nitc.ac.in" value="${esc(state.email || '')}"><button class="btn sm" id="vSend" style="height:46px;white-space:nowrap">${state.challengeId ? 'Resend' : 'Send code'}</button></div>
      ${state.challengeId ? `<label class="f" for="vCode">Code sent to your college email</label><div class="row" style="flex-wrap:nowrap"><input id="vCode" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code"><button class="btn sm primary" id="vOk" style="height:46px">Verify</button></div><p class="tiny" style="color:var(--warn);margin-top:6px">Demo: your code is <b>${esc(state.demoCode)}</b>. The real app would email it.</p>` : '<p class="tiny faint" style="margin-top:6px">Every member verifies once. Verified student tables unlock the student group reward.</p>'}
      <p class="small" id="vErr" style="color:var(--bad)"></p>`;
    onReady(null);
    $('#vSend', el).onclick = async () => {
      try { const r = await api('POST', '/verify/start', { email: $('#vEmail', el).value }); draw({ ...r, email: $('#vEmail', el).value }); $('#vCode', el)?.focus(); }
      catch (e) { $('#vErr', el).textContent = e.message; }
    };
    $('#vEmail', el).onkeydown = (e) => { if (e.key === 'Enter') $('#vSend', el).click(); };
    if ($('#vOk', el)) {
      const ok = async () => {
        try { const r = await api('POST', '/verify/confirm', { challengeId: state.challengeId, code: $('#vCode', el).value }); const v = { verified: true, ...r }; store.set('student', JSON.stringify(v)); draw(v); }
        catch (e) { $('#vErr', el).textContent = e.message; }
      };
      $('#vOk', el).onclick = ok;
      $('#vCode', el).onkeydown = (e) => { if (e.key === 'Enter') ok(); };
    }
  };
  draw(saved?.studentToken ? { verified: true, ...saved } : {});
}
/** "You'll appear as Satrajit" (from the college email), with a Change link. Falls back to a name box. */
function nameField(el, guess, id) {
  let editing = !guess, value = guess || '';
  const draw = (err) => {
    el.innerHTML = editing
      ? `<label class="f" for="${id}">Your name</label><input id="${id}" type="text" maxlength="30" autocomplete="given-name" value="${esc(value)}" placeholder="e.g. Satrajit">${err ? `<p class="small" style="color:var(--bad);margin-top:6px">${esc(err)}</p>` : guess ? '' : '<p class="tiny faint" style="margin-top:6px">Your email didn\'t include a name, so add the one your friends know.</p>'}`
      : `<p class="asname">You'll appear as <b>${esc(value)}</b> <button class="linkbtn" type="button">Change</button></p>`;
    if (editing) $('#' + id).oninput = (e) => (value = e.target.value);
    else el.querySelector('button').onclick = () => { editing = true; draw(); $('#' + id).focus(); };
  };
  draw();
  // typed(): only what the person changed; the server works out the email's name (and a surname initial on clashes) itself.
  return { get: () => value.trim(), typed: () => (value.trim() && value.trim() !== guess ? value.trim() : ''), edit: (err) => { editing = true; draw(err); $('#' + id).focus(); } };
}

/** Server tokens live in memory; if the server restarted, ask to verify again. */
async function withStudent(fn, retry) {
  try { return await fn(); } catch (e) { if (e.status === 403 && /Verify/.test(e.message)) { store.set('student', ''); retry(); toast('Please verify your college email again.'); return null; } throw e; }
}

let historyCache = null;
async function fetchHistory(token) {
  const r = await fetch('/api/history', { headers: { 'x-student': token } });
  if (!r.ok) throw Object.assign(new Error('Verify your college email to see your dinners'), { status: r.status });
  return (historyCache = await r.json());
}
const savedOf = (h) => (h.mine ? h.mine.savedPaise + h.mine.rewardPaise : 0);

/** On the start screen: a one-line pointer to your dinners. The full list lives at /history. */
async function loadHistory(token) {
  const el = $('#history');
  if (!el) return;
  if (!token) { el.innerHTML = ''; return; }
  try {
    const list = (await fetchHistory(token)).filter((h) => h.status === 'settled');
    const saved = list.reduce((t, h) => t + savedOf(h), 0);
    el.innerHTML = list.length ? `<a class="panel past row between" href="/history" style="text-decoration:none;color:inherit;margin-top:16px"><span><b>Your dinners</b><br><span class="small mute">${list.length} dinner${list.length > 1 ? 's' : ''}${saved ? `, ${rs2(saved)} saved` : ''}. Last: ${esc(list[0].venueName || list[0].title)}</span></span><span class="linkbtn">See all</span></a>` : '';
  } catch { el.innerHTML = ''; }
}

/** /history: every dinner you were part of, what you paid and saved, and a way to go again. */
async function historyPage() {
  const saved = (() => { try { return JSON.parse(store.get('student') || 'null'); } catch { return null; } })();
  app.innerHTML = `<section style="max-width:720px;margin:0 auto"><a class="linkbtn" href="/" style="padding-left:0">← Start a group</a><div id="hBody"></div></section>`;
  const body = $('#hBody');
  const show = async (token) => {
    body.innerHTML = '<p class="mute" style="margin-top:20px">Loading your dinners…</p>';
    let list;
    try { list = await fetchHistory(token); } catch (e) { store.set('student', ''); return ask(); }
    const done = list.filter((h) => h.status === 'settled');
    const paid = done.reduce((t, h) => t + (h.mine?.paidPaise || 0), 0);
    const savedP = done.reduce((t, h) => t + savedOf(h), 0);
    const cash = done.reduce((t, h) => t + (h.mine?.rewardPaise || 0), 0);
    const day = (h) => new Date((h.when?.date ? h.when.date + 'T12:00:00+05:30' : h.date));
    body.innerHTML = `<div class="hist-head"><div><h1 style="margin:10px 0 4px">Your dinners</h1>
        ${savedP ? `<div class="hist-saved num">${rs2(savedP)}</div><p class="small mute" style="margin:2px 0 0">saved eating out together</p>` : ''}</div></div>
      ${done.length ? `<div class="hist-stats">${savedP ? `<span><b>${done.length}</b> dinner${done.length > 1 ? 's' : ''}</span>` : `<span><b>${done.length}</b> dinner${done.length > 1 ? 's' : ''} together</span>`}<span><b>${rs2(paid)}</b> paid through Swiggy</span>${cash ? `<span><b>${rs2(cash)}</b> back as Dine Cash</span>` : ''}</div>` : ''}
      ${list.length ? list.map((h) => `<a class="hcard ${h.status}" href="/s/${esc(h.id)}">
        <div class="hdate"><b>${day(h).getDate()}</b><span>${day(h).toLocaleDateString('en-IN', { month: 'short' })}</span></div>
        <div><h3>${esc(h.venueName || h.title)}</h3>
          <div class="meta">${esc(h.title)}${h.when?.time ? `, ${esc(/:/.test(h.when.time) && !/M$/.test(h.when.time) ? fmtTime(h.when.time) : h.when.time)}` : ''}${h.others.length ? `. With ${esc(andList(h.others))}` : ''}</div>
          ${h.status === 'settled' ? `<div class="money"><span>You paid <b>${rs2(h.mine?.paidPaise || 0)}</b></span>${savedOf(h) ? `<span style="color:var(--ok)">Saved <b>${rs2(savedOf(h))}</b></span>` : ''}${h.mine?.coveredBy ? `<span class="mute">Covered by ${esc(h.mine.coveredBy)}</span>` : ''}</div>${h.myDishes.length ? `<div class="meta" style="margin-top:4px">You had ${esc(h.myDishes.slice(0, 4).join(', '))}</div>` : ''}` : '<div class="meta" style="margin-top:6px">Cancelled</div>'}
          <div class="acts"><span class="btn sm" data-again="${esc(h.id)}">Plan again${h.others.length ? ' with them' : ''}</span></div>
        </div></a>`).join('') : `<div class="panel empty" style="margin-top:16px"><div class="ill">🍽️</div><h2>No dinners yet</h2><p class="mute">Start a group, and every dinner you split shows up here with what you paid and saved.</p><a class="btn primary" href="/" style="margin-top:12px">Start a group</a></div>`}`;
    for (const b of $$('[data-again]', body)) b.onclick = (e) => { e.preventDefault(); location.href = `/?again=${encodeURIComponent(b.dataset.again)}`; };
  };
  const ask = () => {
    body.innerHTML = `<h1 style="margin:10px 0 4px">Your dinners</h1><p class="mute">Verify your college email to see the dinners you've split.</p><div class="panel" style="margin-top:14px"><div id="verify"></div></div>`;
    verifyBlock($('#verify'), (t) => { if (t) show(t); });
  };
  if (saved?.studentToken) show(saved.studentToken); else ask();
}

function landing() {
  app.innerHTML = `
  <section class="hero">
    <div>
      <h1>Eat out as a student group, for less.</h1>
      <p class="lede">Everyone verifies their college email and says what they can spend and eat. Group Dine finds the table that works for all of you. Then the whole table pays through Swiggy Dineout together: the restaurant's Dineout offer comes off, and a student group reward comes back.</p>
      <div class="panel" style="max-width:460px">
        <div id="verify"></div>
        <div id="nameBox"></div>
        <label class="f" for="ht">What's the plan?</label><input id="ht" type="text" maxlength="60" value="Dinner"><p class="tiny" id="againNote" style="color:var(--orange-ink);margin-top:6px"></p>
        <label class="f">When?</label><div class="seg wrap" id="daySeg" role="radiogroup" aria-label="Day"></div>
        <div class="row" style="margin-top:8px;flex-wrap:nowrap"><select id="hTime" aria-label="Time"></select></div>
        ${config.mode === 'live' ? `<label class="f">Where?</label><div class="seg wrap" id="locSeg" role="radiogroup" aria-label="Where">${(config.locations || []).map((l) => `<button data-loc="${esc(l.id)}" class="${l.id === config.defaultLocation ? 'on' : ''}" role="radio">Near ${esc(l.label)}</button>`).join('')}<button data-loc="here" role="radio">Near me</button></div><p class="tiny faint" id="whereHelp" style="margin-top:6px"></p>` : ''}
        <button class="btn primary block" id="go" style="margin-top:14px;height:50px" disabled>Start a group</button>
      </div>
      <p class="tiny faint" style="margin-top:12px">${config.live?.fake ? `Real Swiggy Dineout restaurants near NIT Calicut, with their menus and table times, recorded from Swiggy on ${esc(config.live.recordedOn || '')}. Table times are moved to the days you pick.` : config.mode === 'live' ? 'Live mode: real Swiggy Dineout restaurants.' : 'Demo mode: six made-up restaurants with full menus.'} Student verification and payments are simulated in this prototype.</p>
      <div id="history" style="max-width:460px"></div>
    </div>
    <ol class="how">
      <li><span><b>Start a group</b> with a day, a time and where. Send the link.</span></li>
      <li><span><b>Everyone says</b> what they can spend and eat, and which places work for them.</span></li>
      <li><span><b>You pick</b> a place that fits everyone, and book it on Dineout.</span></li>
      <li><span><b>After the meal,</b> each person adds what they had and pays only their own share through Swiggy. Dineout's offer comes off.</span></li>
    </ol>
  </section>`;
  let token = null, where = config.defaultLocation, place = null;
  const againId = new URLSearchParams(location.search).get('again');
  // Day and time: the next 7 days, lunch and dinner times, at least an hour from now.
  const plan = { date: null, time: null };
  const times = []; for (let m = 11 * 60 + 30; m <= 22 * 60 + 30; m += 30) times.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  const at = (d, t) => new Date(`${d}T${t}:00+05:30`).getTime();
  const okTime = (d, t) => at(d, t) > Date.now() + 60 * 60e3;
  const drawWhen = () => {
    $('#daySeg').innerHTML = [0, 1, 2, 3, 4, 5, 6].map((n) => { const d = addDays(today(), n); const any = times.some((t) => okTime(d, t)); return any ? `<button data-day="${d}" role="radio" aria-checked="${d === plan.date}" class="${d === plan.date ? 'on' : ''}">${dayLabel(d, n)}</button>` : ''; }).join('');
    const ok = times.filter((t) => okTime(plan.date, t));
    if (!ok.includes(plan.time)) plan.time = ok.includes('20:00') ? '20:00' : ok.find((t) => t >= '19:00') || ok[0];
    $('#hTime').innerHTML = ok.map((t) => `<option value="${t}" ${t === plan.time ? 'selected' : ''}>${fmtTime(t)}</option>`).join('');
    for (const b of $$('#daySeg [data-day]')) b.onclick = () => { plan.date = b.dataset.day; drawWhen(); };
  };
  plan.date = [0, 1, 2].map((n) => addDays(today(), n)).find((d) => times.some((t) => okTime(d, t)));
  drawWhen();
  $('#hTime').onchange = (e) => (plan.time = e.target.value);
  for (const b of $$('#locSeg [data-loc]')) b.onclick = () => {
    const pick = (id) => { where = id; for (const x of $$('#locSeg [data-loc]')) { x.classList.toggle('on', x.dataset.loc === id); x.setAttribute('aria-checked', x.dataset.loc === id); } };
    if (b.dataset.loc !== 'here') { place = null; pick(b.dataset.loc); $('#whereHelp').textContent = ''; return; }
    if (!navigator.geolocation) { toast("This browser can't share your location"); return; }
    $('#whereHelp').textContent = 'Finding you…';
    navigator.geolocation.getCurrentPosition((pos) => {
      place = { lat: pos.coords.latitude, lng: pos.coords.longitude }; pick('here');
      $('#whereHelp').textContent = 'Restaurants near where you are now. Your exact location is rounded to about 1 km and never shown to the group.';
    }, () => { $('#whereHelp').textContent = 'Location is blocked. Allow it in your browser, or pick an area.'; }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
  };
  let nf = null;
  verifyBlock($('#verify'), async (t, st) => {
    token = t; $('#go').disabled = !t; $('#nameBox').innerHTML = ''; nf = t ? nameField($('#nameBox'), st?.name, 'hn') : null;
    await loadHistory(t);
    const h = againId && (historyCache || []).find((x) => x.id === againId);
    if (h && !$('#ht').dataset.again) { $('#ht').value = h.title; $('#ht').dataset.again = '1'; $('#againNote').innerHTML = h.others.length ? `Going again with ${esc(andList(h.others))}. You'll get a link to send them.` : ''; }
  });
  $('#go').onclick = guard(() => withStudent(async () => {
    if (!nf?.get()) { nf?.edit('Add your name.'); return; }
    const r = await api('POST', '/sessions', { hostName: nf.typed(), title: $('#ht').value, studentToken: token, location: where === 'here' ? config.defaultLocation : where, place: where === 'here' ? place : null, date: plan.date, time: plan.time, again: againId || undefined });
    store.set('tok:' + r.sessionId, r.me.token);
    location.href = '/s/' + r.sessionId;
  }, landing));
}

// ---------------- session ----------------
let SID, V = null, gone = false; // gone: we left or were removed, so stop live updates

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
  // Live updates: server-sent events, plus a light poll in case a proxy or a sleeping phone drops them.
  let last = Date.now(), busy = false;
  const refresh = async () => {
    if (busy || gone) return;
    busy = true;
    try {
      const next = await api('GET', `/sessions/${sid}`, null, sid);
      last = Date.now();
      if (!next.me) { // the host removed us (or we left in another tab)
        gone = true; es.close(); store.set('tok:' + sid, '');
        app.innerHTML = `<div class="panel empty"><div class="ill">👋</div><h2>You're no longer in ${esc(next.title)}</h2><p class="mute">The host took you off this plan. If that was a mistake, ask them to send the link again.</p><a class="btn primary" href="/" style="margin-top:12px">Start a new group</a></div>`;
        return;
      }
      if (JSON.stringify(next) !== JSON.stringify(V)) { V = next; render(); } // no flicker when nothing changed
    } catch { /* next try */ } finally { busy = false; }
  };
  const es = new EventSource(`/api/sessions/${sid}/events`);
  es.onmessage = refresh;
  es.onopen = refresh; // catch up on anything missed while reconnecting
  setInterval(() => { if (document.visibilityState === 'visible' && Date.now() - last > 4000) refresh(); }, 2000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
}

async function joinScreen() {
  let title = 'dinner', info = null;
  try { info = await api('GET', `/sessions/${SID}`); title = info.title; } catch (e) {
    app.innerHTML = `<div class="panel empty"><div class="ill">🍽️</div><h2>This group doesn't exist</h2><p class="mute">Check the link with whoever sent it, or start your own.</p><a class="btn primary" href="/" style="margin-top:12px">Start a group</a></div>`;
    return;
  }
  if (info.archived || info.stage !== 'gather') {
    // New people can't join a booked or finished table, but a member on another phone can get back in (and see the summary).
    const head = info.archived ? (info.endedAs === 'cancelled' ? `${esc(title)} was cancelled` : `${esc(title)} has finished`) : `${esc(title)} has already booked a table`;
    const sub = info.archived ? 'Were you there? Verify your college email to see the summary.' : 'Joining closes once the table is booked. Already in this group on another phone? Verify your college email to get back in.';
    app.innerHTML = `<div class="panel" style="max-width:520px;margin:24px auto"><h2>${head}</h2><p class="mute">${sub}</p><div id="verify" style="margin-top:14px"></div><button class="btn primary block" id="jb" style="margin-top:14px;height:50px" disabled>${info.archived ? 'See the summary' : 'Get back in'}</button><a class="btn ghost block" href="/" style="margin-top:8px">Start a new group</a></div>`;
    let tk = null;
    verifyBlock($('#verify'), (t) => { tk = t; $('#jb').disabled = !t; });
    $('#jb').onclick = guard(() => withStudent(async () => {
      const r = await api('POST', `/sessions/${SID}/join`, { studentToken: tk });
      store.set('tok:' + SID, r.me.token);
      session(SID);
    }, joinScreen));
    return;
  }
  const hostName = info.people?.find((p) => p.isHost)?.name;
  app.innerHTML = `<section class="hero" style="grid-template-columns:1fr"><div style="max-width:520px">
    <h1>${hostName ? `${esc(hostName)} invited you to ${esc(title)}.` : `You're invited to ${esc(title)}.`}</h1>
    ${info.plan ? `<p class="planline" style="font-size:17px;margin-top:6px">${esc(fmtPlan(info.plan))}<span class="dot" aria-hidden="true"></span>${esc(info.plan.where || '')}</p>` : ''}
    <p class="lede">Verify your college email, then say what you can eat and spend. Nobody sees your exact budget or your email.</p>
    <div class="panel"><div id="verify"></div><div id="nameBox"></div><button class="btn primary block" id="jb" style="margin-top:14px;height:50px" disabled>Join the group</button></div>
  </div></section>`;
  let token = null, nf = null;
  verifyBlock($('#verify'), (t, st) => { token = t; $('#jb').disabled = !t; $('#nameBox').innerHTML = ''; nf = t ? nameField($('#nameBox'), st?.name, 'jn') : null; });
  $('#jb').onclick = guard(() => withStudent(async () => {
    let r;
    try { r = await api('POST', `/sessions/${SID}/join`, { name: nf?.typed() || '', studentToken: token }); }
    catch (e) { if (e.status === 409 || e.status === 400) { nf?.edit(e.message); return; } throw e; }
    store.set('tok:' + SID, r.me.token);
    if (r.rejoined) toast("You're already in this group, so we signed you back in.");
    session(SID);
  }, joinScreen));
}

function buildShell() {
  app.innerHTML = `
    <div class="titlebar"><div><div id="steps"></div><h1 id="title"></h1><div id="planLine"></div></div><div id="titleSide"></div></div>
    <div class="layout">
      <aside class="rail"><div id="share" class="panel"></div><div id="members" class="panel"></div><div id="prefs" class="panel"></div></aside>
      <section class="flow"><div id="ended"></div><div id="swbox"></div><div id="results" class="stack" style="gap:16px"></div><div id="book"></div><div id="bill"></div><div id="settle" class="stack" style="gap:16px"></div></section>
    </div>
    <div class="dock" id="dock"></div>`;
}

function render() {
  const open = new Set($$('details[data-k][open]').map((d) => d.dataset.k));
  renderInner();
  for (const d of $$('details[data-k]')) if (open.has(d.dataset.k)) d.open = true;
}

function renderInner() {
  $('#title').textContent = V.title;
  renderPlan();
  renderEnded();
  renderSteps();
  renderShare();
  renderMembers();
  if (!$('#prefs').dataset.mounted) mountPrefs();
  const lt = $('#lastTime'), past = (V.crew?.mine?.dishes || []).filter((d) => !draft.wants.some((w) => w.toLowerCase() === d.toLowerCase()));
  if (lt) {
    lt.innerHTML = past.length ? `<p class="tiny faint" style="margin:10px 0 6px">From your last ${V.crew.mine.visits > 1 ? `${V.crew.mine.visits} dinners` : 'dinner'}:</p><div class="chips">${past.map((d) => `<button class="chip" data-past="${esc(d)}">+ ${esc(d)}</button>`).join('')}</div>` : '';
    for (const b of $$('[data-past]', lt)) b.onclick = () => { draft.wants.push(b.dataset.past); $('#ask').value = ''; dirty = true; $('#saveNote').textContent = 'Unsaved changes'; $('#ask').dispatchEvent(new Event('sync')); render(); };
  }
  const dl = $('#dishes'), names = dishList();
  if (dl && dl.dataset.n !== String(names.length)) { dl.dataset.n = String(names.length); dl.innerHTML = names.map((d) => `<option value="${esc(d)}">`).join(''); }
  $('#prefs').style.display = V.stage === 'gather' && !V.archived ? '' : 'none';
  $('.rail').style.display = V.archived ? 'none' : '';
  $('.layout').classList.toggle('flowfirst', V.stage !== 'gather');
  renderSwitch();
  renderResults();
  renderBook();
  renderBill();
  renderSettle();
  renderDock();
}

let planEdit = false;
function renderPlan() {
  const el = $('#planLine'), p = V.plan;
  if (!p) { el.innerHTML = ''; return; }
  const when = V.booking ? `${new Date(V.booking.dateStr + 'T12:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}, ${V.booking.displayTime}` : fmtPlan(p);
  const canEdit = V.me.isHost && V.stage === 'gather' && !V.archived;
  if (planEdit && canEdit) {
    const days = [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(today(), n));
    const times = []; for (let m = 11 * 60 + 30; m <= 22 * 60 + 30; m += 30) times.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
    el.innerHTML = `<div class="row planedit"><select id="pDay" aria-label="Day">${days.map((d, n) => `<option value="${d}" ${d === p.date ? 'selected' : ''}>${dayLabel(d, n)}</option>`).join('')}</select><select id="pTime" aria-label="Time">${times.map((t) => `<option value="${t}" ${t === p.time ? 'selected' : ''}>${fmtTime(t)}</option>`).join('')}</select><button class="btn sm primary" id="pSave">Save</button><button class="btn sm ghost" id="pCancel">Cancel</button></div>`;
    $('#pCancel').onclick = () => { planEdit = false; renderPlan(); };
    $('#pSave').onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/plan`, { date: $('#pDay').value, time: $('#pTime').value }, SID); planEdit = false; for (const k of Object.keys(avail)) delete avail[k]; slotState.venueId = null; render(); });
    return;
  }
  el.innerHTML = `<p class="planline">${esc(when)}<span class="dot" aria-hidden="true"></span>${esc(p.where || '')}${canEdit ? ' <button class="linkbtn" id="pEdit">Change</button>' : ''}</p>`;
  if ($('#pEdit')) $('#pEdit').onclick = () => { planEdit = true; renderPlan(); };
}

function renderEnded() {
  const el = $('#ended');
  if (!V.archived) { el.innerHTML = ''; return; }
  if (V.endedAs === 'settled' && V.bill) { el.innerHTML = receiptHtml(); bindReceipt(); return; }
  const cancelled = V.endedAs === 'cancelled';
  el.innerHTML = `<div class="panel ended"><h2>${cancelled ? 'This plan was cancelled' : 'All done. This group is in your history.'}</h2>
    <p class="mute small" style="margin-top:6px">${cancelled ? `${esc(V.title)} won't go ahead.${V.booking?.mode === 'live' ? ' If a real table was booked, cancel it in the Swiggy app.' : ''}` : `Everyone paid their share and the restaurant was paid once through Swiggy. What you ate is remembered, so next time's picks start from it.`}</p>
    <div class="row" style="margin-top:14px"><a class="btn primary" href="/">Start a new group</a><a class="btn" href="/history">Your dinners</a></div></div>`;
}

/** The finished dinner, from this person's side: what they paid, saved and got back, and what they had. */
function receiptHtml() {
  const st = V.bill.settlement, me = st.perPerson.find((p) => p.id === V.me.id) || { payPaise: 0, discountPaise: 0, lines: [] };
  const reward = V.rewards?.released ? V.rewards.perPerson?.find((p) => p.id === V.me.id)?.rewardPaise || 0 : 0;
  const saved = me.discountPaise + reward;
  const b = V.booking || {};
  const when = b.dateStr ? `${new Date(b.dateStr + 'T12:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}, ${b.displayTime}` : '';
  const pay = V.payments[V.me.id] || {};
  const coveredBy = pay.coveredBy ? V.people.find((p) => p.id === pay.coveredBy)?.name : null;
  return `<article class="receipt">
    <header><span class="tick" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
      <div><h2>Dinner's paid for</h2><p class="small mute">${esc(b.venueName || '')}${when ? `<span class="dot" aria-hidden="true"></span>${esc(when)}` : ''}<span class="dot" aria-hidden="true"></span>${V.people.length} people</p></div></header>
    <div class="rc-me">
      <p class="small mute" style="margin:0">${coveredBy ? `${esc(coveredBy)} covered your share` : me.payPaise ? 'You paid' : 'Your share'}</p>
      <b class="rc-big num">${rs2(me.payPaise)}</b>
      ${me.discountPaise || reward ? `<div class="rc-rows">
        ${me.discountPaise ? `<div><span>Your part of the Dineout Pay offer</span><b style="color:var(--ok)">−${rs2(me.discountPaise)}</b></div>` : ''}
        ${reward ? `<div><span>Student group reward, as Dine Cash</span><b style="color:var(--ok)">+${rs2(reward)}</b></div>` : ''}
        <div class="rc-total"><span>You saved</span><b>${rs2(saved)}</b></div></div>` : ''}
      ${(() => { const ate = me.lines.filter((l) => !V.bill.items.find((i) => i.id === l.itemId)?.shared); return ate.length ? `<p class="small" style="margin-top:12px"><span class="mute">You had</span> ${esc(ate.map((l) => l.name + (l.sharedWith ? ` (shared by ${l.sharedWith + 1})` : '')).join(', '))}<span class="mute">, plus your part of tax and charges</span></p>` : ''; })()}
    </div>
    <div class="rc-table">
      <div class="rc-faces">${V.people.map((p) => `<span title="${esc(p.name)}">${av(p, 's')}</span>`).join('')}</div>
      <p class="small mute">${rs2(st.billToPayPaise)} paid to ${esc(b.venueName || 'the restaurant')} in one Swiggy payment, from everyone's own share. Nobody fronted the bill.${V.settlement?.ref ? ` Ref ${esc(V.settlement.ref)} (demo).` : ''}</p>
    </div>
    <div class="rc-actions">
      <a class="btn primary" href="/?again=${esc(V.id)}">Plan the next one</a>
      <button class="btn" id="rcShare">Share</button>
      <a class="btn ghost" href="/history">Your dinners</a>
    </div>
  </article>`;
}
function bindReceipt() {
  const b = $('#rcShare');
  if (!b) return;
  const st = V.bill.settlement, me = st.perPerson.find((p) => p.id === V.me.id);
  const reward = V.rewards?.released ? V.rewards.perPerson?.find((p) => p.id === V.me.id)?.rewardPaise || 0 : 0;
  const saved = (me?.discountPaise || 0) + reward;
  const text = `We just ate at ${V.booking?.venueName || 'a restaurant'} and split it on Group Dine. Everyone paid their own share through Swiggy${saved ? `, and I saved ${rs2(saved)}` : ''}.`;
  b.onclick = () => navigator.share ? navigator.share({ text }).catch(() => {}) : window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}

function renderSteps() {
  const order = ['gather', 'booked', 'billed', 'settled'];
  const names = { gather: 'Choose', booked: 'The bill', billed: 'Pay', settled: 'Done' };
  if (V.archived) { $('#steps').innerHTML = ''; return; } // a finished or cancelled plan has no next step
  const at = order.indexOf(V.stage);
  $('#steps').innerHTML = `<div class="steps" aria-label="Progress">${order.map((k, i) => `${i ? '<span class="sep"></span>' : ''}<span class="s ${i === at ? 'on' : i < at ? 'done' : ''}" ${i === at ? 'aria-current="step"' : ''}><i>${i < at ? '✓' : i + 1}</i>${names[k]}</span>`).join('')}</div>`;
}

function renderShare() {
  const el = $('#share');
  if (V.stage !== 'gather') { el.style.display = 'none'; return; }
  el.style.display = '';
  const link = `${location.origin}/join/${V.id}`;
  const againLine = V.again?.names?.length ? `<p class="small" style="margin:0 0 10px">Last time: <b>${esc(andList(V.again.names))}</b>. <a href="https://wa.me/?text=${encodeURIComponent(`Same again? Join ${V.title} on Group Dine: ${link}`)}" target="_blank" rel="noopener">Send them the link</a></p>` : '';
  if (el.dataset.link === link + againLine) return;
  el.dataset.link = link + againLine;
  el.innerHTML = `<h2>Invite your group</h2>${againLine}<div class="invite"><img class="qr" alt="QR code for the invite link" src="/api/qr?text=${encodeURIComponent(link)}"><div class="grow stack"><div class="link">${esc(link)}</div><div class="row"><button id="cp" class="btn sm">Copy link</button>${navigator.share ? '<button id="sh" class="btn sm">Share</button>' : ''}</div></div></div>
  ${location.hostname === 'localhost' ? '<p class="tiny faint" style="margin-top:10px">Phones can\'t open localhost. Open this page using your computer\'s Wi-Fi IP address instead, then share.</p>' : ''}`;
  $('#cp').onclick = async () => { try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch { toast('Select the link and copy it'); } };
  if ($('#sh')) $('#sh').onclick = () => navigator.share({ title: V.title, url: link }).catch(() => {});
}

function bindExit() {
  const b = $('#exitBtn');
  if (!b) return;
  b.onclick = guard(async () => {
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = V.me.isHost ? 'Tap again to cancel the plan' : 'Tap again to leave'; setTimeout(() => { if (b.isConnected) { b.dataset.armed = ''; b.textContent = V.me.isHost ? 'Cancel plan' : "I can't make it"; } }, 4000); return; }
    if (V.me.isHost) { V = await api('POST', `/sessions/${SID}/cancel`, {}, SID); render(); return; }
    await api('POST', `/sessions/${SID}/leave`, {}, SID);
    gone = true; store.set('tok:' + SID, '');
    app.innerHTML = `<div class="panel empty"><div class="ill">👋</div><h2>You left ${esc(V.title)}</h2><p class="mute">The group has been told. Plans change.</p><a class="btn primary" href="/" style="margin-top:12px">Start a new group</a></div>`;
  });
}

function renderMembers() {
  const ready = (p) => p.budget && p.diet;
  const verified = V.people.filter((p) => p.verified).length;
  $('#members').innerHTML = `<div class="row between"><h2>Who's coming</h2><span class="pill ${V.readyCount === V.people.length ? 'ok' : 'plain'}">${V.readyCount}/${V.people.length} ready</span></div>
    <p class="tiny" style="color:var(--ok);margin-top:4px">${verified} of ${V.people.length} verified students${V.captured?.institutions?.length ? `, ${esc(V.captured.institutions.join(', '))}` : ''}</p><div style="margin-top:4px">` +
    (V.notice && Date.now() - V.notice.at < 15 * 60e3 ? `<p class="small" style="color:var(--warn);margin:6px 0">${esc(V.notice.text)}</p>` : '') +
    V.people.map((p) => `<div class="person">${av(p)}<div class="grow"><div class="nm">${esc(p.name)} ${p.id === V.me.id ? '<span class="faint small">(you)</span>' : ''}</div><div class="tiny faint">${p.verified ? '<span style="color:var(--ok)">✓ Student</span>' : 'Not verified'}${p.isHost ? ', host' : ''}</div></div>${ready(p) ? `${markFor(p.diet)}<span class="pill ok">Ready</span>` : `<span class="tiny faint row" style="gap:6px">Choosing <span class="dots"><i></i><i></i><i></i></span></span>${p.id !== V.me.id && V.stage === 'gather' ? `<a class="btn ghost sm" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`${p.name}, add your budget and diet for ${V.title} so we can book: ${location.origin}/s/${V.id}`)}">Nudge</a>` : ''}`}${V.me.isHost && !p.isHost && !V.bill && !V.archived ? `<button class="x" data-remove="${esc(p.id)}" aria-label="Remove ${esc(p.name)}" title="Remove from group">✕</button>` : ''}</div>`).join('') + '</div>' +
    (!V.bill && !V.archived ? `<button class="btn ghost sm" id="exitBtn" style="margin-top:10px;color:var(--bad)">${V.me.isHost ? 'Cancel plan' : "I can't make it"}</button>${V.booking && !V.me.isHost ? '' : ''}` : '');
  bindExit();
  for (const b of $$('[data-remove]')) b.onclick = guard(async () => {
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Remove?'; b.style.width = 'auto'; setTimeout(() => { if (b.isConnected) { b.dataset.armed = ''; b.textContent = '✕'; } }, 3000); return; }
    V = await api('POST', `/sessions/${SID}/remove`, { personId: b.dataset.remove }, SID); render();
  });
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

/** A searchable chip list: what you've picked, then the most popular (or what matches your search), then "Show all". */
const pickerOpen = {};
function drawPicker(id, all, picked, label) {
  const box = $('#' + id), q = norm($(`#${id}Q`)?.value || '');
  const hits = q ? all.filter((x) => norm(x).includes(q)) : all;
  const rest = hits.filter((x) => !picked.includes(x));
  const shown = q || pickerOpen[id] ? rest : rest.slice(0, 12);
  box.innerHTML = [...picked.map((x) => `<button class="chip" data-k="${esc(x)}" aria-pressed="true">${esc(label(x))}</button>`), ...shown.map((x) => `<button class="chip" data-k="${esc(x)}" aria-pressed="false">${esc(label(x))}</button>`)].join('')
    + (q && !hits.length ? `<span class="small mute">No match for "${esc($(`#${id}Q`).value)}".</span>` : '')
    + (!q && rest.length > 12 ? `<button class="linkbtn" data-more="${id}">${pickerOpen[id] ? 'Show fewer' : `Show all ${all.length}`}</button>` : '');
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
    <div id="lastTime"></div>
    <label class="f" for="bud">Most you'll spend, including tax <span class="faint">(only the app sees this)</span></label>
    <div class="budget"><b id="budv"></b><span class="faint">per person</span></div>
    <input id="bud" type="range" min="${BUDGET_MIN}" max="${BUDGET_MAX}" step="10" aria-describedby="budv">
    <label class="f">What do you eat? <span class="faint">(always respected)</span></label>
    <div class="chips" id="diets">${Object.keys(DIET_LABEL).filter((k) => config.diets[k]).map((k) => `<button class="chip" data-k="${k}" aria-pressed="false" title="${esc(DIET_HINT[k])}">${markFor(k)}${esc(DIET_LABEL[k])}</button>`).join('')}</div>
    <p class="tiny faint" id="dietHint"></p>
    <label class="f" for="cuisQ">Cuisines you'd enjoy <span class="faint">(nice to have)</span></label>
    <input id="cuisQ" type="search" class="psearch" placeholder="Search ${config.cuisines.length} cuisines: Arabian, Momos, Bengali…" autocomplete="off">
    <div class="chips" id="cuis"></div>
    <label class="f" for="cravQ">In the mood for</label>
    <input id="cravQ" type="search" class="psearch" placeholder="Search ${config.cravings.length} moods: smoky, tangy, comfort…" autocomplete="off">
    <div class="chips" id="cravs"></div>
    <button class="btn primary block" id="save" style="margin-top:20px;height:50px">Save my choices</button>
    <p class="tiny faint" id="saveNote" style="text-align:center"></p>`;
  const touch = () => { dirty = true; $('#saveNote').textContent = 'Unsaved changes'; renderDock(); };
  const sync = () => {
    $('#budv').textContent = rs(draft.budget);
    $('#bud').value = draft.budget;
    for (const b of $$('#diets .chip', el)) b.setAttribute('aria-pressed', String(b.dataset.k === draft.diet));
    $('#dietHint').textContent = draft.diet ? DIET_HINT[draft.diet] : '';
    drawPicker('cuis', config.cuisines, draft.cuisines, (c) => c);
    drawPicker('cravs', config.cravings, draft.cravings, cap);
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
  const more = (e) => { const m = e.target.closest('[data-more]'); if (m) { pickerOpen[m.dataset.more] = !pickerOpen[m.dataset.more]; sync(); return true; } return false; };
  $('#cuis').onclick = (e) => { if (!more(e)) toggle('cuisines')(e); };
  $('#cravs').onclick = (e) => { if (!more(e)) toggle('cravings')(e); };
  $('#cuisQ').oninput = () => drawPicker('cuis', config.cuisines, draft.cuisines, (c) => c);
  $('#cravQ').oninput = () => drawPicker('cravs', config.cravings, draft.cravings, cap);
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
  $('#ask').addEventListener('sync', sync); // lets "from last time" chips redraw the list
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
  if (V.archived) { el.innerHTML = ''; return; }
  if (!sw || V.stage !== 'gather') { el.innerHTML = ''; el.dataset.at = ''; return; }
  if (el.dataset.at === String(sw.at)) return; // keep the animation from replaying on every update
  el.dataset.at = String(sw.at);
  const cls = sw.status === 'infeasible' ? 'bad' : sw.status === 'better_alternative' ? 'warn' : 'ok';
  const changes = (sw.changes || []).map((c) => `<b>${esc(c.name)}</b><span><span class="from">${esc(c.from)}</span> ${esc(c.to)} <span class="faint">(${rs(c.costTo)})</span></span>`).join('');
  const blockers = (sw.blockers || []).map((b) => `<b>${esc(b.name)}</b><span>${esc(b.reason)}</span>`).join('');
  el.innerHTML = `<div class="switch compact ${cls}" role="status"><h3>${esc(sw.changedBy || 'Someone')} changed their choices.</h3><p class="small">${esc(sw.headline)}</p>${changes || blockers ? `<div class="chg">${changes}${blockers}</div>` : ''}${sw.alternative && sw.status !== 'still_feasible' && V.me.isHost ? `<button class="btn sm dark" data-pick="${esc(sw.alternative.id)}" style="margin-top:12px">Switch to ${esc(sw.alternative.name)}</button>` : ''}</div>`;
  const b = el.querySelector('[data-pick]');
  if (b) b.onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/select`, { venueId: b.dataset.pick }, SID); render(); });
}

const menuBadge = (v) => v.source === 'fixture' ? '<span class="sim">demo menu</span>'
  : v.menuSource === 'structured' ? '<span class="pill ok" title="Dishes and prices from this restaurant\'s Swiggy delivery menu">Real menu</span>'
  : v.menuStatus === 'pending' ? '<span class="sim">loading menu…</span>' : '<span class="sim" title="No matching Swiggy menu found">spend estimated</span>';
const dishList = () => [...new Set([...(V?.dishNames || []), ...(config.dishNames || [])])]; // today's real menus first, then the full catalog
const ringFor = (sat) => (sat >= 0.99 ? 'var(--ok)' : sat >= 0.5 ? 'var(--egg)' : 'var(--bad)');
function venueCard(r, rank) {
  const v = r.venue, isSel = V.selectedVenueId === v.id, o = r.offer;
  const flag = isSel ? '<span class="pill ok flag">Your group\'s pick</span>' : rank === 0 ? `<span class="pill ok flag">Best fit for all ${r.perPerson.length}</span>` : '';
  const offer = o ? (o.eligible
    ? `<div class="offer ok"><b>${o.percent}% back</b><span>student group reward, about ${rs(o.estReward)} for the table${r.offerNudged ? ', with small upgrades that stay inside budgets' : ''}</span></div>`
    : `<div class="offer"><b>${o.percent}% back</b><span class="mute">student group reward if you add ${[o.needGuests ? `${o.needGuests} more ${o.needGuests > 1 ? 'people' : 'person'}` : '', o.needSpend ? `${rs(o.needSpend)} more food` : ''].filter(Boolean).join(' and ')}</span></div>`) : '';
  return `<article class="venue ${isSel ? 'sel' : rank === 0 ? 'best' : ''}">
    <div class="top"><div>${flag}<h3>${esc(v.name)}</h3><div class="meta">${v.rating ? `<span class="rating">★ ${v.rating}</span>` : ''}<span>${esc((v.cuisines || []).join(', '))}</span>${v.area ? `<span>${esc(v.area)}</span>` : ''}${v.distance ? `<span>${esc(v.distance)}</span>` : ''}${menuBadge(v)}</div>${(v.offers || []).length ? `<div class="prefs" style="margin-top:8px">${v.offers.map((o) => `<span class="pill plain">Dineout: ${esc(o)}</span>`).join('')}</div>` : ''}</div>
      <div class="fit"><b class="num">${r.compat}%</b><span>group fit</span></div></div>
    <div class="body"><div class="plate" aria-label="How happy each person is">${r.perPerson.map((pp) => `<div class="who" title="${esc(pp.name)}: ${pp.satisfied.length} of ${pp.satisfied.length + pp.missed.length} wishes met">${av({ id: pp.personId, name: pp.name }, '', ringFor(pp.sat))}<span class="lbl">${esc(pp.name)}</span></div>`).join('')}</div>
      <div class="avail" data-avail="${esc(v.id)}">${availHtml(v.id)}</div>
      ${(v.menuImages || []).length ? `<div class="menupics" aria-label="Menu photos">${v.menuImages.slice(0, 8).map((m, i) => `<button class="pic" data-pics="${esc(v.id)}" data-i="${i}" aria-label="Open menu photo ${i + 1}"><img loading="lazy" src="${esc(m.url)}" alt="" onerror="const s=this.closest('.menupics');this.closest('.pic').remove();if(s&&!s.querySelector('.pic'))s.remove()"></button>`).join('')}<span class="tiny faint">Menu photos from Swiggy</span></div>` : ''}
      <ul class="why">${r.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>
      <details data-k="o-${esc(v.id)}" style="margin-top:12px"><summary>What each person could order</summary><div class="orders">
      ${r.perPerson.map((pp) => `<div class="order">${av({ id: pp.personId, name: pp.name }, 's')}<div class="items"><b>${esc(pp.name)}</b>${pp.meal.items.map((i) => `<div>${mark(i.diet)}${esc(i.name)}</div>`).join('')}<div class="prefs">${pp.satisfied.map((p) => `<span class="pill ok">${esc(p.label)}</span>`).join('')}${pp.missed.map((p) => `<span class="pill warn">${esc(p.note || `No ${p.label}`)}</span>`).join('')}${(pp.unknown || []).length ? `<span class="pill plain" title="No menu online for this restaurant">Can't check: ${esc(pp.unknown.map((p) => p.label).join(', '))}</span>` : ''}${pp.dietUnverified ? '<span class="pill plain" title="No menu online, so the diet can\'t be confirmed">Ask about veg options</span>' : ''}</div></div><div class="cost">${rs(pp.cost)}<span>of ${rs(pp.budget)}</span></div></div>`).join('')}
      </div>${v.source === 'live' && v.menuSource === 'structured' ? '<p class="tiny faint" style="margin-top:8px">Dish prices come from this restaurant\'s Swiggy delivery menu. Dine-in prices can differ. Egg dishes count as non-veg, and Jain can\'t be checked.</p>' : ''}</details></div>
    ${offer}
    ${V.stage === 'gather' ? voteFoot(r, isSel) : ''}
  </article>`;
}

const names = (ids) => ids.map((id) => V.people.find((p) => p.id === id)?.name).filter(Boolean);
const andList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
function voteFoot(r, isSel) {
  const v = r.venue, votes = V.votes[v.id] || { likes: [], nos: [] };
  const yes = votes.likes.includes(V.me.id), no = votes.nos.includes(V.me.id);
  const been = (V.crew?.together || []).find((t) => t.venueId === v.id);
  const waiting = V.people.length - V.readyCount;
  const tally = [votes.likes.length ? `<span style="color:var(--ok)">Works for <b>${esc(andList(names(votes.likes)))}</b></span>` : '', votes.nos.length ? `<span style="color:var(--bad)">Not for <b>${esc(andList(names(votes.nos)))}</b></span>` : ''].filter(Boolean).join('<br>');
  return `<div class="foot votes">
    <div class="vtally small">${tally || `<span class="mute">${r.compromises.length ? `${r.compromises.length} small compromise${r.compromises.length > 1 ? 's' : ''}` : 'No compromises'}. No votes yet.</span>`}${been ? `<div class="tiny" style="color:var(--orange-ink)">Your crew ate here on ${esc(new Date(been.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }))}</div>` : ''}</div>
    <div class="vbtns">
      <button class="btn sm ${yes ? 'on-like' : ''}" data-vote="${esc(v.id)}" data-val="${yes ? 'clear' : 'like'}" aria-pressed="${yes}">${yes ? '✓ Works for me' : 'Works for me'}</button>
      <button class="btn sm ${no ? 'on-no' : 'ghost'}" data-vote="${esc(v.id)}" data-val="${no ? 'clear' : 'no'}" aria-pressed="${no}">${no ? '✕ Not for me' : 'Not for me'}</button>
      ${V.me.isHost ? `<button class="btn sm ${isSel ? '' : 'primary'}" data-select="${esc(v.id)}" data-nos="${votes.nos.length}" ${isSel || waiting ? 'disabled' : ''} title="${waiting ? 'You can pick once everyone has chosen' : ''}">${isSel ? 'Picked' : 'Pick this'}</button>` : ''}
    </div>
  </div>`;
}

/** "3 of 5 have voted" for the places on the list. */
function votedLine() {
  const ids = new Set(V.solution.ranked.map((r) => r.venue.id));
  const voted = V.people.filter((p) => Object.entries(V.votes).some(([vid, x]) => ids.has(vid) && (x.likes.includes(p.id) || x.nos.includes(p.id))));
  return `${voted.length} of ${V.people.length} have voted.`;
}

function renderResults() {
  const el = $('#results');
  const lq = $('#lq'), keepQ = lq?.value || '', keepFocus = document.activeElement === lq;
  if (V.archived) { el.innerHTML = ''; return; }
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
    : `<p class="tiny faint">${ls.total} ${config.live?.fake ? 'Dineout restaurants recorded from Swiggy' : 'real Dineout restaurants'} ${esc(ls.where || '')}. ${ls.real} with real menus${ls.noAddress ? ' (add a delivery address in the Swiggy app to get menus)' : ''}; the rest use spend estimated from cost for two.${ls.skipped ? ` Skipped ${ls.skipped} listing${ls.skipped > 1 ? 's' : ''} with no menu or price.` : ''}${V.liveAddress ? ` Dish lists are the ones Swiggy shows for your saved address "${esc(V.liveAddress.label)}"${V.liveAddress.matched ? `, picked because it mentions ${esc(V.liveAddress.matched)}` : ''} (only you see this).` : ''}</p>`;
  if (ls && ['searching', 'menus'].includes(ls.state) && !ranked.length && !rejected.length) { el.innerHTML = liveBanner; return; }
  const crew = (V.crew?.together || [])[0];
  const crewCard = crew ? `<div class="switch compact ok"><h3>You've eaten together before</h3><p class="small">${esc(crew.names.join(', '))} went to ${esc(crew.venueName || 'a restaurant')} on ${esc(new Date(crew.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }))}${crew.dishes.length ? ` and had ${esc(crew.dishes.slice(0, 3).join(', '))}` : ''}. Places you've been are marked below.</p></div>` : '';
  const searchBar = config.mode === 'live' && V.me.isHost ? `<form class="rsearch" id="lform" role="search"><input id="lq" type="search" placeholder="Search Dineout: a restaurant, dish or area" maxlength="60" aria-label="Search restaurants"><button id="lsearch" class="btn primary">Search</button></form>` : '';
  let html = searchBar + liveBanner + crewCard + `<div class="row between" style="align-items:flex-end"><div><h2>${ranked.length ? `${ranked.length} place${ranked.length > 1 ? 's work' : ' works'} for everyone` : 'Nothing works for everyone yet'}</h2><p class="small mute">${V.readyCount < V.people.length ? `Based on ${V.readyCount} of ${V.people.length}. Waiting for ${esc(andList(V.people.filter((p) => !(p.budget && p.diet)).map((p) => p.name)))}.` : ranked.length ? 'Everyone has chosen. Say which places work for you.' : 'Everyone has chosen. One small change below would open up a place.'}</p></div></div>
    ${ranked.length ? `<div class="switch compact ${V.me.isHost && V.readyCount === V.people.length ? 'ok' : ''}"><p class="small">${V.me.isHost ? (V.readyCount === V.people.length ? `<b>You make the final pick.</b> ${votedLine()}` : `<b>You make the final pick</b> once everyone has chosen. ${votedLine()}`) : `<b>${esc(V.people.find((p) => p.isHost)?.name || 'The host')} makes the final pick</b> once everyone has chosen. Tap "Works for me" or "Not for me" so they know. ${votedLine()}`}</p></div>` : ''}`;
  html += ranked.length ? ranked.map(venueCard).join('') : `<div class="switch bad"><h3>No place meets every budget and diet yet.</h3>${(V.unlock || []).length ? `<p class="small">Closest fixes:</p>${V.unlock.map((h) => `<p class="small">If <b>${esc(h.name)}</b> could go up to <b>${rs(h.need)}</b> (now ${rs(h.has)}), ${esc(h.venueName)} works for everyone.</p>`).join('')}` : '<p class="small">See what\'s blocking each place below.</p>'}</div>`;
  if (rejected.length) {
    html += `<details class="out" data-k="out"><summary>${rejected.length} place${rejected.length > 1 ? 's' : ''} ruled out, and why</summary><div style="margin-top:8px">${rejected.map((r) => `<div class="v"><b>${esc(r.venue.name)}</b>${r.blockers.map((b) => `<div class="small mute">${esc(b.name)}: ${esc(b.reason)}</div>`).join('')}</div>`).join('')}</div></details>`;
  }
  el.innerHTML = html;
  if ($('#lq')) { $('#lq').value = keepQ; if (keepFocus) $('#lq').focus(); }
  for (const b of $$('[data-select]', el)) b.onclick = guard(async () => {
    const nos = Number(b.dataset.nos || 0);
    if (nos && b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = `${nos} said no. Pick anyway?`; setTimeout(() => { if (b.isConnected) { b.dataset.armed = ''; b.textContent = 'Pick this'; } }, 4000); return; }
    V = await api('POST', `/sessions/${SID}/select`, { venueId: b.dataset.select }, SID); render(); $('#book')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  for (const b of $$('[data-pics]', el)) b.onclick = () => openPhotos(b.dataset.pics, Number(b.dataset.i));
  for (const b of $$('[data-vote]', el)) b.onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/vote`, { venueId: b.dataset.vote, value: b.dataset.val }, SID); render(); });
  loadAvailability(ranked.slice(0, 3).map((r) => r.venue.id));
  if ($('#lform')) $('#lform').onsubmit = guard(async (e) => { e.preventDefault(); const q = $('#lq').value.trim(); if (!q) { $('#lq').focus(); return; } await api('POST', `/sessions/${SID}/live-venues`, { query: q }, SID); toast(`Searching Dineout for "${q}"`); });
}

// ---------------- menu photo viewer ----------------
function openPhotos(venueId, start = 0) {
  const r = [...V.solution.ranked, ...V.solution.rejected].find((x) => x.venue.id === venueId);
  const pics = r?.venue.menuImages || [];
  if (!pics.length) return;
  let i = start;
  const d = document.createElement('dialog');
  d.className = 'viewer';
  const draw = () => {
    d.innerHTML = `<div class="vbar"><b>${esc(r.venue.name)}</b><span class="faint small">${i + 1} / ${pics.length}</span><button class="x" data-close aria-label="Close">✕</button></div><div class="vimg"><img src="${esc(pics[i].url)}" alt="${esc(pics[i].label || 'Menu photo')}"></div><div class="vnav"><button class="btn sm" data-prev ${i === 0 ? 'disabled' : ''}>Previous</button><a class="small" href="${esc(pics[i].url)}" target="_blank" rel="noopener">Open full size</a><button class="btn sm" data-next ${i === pics.length - 1 ? 'disabled' : ''}>Next</button></div>`;
    d.querySelector('.vimg img').onerror = (e) => { e.target.replaceWith(Object.assign(document.createElement('p'), { className: 'small mute', style: 'padding:40px 16px;text-align:center', textContent: "This photo didn't load. Try Open full size, or check your connection." })); };
  };
  const go = (k) => { if (i + k >= 0 && i + k < pics.length) { i += k; draw(); } };
  draw();
  d.onclick = (e) => {
    if (e.target === d || e.target.closest('[data-close]')) { d.close(); d.remove(); }
    else if (e.target.closest('[data-prev]')) go(-1);
    else if (e.target.closest('[data-next]')) go(1);
  };
  d.onkeydown = (e) => { if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); };
  let x0 = null; // swipe between pages on a phone
  d.addEventListener('touchstart', (e) => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  d.addEventListener('touchend', (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); x0 = null; }, { passive: true });
  d.addEventListener('cancel', () => d.remove());
  document.body.appendChild(d);
  d.showModal();
}

// ---------------- live availability (free tables, parking) ----------------
const avail = {}; // `${venueId}@${plan}` -> data | 'loading'; a new plan date or time asks again
const akey = (id) => `${id}@${V?.plan?.date || ''} ${V?.plan?.time || ''}`;
function availHtml(id) {
  const a = avail[akey(id)];
  if (!a) return '';
  if (a === 'loading') return '<span class="tiny faint">Checking free tables…</span>';
  if (a.error) return `<span class="tiny faint">${esc(a.error)}</span>`;
  const day = V.plan ? new Date(V.plan.date + 'T12:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : 'today';
  const times = a.atPlan
    ? (Math.abs(a.atPlan.offMin) <= 15 ? `<b style="color:var(--ok)">Table free at ${esc(a.atPlan.time)}</b> <span class="faint">on ${esc(day)}</span>` : `<b>Nearest free table: ${esc(a.atPlan.time)}</b> <span class="faint">on ${esc(day)} (${Math.abs(a.atPlan.offMin) >= 60 ? `${Math.round(Math.abs(a.atPlan.offMin) / 60 * 10) / 10} h` : `${Math.abs(a.atPlan.offMin)} min`} ${a.atPlan.offMin > 0 ? 'later' : 'earlier'})</span>`)
    : a.count ? `<b>Free tables:</b> ${a.next.map(esc).join(', ')}` : `<b>No tables left on ${esc(day)}.</b>`;
  return `<span class="small">${times}</span>${a.parking === true ? ' <span class="pill plain">Parking</span>' : ''}${a.source === 'live' ? (config.live?.fake ? ' <span class="pill plain">Recorded</span>' : ' <span class="pill ok">Live</span>') : ''}`;
}
let availTimer;
function loadAvailability(ids) {
  const todo = ids.filter((id) => !avail[akey(id)]);
  if (!todo.length) return;
  for (const id of todo) avail[akey(id)] = 'loading';
  clearTimeout(availTimer);
  availTimer = setTimeout(async () => {
    try {
      const r = await api('GET', `/sessions/${SID}/availability?venues=${todo.map(encodeURIComponent).join(',')}`, null, SID);
      for (const id of todo) avail[akey(id)] = r.venues[id] || { error: 'Times unavailable' };
    } catch { for (const id of todo) avail[akey(id)] = { error: 'Times unavailable' }; }
    for (const el of $$('[data-avail]')) el.innerHTML = availHtml(el.dataset.avail);
  }, 300);
}

// ---------------- booking ----------------
let slotState = { date: null, slots: null, slotId: null, venueId: null };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const addDays = (d, n) => new Date(new Date(d + 'T00:00:00+05:30').getTime() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const fmtTime = (t) => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const fmtPlan = (p) => p ? `${new Date(p.date + 'T12:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}, ${fmtTime(p.time)}` : '';
const dayLabel = (d, n) => (n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : new Date(d + 'T12:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' }));
const bookTable = guard(async () => { V = await api('POST', `/sessions/${SID}/book`, { confirm: true, slotId: slotState.slotId, date: slotState.date }, SID); render(); window.scrollTo({ top: 0, behavior: 'smooth' }); });

function renderBook() {
  const el = $('#book');
  if (V.archived && V.endedAs === 'cancelled') { el.innerHTML = ''; return; }
  if (V.stage === 'gather' && V.pickProblem?.length) {
    el.innerHTML = `<div class="switch compact warn"><h3>Your pick no longer works for everyone</h3>${V.pickProblem.map((t) => `<p class="small">${esc(t)}</p>`).join('')}<p class="small">Pick another place below.</p></div>`;
    return;
  }
  if (V.stage === 'gather') {
    if (!V.me.isHost || !V.selected || !V.selected.feasible) { el.innerHTML = ''; return; }
    const v = V.selected.venue;
    if (slotState.venueId !== v.id) slotState = { date: V.plan?.date && V.plan.date >= today() ? V.plan.date : today(), slots: null, slotId: null, venueId: v.id, auto: true };
    const allReady = V.readyCount === V.people.length;
    const slot = slotState.slots?.find((s) => String(s.slotId) === String(slotState.slotId));
    el.innerHTML = `<div class="panel"><h2>Book a table at ${esc(v.name)}</h2><p class="small mute">Table for ${V.people.length}.</p>
      <div class="seg wrap" role="tablist" style="margin-top:14px">${[0, 1, 2, 3, 4, 5, 6].map((n) => { const d = addDays(today(), n); return `<button role="tab" data-d="${d}" class="${d === slotState.date ? 'on' : ''}" aria-selected="${d === slotState.date}">${dayLabel(d, n)}</button>`; }).join('')}</div>
      ${slotState.slots ? (slotState.slots.length ? slotGroups(slotState.slots).map(([g, list]) => `<p class="small mute" style="margin:14px 0 0;font-weight:600">${esc(g)}</p><div class="slots" style="margin-top:8px">${list.map((s) => `<button class="slot ${String(s.slotId) === String(slotState.slotId) ? 'on' : ''}" data-s="${esc(s.slotId)}" ${s.availableInventory <= 0 ? 'disabled aria-label="' + esc(s.displayTime) + ', full"' : ''}>${esc(s.displayTime)}</button>`).join('')}</div>`).join('') : '<p class="mute small" style="margin:14px 0">No tables left this day. Try another day.</p>') : '<p class="faint small" style="margin:14px 0">Finding free tables…</p>'}
      ${allReady ? '' : `<p class="small" style="color:var(--warn)">Waiting for ${V.people.length - V.readyCount} more ${V.people.length - V.readyCount > 1 ? 'people' : 'person'} to choose. You can book once everyone has.</p>`}
      <button class="btn primary block" id="bk" style="height:50px" ${slotState.slotId && allReady ? '' : 'disabled'}>${slot ? `Book for ${V.people.length} at ${esc(slot.displayTime)}` : 'Pick a time'}</button>
      ${config.mode === 'fixture' ? '<p class="tiny faint" style="text-align:center;margin-top:8px">Demo booking. No real reservation is made.</p>' : ''}</div>`;
    for (const b of $$('[data-d]', el)) b.onclick = () => { slotState.date = b.dataset.d; slotState.slots = null; slotState.slotId = null; slotState.auto = b.dataset.d === V.plan?.date; loadSlots(); renderBook(); renderDock(); };
    for (const b of $$('[data-s]', el)) b.onclick = () => { slotState.slotId = b.dataset.s; renderBook(); renderDock(); };
    $('#bk').onclick = bookTable;
    if (!slotState.slots) loadSlots();
    return;
  }
  const b = V.booking;
  if (V.settlement) { el.innerHTML = ''; return; } // the "Paid to …" card replaces it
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
  // Start on the free time closest to the plan; the host can still choose another.
  if (slotState.auto && !slotState.slotId && V.plan && want.date === V.plan.date) {
    const target = new Date(`${V.plan.date}T${V.plan.time}:00+05:30`).getTime() / 1000;
    const free = slotState.slots.filter((x) => x.availableInventory > 0 && x.reservationTime);
    const best = free.sort((a, b) => Math.abs(a.reservationTime - target) - Math.abs(b.reservationTime - target))[0];
    if (best) slotState.slotId = String(best.slotId);
  }
  slotState.auto = false;
  renderBook(); renderDock();
});

// ---------------- after the meal: scan the bill, everyone taps what they had ----------------
// The host photographs the printed bill. Its lines show up for everyone; each person taps "Mine" on what
// they had (shared dishes get several names), and taxes, service and water are split between everyone.
// Then the host splits it and each person pays only their share through Swiggy.
let splitDraft = { total: '', mode: 'items' };
let scanState = { busy: false, error: '' };
let lineEdit = null; // id of the line the host is editing, or 'new'
const nameOf = (id) => V.people.find((p) => p.id === id)?.name || 'Someone';

/** Shrink and sharpen the photo in the browser before it's sent: smaller upload, better OCR. */
async function preparePhoto(file) {
  const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("That file isn't a photo")); i.src = URL.createObjectURL(file); });
  const scale = Math.min(1, 2000 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height), px = d.data;
  let lo = 255, hi = 0;
  for (let k = 0; k < px.length; k += 4) { const y = 0.299 * px[k] + 0.587 * px[k + 1] + 0.114 * px[k + 2]; px[k] = px[k + 1] = px[k + 2] = y; if (y < lo) lo = y; if (y > hi) hi = y; }
  const span = Math.max(1, hi - lo); // stretch contrast so faded thermal paper reads better
  for (let k = 0; k < px.length; k += 4) { const y = Math.min(255, Math.max(0, ((px[k] - lo) / span) * 255)); px[k] = px[k + 1] = px[k + 2] = y; }
  g.putImageData(d, 0, 0);
  return c.toDataURL('image/jpeg', 0.88);
}

function shareOf(id) {
  const all = V.people.map((p) => p.id);
  let t = 0;
  for (const l of V.lines) { const who = l.everyone ? all : l.claims; if (who.includes(id)) t += l.pricePaise / who.length; }
  return Math.round(t);
}

function renderBill() {
  const el = $('#bill');
  if (V.stage !== 'booked' || V.archived) { el.innerHTML = ''; return; }
  const host = V.people.find((p) => p.isHost), me = V.me.id, isHost = V.me.isHost;
  const lines = V.lines || [];
  const focusedId = document.activeElement?.id, keep = focusedId && $('#' + focusedId) ? { id: focusedId, v: $('#' + focusedId).value } : null;
  if (!lines.length) {
    el.innerHTML = isHost
      ? `<div class="panel scanbox"><h2>Scan the bill</h2><p class="small mute" style="margin-top:6px">When the restaurant brings the bill, take a photo of it. Every line shows up here, and everyone taps what they had.</p>
          <label class="btn primary block scanbtn ${scanState.busy ? 'busy' : ''}" style="margin-top:14px">${scanState.busy ? 'Reading the bill…' : 'Take a photo of the bill'}<input id="scanFile" type="file" accept="image/*" capture="environment" hidden ${scanState.busy ? 'disabled' : ''}></label>
          <p class="small" style="color:var(--bad);margin-top:8px">${esc(scanState.error)}</p>
          <p class="tiny faint" style="margin-top:4px">Flat, in good light, the whole bill in the photo. ${config.ai ? '' : 'Read on this computer, nothing is sent anywhere else.'} <button class="linkbtn" id="typeBill">Type it in instead</button></p>
          ${lineEdit === 'new' ? lineForm(null) : ''}</div>`
      : `<div class="panel empty"><div class="ill">🧾</div><h2>Waiting for the bill</h2><p class="mute">${esc(host?.name || 'The host')} will scan it. Then you tap what you had, and pay just your share through Swiggy.</p></div>`;
    bindBill();
    return;
  }
  const all = V.people.map((p) => p.id);
  const unclaimed = lines.filter((l) => !l.everyone && !l.claims.length);
  const sum = lines.reduce((t, l) => t + l.pricePaise, 0) + (V.scan?.adjustPaise || 0);
  const printed = V.scan?.printedTotalPaise;
  const mineTotal = shareOf(me);
  const row = (l) => {
    const who = l.everyone ? all : l.claims, mine = who.includes(me);
    const per = who.length ? l.pricePaise / who.length : 0;
    if (isHost && lineEdit === l.id) return lineForm(l);
    return `<div class="bline ${!l.everyone && !l.claims.length ? 'open' : ''}">
      <div class="bl-top"><div class="grow"><b>${esc(l.name)}</b>${l.qty > 1 ? ` <span class="mute">×${l.qty}</span>` : ''}</div><b class="num">${rs2(l.pricePaise)}</b></div>
      <div class="bl-who small">${l.everyone ? `<span class="pill plain">Split between everyone</span> <span class="mute">${rs2(Math.round(per))} each</span>` : who.length ? `${esc(andList(names(who)))}${who.length > 1 ? ` <span class="mute">(${rs2(Math.round(per))} each)</span>` : ''}` : '<span style="color:var(--warn)">Nobody yet</span>'}</div>
      <div class="bl-acts">
        ${l.tax && l.everyone ? '' : `<button class="btn sm ${mine && !l.everyone ? 'on-like' : ''}" data-claim="${esc(l.id)}" aria-pressed="${mine && !l.everyone}">${mine && !l.everyone ? '✓ Mine' : l.everyone ? 'I didn\'t have this' : 'Mine'}</button>`}
        ${!l.everyone ? `<button class="btn sm ghost" data-every="${esc(l.id)}">Everyone</button>` : ''}
        ${isHost ? `<button class="btn sm ghost" data-assign="${esc(l.id)}">Names</button><button class="btn sm ghost" data-edit="${esc(l.id)}" aria-label="Edit ${esc(l.name)}">Edit</button>` : ''}
      </div>
      ${isHost && openAssign === l.id ? `<div class="chips" style="margin-top:8px">${V.people.map((p) => `<button class="chip" data-for="${esc(p.id)}" data-line="${esc(l.id)}" aria-pressed="${who.includes(p.id) && !l.everyone}">${esc(p.name)}</button>`).join('')}${!l.everyone && l.claims.length ? `<button class="linkbtn" data-clear="${esc(l.id)}">Clear</button>` : ''}</div>` : ''}
    </div>`;
  };
  const meP = V.people.find((p) => p.id === me);
  const doneN = V.people.filter((p) => p.orderDone).length;
  el.innerHTML = `<div class="panel">
      <div class="row between"><h2>Tap what you had</h2>${isHost ? '<label class="linkbtn" style="cursor:pointer">Rescan<input id="scanFile" type="file" accept="image/*" capture="environment" hidden></label>' : ''}</div>
      <p class="small mute" style="margin-top:4px">Shared a dish? Everyone who had some taps Mine, and it's split between you. Taxes, service and water are split between everyone.</p>
      ${(V.scan?.warnings || []).length && isHost ? `<div class="switch compact warn" style="margin-top:10px">${V.scan.warnings.map((w) => `<p class="small">${esc(w)}</p>`).join('')}</div>` : ''}
      <div class="mytotal"><span>Your part so far</span><b class="num">${rs2(mineTotal)}</b></div>
      <div class="blines">${lines.map(row).join('')}</div>
      ${isHost ? (lineEdit === 'new' ? lineForm(null) : '<button class="btn sm" id="addLine" style="margin-top:10px">Add a line the scan missed</button>') : ''}
      <div style="margin-top:14px">${meP?.orderDone ? `<p class="small" style="color:var(--ok)"><b>✓ You're done.</b> <button class="linkbtn" id="oUndo">I missed something</button></p>` : '<button class="btn block" id="oFin" style="height:46px">That\'s everything I had</button>'}</div>
    </div>
    <div class="panel">
      <div class="row between"><h2>The bill</h2><span class="pill ${unclaimed.length ? 'warn' : 'ok'}">${unclaimed.length ? `${unclaimed.length} line${unclaimed.length > 1 ? 's' : ''} unclaimed` : 'Every line claimed'}</span></div>
      <div style="margin-top:8px">${V.people.map((p) => `<div class="oline">${av(p, 's')}<div class="grow"><b>${esc(p.name)}</b><div class="tiny ${p.orderDone ? '' : 'mute'}" style="${p.orderDone ? 'color:var(--ok)' : ''}">${p.orderDone ? '✓ Done' : 'Tapping…'}</div></div><span class="num small">${rs2(shareOf(p.id))}</span></div>`).join('')}</div>
      <p class="small mute" style="margin-top:8px">Lines add up to ${rs2(sum)}${printed ? `. The bill says ${rs2(printed)}.` : '.'} ${doneN}/${V.people.length} done.</p>
      ${isHost ? `<div class="splitbox"><label class="f" for="bTotal">Total on the bill</label>
        <input id="bTotal" type="number" inputmode="decimal" min="1" step="0.01" value="${esc(splitDraft.total || (printed ? printed / 100 : ''))}" placeholder="${(sum / 100).toFixed(2)}">
        <div class="row between" style="margin-top:12px"><span class="small mute">Split by</span><div class="seg"><button data-sm="items" class="${splitDraft.mode === 'items' ? 'on' : ''}">What each had</button><button data-sm="equal" class="${splitDraft.mode === 'equal' ? 'on' : ''}">Equally</button></div></div>
        <button class="btn primary block" id="bSplit" style="height:50px;margin-top:14px">Split the bill</button><p class="small" id="bErr" style="color:var(--bad)"></p></div>`
      : `<p class="small mute" style="margin-top:10px">When every line has a name, ${esc(host?.name || 'the host')} splits the bill. Then you pay just your part through Swiggy.</p>`}
    </div>`;
  if (keep && $('#' + keep.id)) { $('#' + keep.id).value = keep.v; $('#' + keep.id).focus(); }
  bindBill();
}
let openAssign = null;

function lineForm(l) {
  return `<div class="lineform"><div class="row" style="gap:8px;flex-wrap:nowrap"><input id="lfName" type="text" maxlength="60" placeholder="Dish or charge" value="${esc(l?.name || '')}" list="billMenu"><input id="lfQty" type="number" min="1" max="50" step="1" value="${l?.qty || 1}" style="width:70px" aria-label="Quantity"></div>
    <datalist id="billMenu">${(V.menuForBill || []).map((m) => `<option value="${esc(m.name)}">`).join('')}</datalist>
    <div class="row" style="gap:8px;margin-top:8px;flex-wrap:nowrap"><input id="lfPrice" type="number" inputmode="decimal" min="1" step="0.01" placeholder="Amount on the bill (₹)" value="${l ? l.pricePaise / 100 : ''}"><label class="small row" style="gap:6px;white-space:nowrap"><input id="lfShared" type="checkbox" ${l?.kind === 'shared' ? 'checked' : ''}> Everyone</label></div>
    <div class="row" style="gap:8px;margin-top:8px"><button class="btn sm primary" id="lfSave">${l ? 'Save' : 'Add line'}</button><button class="btn sm ghost" id="lfCancel">Cancel</button>${l ? `<button class="btn sm ghost" id="lfDel" style="color:var(--bad);margin-left:auto">Remove line</button>` : ''}</div>
    <p class="small" id="lfErr" style="color:var(--bad)"></p></div>`;
}

function bindBill() {
  const el = $('#bill');
  const f = $('#scanFile');
  if (f) f.onchange = guard(async () => {
    const file = f.files?.[0];
    if (!file) return;
    const again = (V.lines || []).some((l) => l.claims.length);
    if (again && !confirmTwice('rescan')) { toast('People have already tapped lines. Choose the photo again to start over.'); return; }
    scanState = { busy: true, error: '' }; renderBill();
    try { const image = await preparePhoto(file); V = await api('POST', `/sessions/${SID}/scan`, { image, replace: again }, SID); scanState = { busy: false, error: '' }; splitDraft.total = ''; }
    catch (e) { scanState = { busy: false, error: e.message }; }
    render();
  });
  if ($('#typeBill')) $('#typeBill').onclick = () => { lineEdit = 'new'; renderBill(); $('#lfName')?.focus(); };
  if ($('#addLine')) $('#addLine').onclick = () => { lineEdit = 'new'; renderBill(); $('#lfName')?.focus(); };
  if ($('#lfCancel')) $('#lfCancel').onclick = () => { lineEdit = null; renderBill(); };
  if ($('#lfName')) $('#lfName').oninput = () => { const m = (V.menuForBill || []).find((x) => x.name.toLowerCase() === $('#lfName').value.trim().toLowerCase()); if (m && !$('#lfPrice').value) $('#lfPrice').value = m.price * (Number($('#lfQty').value) || 1); };
  if ($('#lfSave')) $('#lfSave').onclick = guard(async () => {
    const body = { name: $('#lfName').value, qty: Number($('#lfQty').value) || 1, price: Number($('#lfPrice').value), kind: $('#lfShared').checked ? 'shared' : 'item' };
    if (lineEdit && lineEdit !== 'new') body.id = lineEdit;
    try { V = await api('POST', `/sessions/${SID}/line`, body, SID); } catch (e) { $('#lfErr').textContent = e.message; return; }
    lineEdit = lineEdit === 'new' ? 'new' : null; render(); if (lineEdit === 'new') $('#lfName')?.focus();
  });
  if ($('#lfDel')) $('#lfDel').onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/line-remove`, { id: lineEdit }, SID); lineEdit = null; render(); });
  const claim = (body) => guard(async () => { V = await api('POST', `/sessions/${SID}/claim`, body, SID); render(); });
  for (const b of $$('[data-claim]', el)) b.onclick = claim({ lineId: b.dataset.claim });
  for (const b of $$('[data-every]', el)) b.onclick = claim({ lineId: b.dataset.every, op: 'everyone' });
  for (const b of $$('[data-for]', el)) b.onclick = claim({ lineId: b.dataset.line, personId: b.dataset.for });
  for (const b of $$('[data-clear]', el)) b.onclick = claim({ lineId: b.dataset.clear, op: 'clear' });
  for (const b of $$('[data-assign]', el)) b.onclick = () => { openAssign = openAssign === b.dataset.assign ? null : b.dataset.assign; renderBill(); };
  for (const b of $$('[data-edit]', el)) b.onclick = () => { lineEdit = b.dataset.edit; renderBill(); $('#lfName')?.focus(); };
  if ($('#oFin')) $('#oFin').onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/orders-done`, { done: true }, SID); render(); });
  if ($('#oUndo')) $('#oUndo').onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/orders-done`, { done: false }, SID); render(); });
  if ($('#bTotal')) $('#bTotal').oninput = (e) => (splitDraft.total = e.target.value);
  for (const b of $$('[data-sm]', el)) b.onclick = () => { splitDraft.mode = b.dataset.sm; renderBill(); };
  if ($('#bSplit')) $('#bSplit').onclick = guard(async () => {
    const btn = $('#bSplit'), err = $('#bErr');
    const unclaimed = V.lines.filter((l) => !l.everyone && !l.claims.length);
    const force = splitDraft.mode === 'items' && unclaimed.length > 0;
    if (force && btn.dataset.armed !== '1') { btn.dataset.armed = '1'; btn.textContent = 'Split anyway'; err.textContent = `Nobody tapped ${andList(unclaimed.map((l) => l.name).slice(0, 3))}${unclaimed.length > 3 ? ' and more' : ''}. Splitting anyway shares ${unclaimed.length > 1 ? 'them' : 'it'} between everyone.`; return; }
    const total = splitDraft.total || (V.scan?.printedTotalPaise ? V.scan.printedTotalPaise / 100 : '');
    try { V = await api('POST', `/sessions/${SID}/bill`, { mode: splitDraft.mode, billTotal: total, force }, SID); }
    catch (e) { err.textContent = e.message; btn.dataset.armed = ''; btn.textContent = 'Split the bill'; return; }
    render(); $('#settle').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}
const armed = {};
function confirmTwice(k) { if (armed[k] && Date.now() - armed[k] < 8000) { armed[k] = 0; return true; } armed[k] = Date.now(); return false; }

function renderSettle() {
  const el = $('#settle');
  if (!V.bill) { el.innerHTML = ''; return; }
  const { settlement: st, pricing } = V.bill;
  const me = V.me.id;
  const owing = Object.values(V.payments).filter((p) => p.status !== 'nothing');
  const paid = owing.filter((p) => p.status === 'paid').length, total = owing.length;
  const nobodyPaid = paid === 0;
  const mine = st.perPerson.find((p) => p.id === me);
  const myPay = V.payments[me];
  const venue = V.selected?.venue || {};
  const g = V.bill.groupOffer;
  const name = (id) => V.people.find((x) => x.id === id)?.name || '';
  const waitingFor = V.people.filter((p) => V.payments[p.id]?.status === 'due');
  const nudge = (p) => `https://wa.me/?text=${encodeURIComponent(`${p.name}, your share for ${V.title} is ${rs2(V.payments[p.id].amountPaise)}. Pay it in Group Dine so Swiggy can pay the restaurant: ${location.origin}/s/${V.id}`)}`;
  const html = `
    ${V.settlement && !V.archived ? `<div class="confirm"><span class="tick" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><div><h2>Paid to ${esc(V.booking.venueName)}</h2><p class="mute small">${rs2(V.settlement.paidPaise)} through Swiggy Dineout Pay, in one payment. Ref ${esc(V.settlement.ref)} (demo).</p></div></div>` : ''}
    <div class="stack-card">
      <div class="row between"><h2>Your table's price</h2><span class="pill ok">${V.captured.verifiedStudents} verified students</span></div>
      <div class="stack-row"><span>Restaurant bill</span><b>${rs2(st.billTotalPaise)}</b></div>
      <div class="stack-row ${st.discountPaise ? 'ok' : ''}"><span>${esc(pricing.label)}</span><b>${st.discountPaise ? '−' + rs2(st.discountPaise) : '₹0'}</b></div>
      <div class="stack-row total"><span>Paid through Swiggy</span><b>${rs2(st.billToPayPaise)}</b></div>
      ${g ? (V.captured.verifiedStudents < g.minGuests && !V.rewards
        ? `<div class="stack-row"><span class="mute">${esc(g.label)} needs ${g.minGuests}+ verified students. This table has ${V.captured.verifiedStudents}.</span><b class="faint">–</b></div>`
        : `<div class="stack-row bonus"><span>${esc(g.label)}${V.rewards ? '' : `, once all ${total} have paid`}</span><b>${V.rewards?.released ? '+' + rs2(V.rewards.totalPaise) : `${g.percent}% back`}</b></div>`) : ''}
      ${pricing.cashback ? `<p class="tiny faint">Plus ${pricing.cashback}% cashback under Dineout's own terms (not counted here).</p>` : ''}
      ${pricing.source === 'demo' ? '<p class="tiny faint" style="margin-top:8px">Demo pricing from the restaurant\'s listed offer. With live carts on, Swiggy prices the bill itself.</p>' : ''}${pricing.note ? `<p class="tiny" style="color:var(--warn)">${esc(pricing.note)}</p>` : ''}
    </div>
    ${V.me.isHost && !V.settlement && (V.bill.checks || []).length ? `<div class="switch compact warn">${V.bill.checks.map((t) => `<p class="small">${esc(t)}</p>`).join('')}${nobodyPaid ? '<p class="small">Something wrong? <button class="linkbtn" id="reopen">Reopen the bill</button> before anyone pays.</p>' : ''}</div>` : V.me.isHost && !V.settlement && nobodyPaid ? '<p class="small mute">Something wrong? <button class="linkbtn" id="reopen">Reopen the bill</button> before anyone pays.</p>' : ''}
    ${mine && myPay && myPay.status === 'nothing' ? `<div class="panel mypay"><p class="small mute" style="margin:0">Your share</p><b class="num" style="font-size:40px;line-height:1">₹0</b><p class="small mute" style="margin-top:8px">You didn't add any dishes, so there's nothing for you to pay. If that's wrong, ask ${esc(V.people.find((p) => p.isHost)?.name || 'the host')} to reopen the bill.</p></div>` : ''}
    ${mine && myPay && myPay.status !== 'nothing' ? `<div class="panel mypay"><div class="row between" style="align-items:flex-end"><div><p class="small mute" style="margin:0">Your share</p><b class="num" style="font-size:40px;line-height:1">${rs2(mine.payPaise)}</b>${mine.discountPaise ? `<p class="small" style="color:var(--ok);margin:4px 0 0">You save ${rs2(mine.discountPaise)}</p>` : ''}</div>${myPay.status === 'paid' ? '<span class="pill ok">Paid</span>' : ''}</div>
      ${myPay.status !== 'paid' ? `<button class="btn primary block" id="payMine" style="margin-top:14px;height:54px;font-size:17px">Pay ${rs2(mine.payPaise)} with UPI</button><p class="tiny faint" style="text-align:center;margin-top:6px">Demo payment. Nothing is charged in this prototype.</p>`
        : `<p class="small" style="margin-top:10px">${myPay.coveredBy ? `${esc(V.people.find((p) => p.id === myPay.coveredBy)?.name || 'The host')} covered this for you.` : `Paid, ref ${esc(myPay.ref)}.`}${!V.settlement && waitingFor.length ? ` Waiting for <b>${esc(andList(waitingFor.map((p) => p.name)))}</b>. Swiggy pays the restaurant as soon as everyone has paid.` : ''}</p>${!V.settlement && waitingFor.length ? `<div class="row" style="margin-top:8px;gap:6px">${waitingFor.map((p) => `<a class="btn sm" target="_blank" rel="noopener" href="${nudge(p)}">Remind ${esc(p.name)}</a>`).join('')}</div>` : ''}`}</div>` : ''}
    <div class="panel"><div class="row between"><h2>Everyone's share</h2><span class="pill ${paid === total ? 'ok' : 'plain'}">${paid}/${total} paid</span></div>
      <p class="small mute">${V.settlement ? 'Everyone paid their own share. Nobody fronted the bill.' : 'Swiggy pays the restaurant as soon as everyone has paid their share.'}</p>
      <div class="shares">${st.perPerson.map((p) => { const pay = V.payments[p.id] || {}; return `<div class="share">
        ${av({ id: p.id, name: name(p.id) }, 's')}
        <div class="who"><b>${esc(name(p.id))}</b>${p.id === me ? ' <span class="faint small">(you)</span>' : ''}
          <div class="tiny mute">${p.discountPaise ? `${rs2(p.totalPaise)} bill share, −${rs2(p.discountPaise)} offer` : p.lines.length ? `${p.lines.length} dish${p.lines.length > 1 ? 'es' : ''}` : ''}</div>
          ${p.lines.length ? `<details data-k="l-${esc(p.id)}"><summary class="tiny">${p.id === me ? 'What you had' : 'What they had'}</summary><div class="tiny mute">${p.lines.map((l) => `<div>${esc(l.name)}${l.sharedWith ? ` <span class="faint">(shared by ${l.sharedWith + 1})</span>` : ''}</div>`).join('')}</div></details>` : ''}</div>
        <div class="amt"><b class="num">${rs2(p.payPaise)}</b>
          <div class="st">${pay.status === 'nothing' ? '<span class="pill plain">Nothing to pay</span>' : pay.status === 'paid' ? `<span class="pill ok">${pay.coveredBy ? 'Covered by host' : 'Paid'}</span>` : `<span class="pill warn">Due</span>${V.me.isHost && p.id !== me && !V.settlement ? `<button class="btn sm ghost" data-cover="${esc(p.id)}">Cover</button>` : ''}`}</div></div>
      </div>`; }).join('')}</div>
      <div class="share-total"><span>Total paid through Swiggy</span><b class="num">${rs2(st.payTotalPaise)}</b><span class="pill ${st.payTotalPaise === st.billToPayPaise ? 'ok' : 'bad'}">${st.payTotalPaise === st.billToPayPaise ? 'Adds up' : 'Mismatch'}</span></div></div>
    ${renderRewards()}
    ${V.me.isHost ? renderCaptured() : ''}`;
  // A finished dinner leads with the receipt above; the full breakdown folds away.
  el.innerHTML = V.archived ? `<details class="panel" data-k="full"><summary>Full breakdown: everyone's share</summary><div class="stack" style="gap:16px;margin-top:12px">${html}</div></details>` : html;
  for (const b of $$('[data-cover]', el)) b.onclick = guard(async () => {
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Pay their share?'; setTimeout(() => { if (b.isConnected) { b.dataset.armed = ''; b.textContent = 'Cover'; } }, 4000); return; }
    V = await api('POST', `/sessions/${SID}/cover`, { personId: b.dataset.cover }, SID); render();
  });
  const ro = el.querySelector('#reopen');
  if (ro) ro.onclick = guard(async () => { V = await api('POST', `/sessions/${SID}/reopen`, {}, SID); render(); $('#bill')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  const pay = el.querySelector('#payMine');
  if (pay) pay.onclick = guard(async () => { pay.disabled = true; pay.textContent = 'Paying…'; V = await api('POST', `/sessions/${SID}/pay`, {}, SID); render(); });
}

function renderRewards() {
  const r = V.rewards;
  if (!r) return '';
  if (!r.eligible) return `<div class="panel"><h2>No student group reward this time</h2><p class="mute">${esc(r.reason)}.</p></div>`;
  return `<div class="reward"><div class="row between"><h2>Student group reward</h2><span class="sim" style="color:rgba(255,255,255,.7);border-color:rgba(255,255,255,.3)">demo ledger</span></div><div class="big num">${rs2(r.totalPaise)}</div><p class="faint small">${r.percent}% of what each verified student paid through Swiggy, credited as Dine Cash.</p>
    <table style="margin-top:12px"><tbody>${r.perPerson.map((p) => `<tr><td>${esc(V.people.find((x) => x.id === p.id)?.name || p.name)}</td><td style="text-align:right" class="num">${rs2(p.rewardPaise)}${p.capped ? ' <span class="faint tiny">(max)</span>' : ''}</td></tr>`).join('')}</tbody></table>
    <p class="tiny faint" style="margin-top:12px">Paid on money that actually reached the restaurant through Swiggy, so a padded bill always costs more than it earns. Dineout can't credit wallets through MCP today; this is the proposed reward.</p></div>`;
}

/** Host-only: what this one dinner brought Swiggy. Useful in the demo for the business case. */
function renderCaptured() {
  const c = V.captured;
  return `<details class="panel" data-k="cap"><summary>What this table brought Swiggy</summary>
    <div class="captured">
      <div><b class="num">${c.verifiedStudents}</b><span>verified student users</span></div>
      <div><b class="num">${c.booked ? 1 : 0}</b><span>Dineout booking</span></div>
      <div><b class="num">${rs2(c.dineoutPayPaise)}</b><span>through Dineout Pay</span></div>
      <div><b class="num">${rs2(c.rewardsPaise)}</b><span>Dine Cash issued, spent on Swiggy</span></div>
    </div>
    <p class="tiny faint">Without this, one person books and pays and the rest of the table never touch Swiggy.</p></details>`;
}

// ---------------- phone action dock ----------------
function renderDock() {
  const el = $('#dock');
  if (!el) return;
  if (V.archived) { el.style.display = 'none'; return; }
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
    box.innerHTML = s.fake ? `<span class="pill plain" title="Real Swiggy data recorded on ${esc(s.recordedOn || '')}">Recorded Swiggy data</span>` : s.loggedIn ? '<span class="pill ok">Swiggy connected</span>' : s.operatorOnly ? '<span class="pill plain">Swiggy not connected</span>' : '<button class="btn sm primary" id="lc">Connect Swiggy</button>';
    const b = $('#lc');
    if (b) b.onclick = guard(async () => { const r = await api('POST', '/live/login'); if (r.needsAuth && r.authUrl) location.href = r.authUrl; else renderLiveBox(); });
  } catch { box.textContent = ''; }
}

boot().catch((e) => { app.innerHTML = `<div class="panel empty"><h2>Couldn't start</h2><p>${esc(e.message)}. Is the server running?</p></div>`; });
