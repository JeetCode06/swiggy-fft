import { preparePhoto } from './photo.js';
import { lineKind } from '/src/shared/billparse.js';
import { dishNameMatches } from '/src/shared/solver.js';
// Swiggy Squads UI (no framework). All user-supplied text goes through esc().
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
// Small line icons, drawn for this app (24px grid, stroke = currentColor).
const ICONS = {
  camera: '<path d="M4 8.5h3l2-3h6l2 3h3V19H4z"/><circle cx="12" cy="13" r="3.4"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="9.8" r="1.6"/><path d="M4 18l5-5 4 4 2.5-2.5L20 19"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.2"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5"/>',
  users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="16.6" cy="9.4" r="2.5"/><path d="M15.8 14.1A4.6 4.6 0 0 1 21 18.6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  receipt: '<path d="M6 3.5h12v17l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4z"/><path d="M9 8h6M9 11.5h6M9 15h3.5"/>',
  hand: '<path d="M9 11.5V5.5a1.5 1.5 0 0 1 3 0v5"/><path d="M12 10.5V9a1.5 1.5 0 0 1 3 0v2"/><path d="M15 10.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-.6a6 6 0 0 1-4.5-2.1L4.6 16.2a1.6 1.6 0 0 1 2.4-2.1L9 15.8"/>',
  rupee: '<path d="M7 4.5h10M7 8.5h10M9.5 4.5H11a4 4 0 0 1 0 8H7.5l7.5 7"/>',
  crown: '<path d="M4.5 18h15M5.5 15.2 4 7.5l4.8 3.6L12 5l3.2 6.1L20 7.5l-1.5 7.7z"/>',
  up: '<path d="M7.5 11v9h-3v-9zM7.5 11l3.8-6.6c1.4 0 2.4 1.1 2.1 2.6l-.6 3.2h5.6a1.8 1.8 0 0 1 1.8 2.1l-1.2 6A2.2 2.2 0 0 1 16.8 20H7.5"/>',
  down: '<path d="M7.5 13V4h-3v9zM7.5 13l3.8 6.6c1.4 0 2.4-1.1 2.1-2.6l-.6-3.2h5.6a1.8 1.8 0 0 0 1.8-2.1l-1.2-6A2.2 2.2 0 0 0 16.8 4H7.5"/>',
  pin: '<path d="M12 21s6.5-5.8 6.5-11A6.5 6.5 0 0 0 5.5 10c0 5.2 6.5 11 6.5 11z"/><circle cx="12" cy="10" r="2.4"/>',
  heart: '<path d="M12 19.5s-7.5-4.4-7.5-9.7A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5c0 5.3-7.5 9.7-7.5 9.7z"/>',
  link: '<path d="M10.2 13.8a3.8 3.8 0 0 0 5.4 0l2.9-2.9a3.8 3.8 0 0 0-5.4-5.4l-.9.9"/><path d="M13.8 10.2a3.8 3.8 0 0 0-5.4 0l-2.9 2.9a3.8 3.8 0 0 0 5.4 5.4l.9-.9"/>',
  store: '<path d="M4 9.5 5.5 4.5h13L20 9.5M4 9.5h16M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0M5.5 12v7.5h13V12"/><path d="M10 19.5v-4h4v4"/>',
  arrow: '<path d="M5 12h14M13.5 6.5 19 12l-5.5 5.5"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  gift: '<rect x="4" y="9.5" width="16" height="10.5" rx="1.5"/><path d="M3.5 9.5h17V7h-17zM12 7v13M12 7c-1.8-3.4-5.6-3-4.6-.1M12 7c1.8-3.4 5.6-3 4.6-.1"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14.5" rx="2.2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  spark: '<path d="M12 4v4M12 16v4M4 12h4M16 12h4M6.6 6.6l2.2 2.2M15.2 15.2l2.2 2.2M6.6 17.4l2.2-2.2M15.2 8.8l2.2-2.2"/>',
};
const ic = (n, size = 18) => `<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;
/** A row of overlapping faces. dim(p) greys someone out (not done yet); tick(p) adds a check badge. */
const faces = (people, { max = 6, size = 's', dim = () => false, tick = () => false } = {}) => {
  const shown = people.slice(0, max), more = people.length - shown.length;
  return `<span class="faces ${size}" title="${esc(people.map((p) => p.name).join(', '))}">${shown.map((p) => `<span class="av ${size} ${dim(p) ? 'dim' : ''}" style="background:${colorFor(p.id || p.personId)}" aria-hidden="true">${esc((p.name || '?').trim().slice(0, 1).toUpperCase())}${tick(p) ? '<i class="bdg"></i>' : ''}</span>`).join('')}${more > 0 ? `<span class="av ${size} more">+${more}</span>` : ''}</span>`;
};
const isReady = (p) => p.ready ?? !!(p.budget && p.diet); // others' budgets never reach this phone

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
  const rm = location.pathname.match(/^\/restaurant\/([a-f0-9]+)/);
  if (rm) return restaurantPage(rm[1]);
  landing();
}

// ---------------- the restaurant's side ----------------
// Read-only: the booking coming in, the bill, one payment through Swiggy, the student reward the
// restaurant funds, and the net payout. No names, emails or budgets. Updates until the money lands.
async function restaurantPage(sid) {
  let timer = null, shown = false;
  const draw = async () => {
    let r;
    try { r = await api('GET', `/sessions/${sid}/restaurant`); } catch (e) {
      if (shown && !/not found/i.test(e.message)) { clearTimeout(timer); timer = setTimeout(draw, 8000); return; } // a blip (say the server waking): keep the last view, try again
      app.innerHTML = `<section class="resto"><h1>Table not found</h1><p class="mute">${esc(e.message)}</p></section>`; return;
    }
    shown = true;
    const b = r.booking, when = b?.dateStr ? `${new Date(b.dateStr + 'T12:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}, ${b.displayTime}` : '';
    const at = (t) => (t ? new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '');
    const step = (state, icon, title, body) => `<li class="${state}"><span class="rs-ic">${state === 'done' ? ic('check', 16) : ic(icon, 16)}</span><div><b>${title}</b>${body ? `<div class="small mute">${body}</div>` : ''}</div></li>`;
    const payingState = r.settlement ? 'done' : r.bill ? 'on' : '';
    const rw = r.reward;
    app.innerHTML = `<section class="resto">
      <p class="tiny mute row" style="gap:6px">${ic('store', 14)}Restaurant view <span class="sim">demo</span></p>
      <h1>${esc(r.venueName || 'Your restaurant')}</h1>
      ${r.cancelled ? '<div class="switch warn"><h3>This table was cancelled</h3></div>' : ''}
      <div class="resto-net ${r.settlement ? 'in' : ''}">${r.settlement ? `<span class="small">Net to you</span><b class="num">${rs2(r.netPaise)}</b><span class="small">paid ${esc(at(r.settlement.at))}, ref ${esc(r.settlement.ref)}</span>` : `<span class="small">${r.bill ? 'Expected through Swiggy' : 'Net to you'}</span><b class="num faint">${r.bill ? rs2(r.bill.toPayPaise) : '–'}</b><span class="small">${r.bill ? `Waiting for ${r.paying.of - r.paying.paid} of ${r.paying.of} to pay` : b ? 'Arrives after the meal, in one payment' : 'No booking yet'}</span>`}</div>
      <ol class="resto-flow">
        ${step(b ? 'done' : 'on', 'calendar', 'Booking in', b ? `Table for ${b.guests}${when ? `, ${esc(when)}` : ''}<br>${esc(b.ref)}${b.simulated ? ' (demo)' : ''}, ${r.verifiedStudents} verified students` : 'Waiting for the group to pick')}
        ${step(r.bill ? 'done' : b ? 'on' : '', 'receipt', 'Bill', r.bill ? `${rs2(r.bill.totalPaise)}, split by the table in the app` : 'After the meal')}
        ${step(payingState, 'users', 'Guests pay their own shares', r.bill ? `<span class="pips">${Array.from({ length: r.paying.of }, (_, i) => `<i class="${i < r.paying.paid ? 'on' : ''}"></i>`).join('')}</span> ${r.paying.paid}/${r.paying.of}` : 'Nobody fronts the bill')}
        ${step(r.settlement ? 'done' : '', 'store', 'One payment through Swiggy', r.settlement ? rs2(r.settlement.paidPaise) : 'When the last share is in')}
      </ol>
      ${r.bill ? `<div class="panel ledger">
        <div class="stack-row"><span>Bill</span><b class="num">${rs2(r.bill.totalPaise)}</b></div>
        ${r.bill.offerPaise ? `<div class="stack-row"><span>Your Dineout Pay offer</span><b class="num">−${rs2(r.bill.offerPaise)}</b></div>` : ''}
        <div class="stack-row total"><span>${r.settlement ? 'Received' : 'Coming'} through Swiggy</span><b class="num">${rs2(r.bill.toPayPaise)}</b></div>
        ${rw && rw.paise ? `<div class="stack-row"><span class="row" style="gap:6px">${ic('gift', 15)}${rw.percent}% student reward, funded by you</span><b class="num">−${rs2(rw.paise)}</b></div>` : rw?.pending ? `<div class="stack-row"><span class="row" style="gap:6px">${ic('gift', 15)}${rw.percent}% student reward, funded by you</span><b class="faint small">after payment</b></div>` : rw?.reason ? `<div class="stack-row"><span class="mute small">No student reward: ${esc(rw.reason)}</span><b class="faint">–</b></div>` : ''}
        ${r.settlement ? `<div class="stack-row total net"><span>Net to you</span><b class="num">${rs2(r.netPaise)}</b></div>` : ''}
        <p class="tiny faint" style="margin-top:10px">Swiggy's usual Dineout fees aren't modelled. The student reward is a proposal on a demo ledger.</p>
      </div>` : ''}
    </section>`;
    clearTimeout(timer);
    if (!r.settlement && !r.cancelled) timer = setTimeout(draw, 4000);
  };
  draw();
}

// ---------------- student verification ----------------
// Simulated: production would use Swiggy's own student verification. The demo shows the one-time
// code on screen instead of emailing it. A verified browser remembers its token for the next group.
function verifyBlock(el, onReady) {
  const saved = (() => { try { return JSON.parse(store.get('student') || 'null'); } catch { return null; } })();
  let checked = false;
  const draw = (state) => {
    if (state.verified) {
      el.innerHTML = `<div class="verified"><span class="ic ok" aria-hidden="true">✓</span><div class="grow"><b>Verified student</b><div class="tiny mute">${esc(state.masked)}, ${esc(state.institution)}</div></div><button class="btn ghost sm" id="vReset">Use another email</button></div>`;
      $('#vReset', el).onclick = () => { store.set('student', ''); store.set('myName', ''); store.set('studentEmail', ''); draw({}); onReady(null); }; // someone else on this phone
      onReady(state.studentToken, state);
      // A remembered sign-in can go stale (an old browser, a reset server): check it now, not after they've typed their name.
      if (!checked) {
        checked = true;
        fetch('/api/verify/me', { headers: { 'x-student': state.studentToken } }).then((r) => {
          if (r.status !== 401 && r.status !== 403) return;
          store.set('student', '');
          draw({ email: store.get('studentEmail') || '', expired: true });
        }).catch(() => { /* offline: try when they press the button */ });
      }
      return;
    }
    el.innerHTML = `<label class="f" for="vEmail" style="margin-top:0">College email</label>
      <div class="row" style="flex-wrap:nowrap"><input id="vEmail" type="email" inputmode="email" autocomplete="email" placeholder="b250485cs@nitc.ac.in" value="${esc(state.email || '')}"><button class="btn sm" id="vSend" style="height:46px;white-space:nowrap">${state.challengeId ? 'Resend' : 'Send code'}</button></div>
      ${state.expired && !state.challengeId ? '<p class="small mute" style="margin-top:6px">Your sign-in on this phone ran out. Send a new code to carry on.</p>' : ''}
      ${state.challengeId ? `<label class="f" for="vCode">Code sent to your college email</label><div class="row" style="flex-wrap:nowrap"><input id="vCode" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code"><button class="btn sm primary" id="vOk" style="height:46px">Verify</button></div><p class="democode">Demo code <b class="num">${esc(state.demoCode)}</b></p>` : ''}
      <p class="small" id="vErr" style="color:var(--bad)"></p>`;
    onReady(null);
    $('#vSend', el).onclick = async () => {
      try { const email = $('#vEmail', el).value.trim(); const r = await api('POST', '/verify/start', { email }); store.set('studentEmail', email); draw({ ...r, email }); $('#vCode', el)?.focus(); }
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
  draw(saved?.studentToken ? { verified: true, ...saved } : { email: store.get('studentEmail') || '' });
}
/**
 * "You'll appear as Satrajit", with a Change link. The name is the one this phone used last time, else the one in the
 * college email; with neither, a name box. Falls back to a name box.
 */
function nameField(el, fromEmail, id) {
  const guess = store.get('myName') || fromEmail || '';
  let editing = !guess, value = guess;
  const draw = (err) => {
    el.innerHTML = editing
      ? `<label class="f" for="${id}">Your name</label><input id="${id}" type="text" maxlength="30" autocomplete="given-name" value="${esc(value)}" placeholder="e.g. Satrajit">${err ? `<p class="small" style="color:var(--bad);margin-top:6px">${esc(err)}</p>` : ''}`
      : `<p class="asname">You'll appear as <b>${esc(value)}</b> <button class="linkbtn" type="button">Change</button></p>`;
    if (editing) $('#' + id).oninput = (e) => (value = e.target.value);
    else el.querySelector('button').onclick = () => { editing = true; draw(); $('#' + id).focus(); };
  };
  draw();
  // typed(): anything but the email's own name, which the server works out itself (with a surname initial on clashes).
  return {
    get: () => value.trim(),
    typed: () => (value.trim() && value.trim() !== fromEmail ? value.trim() : ''),
    remember: () => { if (value.trim()) store.set('myName', value.trim()); },
    edit: (err) => { editing = true; draw(err); $('#' + id).focus(); },
  };
}

/** Server tokens live in memory; if the server restarted, ask to verify again. */
async function withStudent(fn, retry, nf) {
  try { return await fn(); } catch (e) {
    if (e.status === 403 && /Verify/.test(e.message)) { nf?.remember(); store.set('student', ''); retry(); toast('Please verify your college email again. Your name is kept.'); return null; }
    throw e;
  }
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
  <section class="hero solo">
    <div>
      <h1>One link. Nobody fronts the bill.</h1>
      <p class="lede">A table that fits every budget. Everyone pays for what they ate, through Swiggy.</p>
      ${config.mode === 'live' ? `<div class="hero-pby">${poweredBy('dineout', true)}</div>` : ''}
      <div class="panel" style="max-width:460px">
        <div id="verify"></div>
        <div id="nameBox"></div>
        <label class="f" for="ht">What's the plan?</label><input id="ht" type="text" maxlength="60" value="Dinner"><p class="tiny" id="againNote" style="color:var(--orange-ink);margin-top:6px"></p>
        <label class="f">When?</label><div class="seg wrap" id="daySeg" role="radiogroup" aria-label="Day"></div>
        <div class="row" style="margin-top:8px;flex-wrap:nowrap"><select id="hTime" aria-label="Time"></select></div>
        ${config.mode === 'live' ? `<label class="f">Where?</label><div class="seg wrap" id="locSeg" role="radiogroup" aria-label="Where">${(config.locations || []).map((l) => `<button data-loc="${esc(l.id)}" class="${l.id === config.defaultLocation ? 'on' : ''}" role="radio">Near ${esc(l.label)}</button>`).join('')}<button data-loc="here" role="radio">Near me</button></div><p class="tiny faint" id="whereHelp" style="margin-top:6px"></p>` : ''}
        <button class="btn primary block" id="go" style="margin-top:14px;height:50px" disabled>Start a group</button>
      </div>
      <p class="tiny faint" style="margin-top:12px" title="${config.live?.fake ? `Real Swiggy Dineout restaurants near NIT Calicut, recorded on ${esc(config.live.recordedOn || '')}. Table times move to the days you pick.` : ''}">A prototype for Swiggy's Food for Thought challenge, not an official Swiggy app. Student check and payments are simulated.</p>
      <div id="history" style="max-width:460px"></div>
    </div>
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
      $('#whereHelp').innerHTML = `${ic('lock', 13)} Rounded to about 1 km, never shown`;
    }, () => { $('#whereHelp').textContent = 'Location is blocked. Allow it, or pick an area.'; }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
  };
  let nf = null;
  verifyBlock($('#verify'), async (t, st) => {
    token = t; $('#go').disabled = !t; $('#nameBox').innerHTML = ''; nf = t ? nameField($('#nameBox'), st?.name, 'hn') : null;
    await loadHistory(t);
    const h = againId && (historyCache || []).find((x) => x.id === againId);
    if (h && !$('#ht').dataset.again) { $('#ht').value = h.title; $('#ht').dataset.again = '1'; $('#againNote').innerHTML = h.others.length ? `Going again with ${esc(andList(h.others))}` : ''; }
  });
  $('#go').onclick = guard(() => withStudent(async () => {
    if (!nf?.get()) { nf?.edit('Add your name.'); return; }
    nf.remember();
    const r = await api('POST', '/sessions', { hostName: nf.typed(), title: $('#ht').value, studentToken: token, location: where === 'here' ? config.defaultLocation : where, place: where === 'here' ? place : null, date: plan.date, time: plan.time, again: againId || undefined });
    store.set('tok:' + r.sessionId, r.me.token);
    location.href = '/s/' + r.sessionId;
  }, landing, nf));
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
    const sub = info.archived ? 'Were you there? Verify to see the summary.' : 'In this group on another phone? Verify to get back in.';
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
    ${(info.people || []).length ? `<div class="joinwho">${faces(info.people, { size: '' })}<span><b>${info.people.length}</b> in so far</span></div>` : ''}
    <div class="assure"><span>${ic('lock', 15)} Your budget stays private</span><span>${ic('check', 15)} College email only</span></div>
    <div class="panel"><div id="verify"></div><div id="nameBox"></div><button class="btn primary block" id="jb" style="margin-top:14px;height:50px" disabled>Join the group</button></div>
  </div></section>`;
  let token = null, nf = null;
  verifyBlock($('#verify'), (t, st) => { token = t; $('#jb').disabled = !t; $('#nameBox').innerHTML = ''; nf = t ? nameField($('#nameBox'), st?.name, 'jn') : null; });
  $('#jb').onclick = guard(() => withStudent(async () => {
    let r;
    try { r = await api('POST', `/sessions/${SID}/join`, { name: nf?.typed() || '', studentToken: token }); }
    catch (e) { if (e.status === 409 || e.status === 400) { nf?.edit(e.message); return; } throw e; }
    nf?.remember();
    store.set('tok:' + SID, r.me.token);
    if (r.rejoined) toast("You're already in this group, so we signed you back in.");
    session(SID);
  }, joinScreen, nf));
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
  const shut = new Set($$('details[data-k]:not([open])').map((d) => d.dataset.k)); // a panel someone closed stays closed
  renderInner();
  for (const d of $$('details[data-k]')) { if (open.has(d.dataset.k)) d.open = true; else if (shut.has(d.dataset.k)) d.open = false; }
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
    <p class="mute small" style="margin-top:6px">${cancelled ? `${esc(V.title)} won't go ahead.${V.booking?.mode === 'live' ? ' If a real table was booked, cancel it in the Swiggy app.' : ''}` : `Next time's picks start from what you ate.`}</p>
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
      ${(() => { const ate = me.lines.filter((l) => !V.bill.items.find((i) => i.id === l.itemId)?.shared); return ate.length ? `<div class="rc-ate">${ate.map((l) => `<span class="chip sm">${esc(l.name)}${l.sharedWith ? ` <span class="faint">÷${l.sharedWith + 1}</span>` : ''}</span>`).join('')}<span class="chip sm dashed">+ tax share</span></div>` : ''; })()}
    </div>
    <div class="rc-table">
      <div class="rc-flow">${faces(V.people, { max: 8, tick: () => true })}${ic('arrow', 18)}<span class="rc-store">${ic('store', 18)}</span><b class="num">${rs2(st.billToPayPaise)}</b></div>
      <p class="tiny mute">One Swiggy payment to ${esc(b.venueName || 'the restaurant')}. Nobody fronted the bill.${V.settlement?.ref ? ` Ref ${esc(V.settlement.ref)} (demo)` : ''}</p>
    </div>
    ${swiggyStrip()}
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
  const text = `We just ate at ${V.booking?.venueName || 'a restaurant'} and split it on Swiggy Squads. Everyone paid their own share through Swiggy${saved ? `, and I saved ${rs2(saved)}` : ''}.`;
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
  const againLine = V.again?.names?.length ? `<p class="small" style="margin:0 0 10px">Last time: <b>${esc(andList(V.again.names))}</b>. <a href="https://wa.me/?text=${encodeURIComponent(`Same again? Join ${V.title} on Swiggy Squads: ${link}`)}" target="_blank" rel="noopener">Send them the link</a></p>` : '';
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
    gone = true; // before the call: the group's own update would otherwise say the host took us off
    try { await api('POST', `/sessions/${SID}/leave`, {}, SID); } catch (e) { gone = false; throw e; }
    store.set('tok:' + SID, '');
    app.innerHTML = `<div class="panel empty"><div class="ill">👋</div><h2>You left ${esc(V.title)}</h2><p class="mute">The group has been told. Plans change.</p><a class="btn primary" href="/" style="margin-top:12px">Start a new group</a></div>`;
  });
}

function renderMembers() {
  const ready = isReady;
  $('#members').innerHTML = `<div class="row between"><h2>Who's coming</h2><span class="pill ${V.readyCount === V.people.length ? 'ok' : 'plain'}">${V.readyCount}/${V.people.length} ready</span></div>
    <div style="margin-top:6px">` +
    (V.notice && Date.now() - V.notice.at < 15 * 60e3 ? `<p class="small" style="color:var(--warn);margin:6px 0">${esc(V.notice.text)}</p>` : '') +
    V.people.map((p) => `<div class="person">${av(p)}<div class="grow"><div class="nm">${esc(p.name)}${p.id === V.me.id ? ' <span class="faint small">(you)</span>' : ''}${p.isHost ? `<span class="hostmark" title="Host: makes the final pick">${ic('crown', 15)}</span>` : ''}${p.verified ? `<span class="vmark" title="Verified student">${ic('check', 12)}</span>` : ''}</div></div>${ready(p) ? `${markFor(p.diet)}<span class="pill ok">Ready</span>` : `<span class="tiny faint row" style="gap:6px">Choosing <span class="dots"><i></i><i></i><i></i></span></span>${p.id !== V.me.id && V.stage === 'gather' ? `<a class="btn ghost sm" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`${p.name}, add your budget and diet for ${V.title} so we can book: ${location.origin}/s/${V.id}`)}">Nudge</a>` : ''}`}${V.me.isHost && !p.isHost && !V.bill && !V.archived ? `<button class="x" data-remove="${esc(p.id)}" aria-label="Remove ${esc(p.name)}" title="Remove from group">✕</button>` : ''}</div>`).join('') + '</div>' +
    (!V.bill && !V.archived ? `<button class="btn ghost sm" id="exitBtn" style="margin-top:10px;color:var(--bad)">${V.me.isHost ? 'Cancel plan' : "I can't make it"}</button>${V.booking && !V.me.isHost ? '' : ''}` : '');
  bindExit();
  for (const b of $$('[data-remove]')) b.onclick = guard(async () => {
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Remove?'; b.style.width = 'auto'; setTimeout(() => { if (b.isConnected) { b.dataset.armed = ''; b.textContent = '✕'; } }, 3000); return; }
    V = await api('POST', `/sessions/${SID}/remove`, { personId: b.dataset.remove }, SID); render();
  });
}

// ---------------- my choices ----------------
const BUDGET_MIN = 50, BUDGET_MAX = 3000;
let draft = { budget: 300, diet: null, cuisines: [], cravings: [], avoid: [], wants: [], times: [] };
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const minutes = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
/** Times to offer around the plan: an hour before to an hour and a half after, every half hour. */
const timeChoices = () => { const p = minutes(V.plan?.time || '20:00'); const out = []; for (let m = p - 60; m <= p + 90; m += 30) if (m >= 11 * 60 + 30 && m <= 23 * 60) out.push(hhmm(m)); return out; };
/** Does a table time suit this person? No times picked means any time; otherwise within 15 minutes of one they picked. */
const suits = (p, t) => !(p.times || []).length || p.times.some((x) => Math.abs(minutes(x) - minutes(t)) <= 15);
let dirty = false;
const DIET_LABEL = { veg: 'Vegetarian', egg: 'Eggetarian', jain: 'Jain', nonveg: 'Eats anything', meat: 'Non-veg only' };
const DIET_HINT = { veg: 'No meat, fish or egg', egg: 'Vegetarian plus egg', jain: 'No onion, garlic or root veg', nonveg: 'Veg or non-veg, no restrictions', meat: 'Main dish must have meat or fish' };
const markFor = (d) => mark(d === 'jain' ? 'veg' : d === 'meat' ? 'nonveg' : d);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
/** A wished-for dish that no menu we can see lists (only meaningful when some places have menus). */
const unseen = (w) => (V?.dishNames || []).length > 0 && !V.dishNames.some((n) => dishNameMatches(w, n));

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
  if (mine?.budget) draft = { budget: mine.budget, diet: mine.diet, cuisines: mine.cuisines || [], cravings: mine.cravings || [], avoid: mine.avoid || [], wants: mine.wants || [], times: mine.times || [] };
  el.innerHTML = `
    <h2>Your choices</h2>
    <label class="f" for="ask">Craving something? <span class="orhint">any one is enough</span></label>
    <div class="row" style="flex-wrap:nowrap"><input id="ask" type="text" maxlength="200" placeholder="Biryani, or 'veg, under 250'" list="dishes" autocomplete="off" enterkeyhint="done"><button id="askBtn" class="btn sm" style="height:46px;white-space:nowrap">Add</button></div>
    <datalist id="dishes"></datalist>
    <p class="tiny" id="askNote" aria-live="polite" style="min-height:1em"></p>
    <div class="chips" id="wants"></div>
    <p class="small wantsnote" id="wantsNote"></p>
    <div id="lastTime"></div>
    <label class="f" for="bud">Your max <span class="lockchip" title="Only the app sees your number">${ic('lock', 12)} private</span></label>
    <div class="budget"><b id="budv"></b><span class="faint">incl. tax</span></div>
    <input id="bud" type="range" min="${BUDGET_MIN}" max="${BUDGET_MAX}" step="10" aria-describedby="budv">
    <label class="f">You eat</label>
    <div class="chips" id="diets">${Object.keys(DIET_LABEL).filter((k) => config.diets[k]).map((k) => `<button class="chip" data-k="${k}" aria-pressed="false" title="${esc(DIET_HINT[k])}">${markFor(k)}${esc(DIET_LABEL[k])}</button>`).join('')}</div>
    <p class="tiny faint" id="dietHint"></p>
    <label class="f" for="cuisQ">Cuisines <span class="orhint">any one is enough</span></label>
    <input id="cuisQ" type="search" class="psearch" placeholder="Search ${config.cuisines.length} cuisines: Arabian, Momos, Bengali…" autocomplete="off">
    <div class="chips" id="cuis"></div>
    <label class="f" for="cravsQ">Moods <span class="orhint">any one is enough</span></label>
    <input id="cravsQ" type="search" class="psearch" placeholder="Search ${config.cravings.length} moods: smoky, tangy, comfort…" autocomplete="off">
    <div class="chips" id="cravs"></div>
    <label class="f">When suits you? <span class="orhint">any one is enough</span></label>
    <div class="chips" id="times"></div>
    <p class="tiny faint" id="timesNote"></p>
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
    const tc = [...new Set([...timeChoices(), ...draft.times])].sort();
    $('#times').innerHTML = tc.map((t) => `<button class="chip" data-t="${t}" aria-pressed="${draft.times.includes(t)}">${esc(fmtTime(t))}</button>`).join('');
    $('#timesNote').textContent = draft.times.length ? `The host sees which table times suit the most people.` : 'None picked: any time works for you.';
    $('#wants').innerHTML = [
      ...draft.wants.map((w, i) => `${i ? '<span class="orsep" aria-hidden="true">or</span>' : ''}<button class="chip on ${unseen(w) ? 'unseen' : ''}" data-w="${i}" aria-label="Remove ${esc(w)}">${esc(w)} <span aria-hidden="true">✕</span></button>`),
      ...draft.avoid.map((a, i) => `<button class="chip" data-a="${i}" aria-label="Remove not ${esc(a)}">Not ${esc(a)} <span aria-hidden="true">✕</span></button>`),
    ].join('');
    const missing = draft.wants.filter(unseen);
    $('#wantsNote').innerHTML = !missing.length ? '' : missing.length < draft.wants.length
      ? `${ic('info', 14)}<span>No menu nearby lists ${esc(andList(missing))}. Your other ${draft.wants.length - missing.length > 1 ? 'picks are' : 'pick is'} on menus, and any one is enough.</span>`
      : `${ic('info', 14)}<span>No menu nearby lists ${esc(andList(missing))}. Places without a menu online count ${missing.length > 1 ? 'them' : 'it'} as a maybe.</span>`;
    for (const b of $$('#wants [data-w]', el)) b.onclick = () => { draft.wants.splice(Number(b.dataset.w), 1); touch(); sync(); };
    for (const b of $$('#wants [data-a]', el)) b.onclick = () => { draft.avoid.splice(Number(b.dataset.a), 1); touch(); sync(); };
  };
  $('#bud').oninput = (e) => { draft.budget = Number(e.target.value); $('#budv').textContent = rs(draft.budget); touch(); };
  $('#diets').onclick = (e) => { const b = e.target.closest('.chip'); if (b) { draft.diet = b.dataset.k; touch(); sync(); } };
  const toggle = (arr) => (e) => { const b = e.target.closest('.chip'); if (!b) return; const k = b.dataset.k, i = draft[arr].indexOf(k); if (i >= 0) draft[arr].splice(i, 1); else { draft[arr].push(k); if (arr === 'cravings') draft.avoid = draft.avoid.filter((x) => x !== k); } touch(); sync(); };
  const more = (e) => { const m = e.target.closest('[data-more]'); if (m) { pickerOpen[m.dataset.more] = !pickerOpen[m.dataset.more]; sync(); return true; } return false; };
  $('#cuis').onclick = (e) => { if (!more(e)) toggle('cuisines')(e); };
  $('#cravs').onclick = (e) => { if (!more(e)) toggle('cravings')(e); };
  $('#times').onclick = (e) => { const b = e.target.closest('[data-t]'); if (!b) return; const t = b.dataset.t, i = draft.times.indexOf(t); if (i >= 0) draft.times.splice(i, 1); else draft.times.push(t); touch(); sync(); };
  $('#cuisQ').oninput = () => drawPicker('cuis', config.cuisines, draft.cuisines, (c) => c);
  $('#cravsQ').oninput = () => drawPicker('cravs', config.cravings, draft.cravings, cap);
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
      let r = exact ? { wants: [exact], understood: true, notes: [] } : await api('POST', '/parse', { text });
      // "Chicken Katsu Ramen": a dish we don't know by name. Keep it whole rather than as bits ("Ramen", "chicken").
      if (!exact && (r.notes || []).some((n) => /Didn't use/i.test(n)) && /^[a-z][a-z '&()-]{2,40}$/i.test(text) && text.split(/\s+/).length <= 5 && !/\b(under|below|upto|veg|vegan|jain|non|not|no|without|budget|rs|spicy|sweet)\b/i.test(text))
        r = { wants: [text.replace(/\b[a-z]/g, (c) => c.toUpperCase())], understood: true, notes: [] };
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
  V = await api('PUT', `/sessions/${SID}/me`, { budget: draft.budget, diet: draft.diet, cuisines: draft.cuisines, cravings: draft.cravings, avoid: draft.avoid, wants: draft.wants, times: draft.times }, SID);
  dirty = false;
  $('#saveNote').innerHTML = `<span style="color:var(--ok)">${ic('check', 14)} Saved</span>`;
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

// Swiggy's attribution, per mcp.swiggy.com/builders/docs/operate/brand-guidelines: the official square logo,
// then the exact phrase, on the content that came from that service and nowhere else. Demo restaurants,
// demo bookings and simulated payments never get one. The logo is decorative because the phrase is read.
const BRANDS = { dineout: 'Dineout', swiggy: 'Swiggy' };
const poweredBy = (svc, big = false) => `<div class="pby${big ? ' lg' : ''}"><img src="/brand/${svc}-logo-square.png" alt="" width="${big ? 32 : 24}" height="${big ? 32 : 24}" decoding="async"><span>Powered by ${BRANDS[svc]}</span></div>`;
const fromDineout = (v) => v?.source === 'live';

const menuBadge = (v) => v.demo ? '<span class="sim demo-tag" title="A made-up restaurant with a made-up menu, here so every dish has somewhere to go. Its table booking is simulated.">Demo restaurant</span>'
  : v.source === 'fixture' ? '<span class="sim">demo menu</span>'
  : v.menuSource === 'structured' ? '<span class="pill ok" title="Dishes and prices from this restaurant\'s Swiggy delivery menu">Real menu</span>'
  : v.menuStatus === 'pending' ? '<span class="sim">loading menu…</span>' : '<span class="sim" title="No matching Swiggy menu found">spend estimated</span>';
const dishList = () => [...new Set([...(V?.dishNames || []), ...(config.dishNames || [])])]; // today's real menus first, then the full catalog
const ringFor = (sat) => (sat >= 0.99 ? 'var(--ok)' : sat >= 0.5 ? 'var(--egg)' : 'var(--bad)');
function venueCard(r, rank) {
  const v = r.venue, isSel = V.selectedVenueId === v.id, o = r.offer;
  const flag = isSel ? '<span class="pill ok flag">Your group\'s pick</span>' : rank === 0 ? `<span class="pill ok flag">Best fit for all ${r.perPerson.length}</span>` : '';
  const offer = o ? (o.eligible
    ? `<div class="offer ok" title="Student group reward${r.offerNudged ? ', with small upgrades that stay inside budgets' : ''}">${ic('gift', 17)}<b>${o.percent}% back</b><span>≈ ${rs(o.estReward)} for the table</span></div>`
    : `<div class="offer" title="Student group reward: unlocks with more verified students and spend">${ic('gift', 17)}<b>${o.percent}% back</b><span class="need">${o.needGuests ? `<span>${ic('users', 14)} +${o.needGuests}</span>` : ''}${o.needSpend ? `<span>${ic('rupee', 14)} +${rs(o.needSpend).slice(1)}</span>` : ''}</span><span class="tiny faint">to unlock</span></div>`) : '';
  // What the card shows instead of sentences: spend range, wishes met, diet check.
  const tight = r.perPerson.filter((pp) => pp.tight ?? (pp.budget && pp.cost / pp.budget > 0.9));
  const wantN = r.perPerson.reduce((t, pp) => t + pp.satisfied.length + pp.missed.length, 0), gotN = r.perPerson.reduce((t, pp) => t + pp.satisfied.length, 0);
  const askVeg = r.perPerson.some((pp) => pp.dietUnverified);
  const facts = `<div class="facts">
      ${tight.length ? `<span class="fact warn" title="Close to their limit">${ic('rupee', 14)}Tight for ${esc(andList(tight.map((t) => t.name)))}</span>` : `<span class="fact ok">${ic('check', 14)}Inside every budget</span>`}
      ${wantN ? `<span class="fact ${gotN ? 'ok' : ''}">${ic('heart', 14)}${gotN}/${wantN} wishes</span>` : ''}
      ${askVeg ? `<span class="fact warn" title="No menu online, so diets can't be checked">${mark('veg')}Ask about veg</span>` : ''}
    </div>`;
  return `<article class="venue ${isSel ? 'sel' : rank === 0 ? 'best' : ''}">
    <div class="top"><div>${flag}<h3>${esc(v.name)}</h3><div class="meta">${v.rating ? `<span class="rating">★ ${v.rating}</span>` : ''}<span>${esc((v.cuisines || []).join(', '))}</span>${v.area ? `<span>${esc(v.area)}</span>` : ''}${v.distance ? `<span>${esc(v.distance)}</span>` : ''}${menuBadge(v)}</div>${o || (v.offers || []).length ? `<div class="stack-offers" aria-label="Offers that stack">${o ? `<span class="pill reward-pill">${ic('gift', 14)}${o.percent}% student reward</span>` : ''}${(v.offers || []).map((x) => `${o ? '<span class="plus" aria-hidden="true">+</span>' : ''}<span class="pill plain">Dineout's ${esc(x)}</span>`).join('')}</div>` : ''}${fromDineout(v) ? poweredBy('dineout') : ''}</div>
      <div class="fit"><b class="num">${r.compat}%</b><span>group fit</span></div></div>
    <div class="body"><div class="plate" aria-label="Each person's likely spend">${r.perPerson.map((pp) => `<div class="who" title="${esc(pp.name)}: about ${rs(pp.cost)}${pp.budget ? ` of ${rs(pp.budget)}` : ''}, ${pp.satisfied.length} of ${pp.satisfied.length + pp.missed.length} wishes">${av({ id: pp.personId, name: pp.name }, '', ringFor(pp.sat))}<span class="lbl">${esc(pp.name)}</span><span class="pc num">${rs(pp.cost)}</span></div>`).join('')}</div>
      ${facts}
      <div class="avail" data-avail="${esc(v.id)}">${availHtml(v.id)}</div>
      ${(v.menuImages || []).length ? `<div class="menupics" aria-label="Menu photos">${v.menuImages.slice(0, 8).map((m, i) => `<button class="pic" data-pics="${esc(v.id)}" data-i="${i}" aria-label="Open menu photo ${i + 1}"><img loading="lazy" src="${esc(m.url)}" alt="" onerror="const s=this.closest('.menupics');this.closest('.pic').remove();if(s&&!s.querySelector('.pic'))s.remove()"></button>`).join('')}<span class="tiny faint">Menu photos from Swiggy</span></div>` : ''}
      <details data-k="o-${esc(v.id)}" style="margin-top:12px"><summary>Details</summary><ul class="why">${r.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>${fromDineout(v) && v.menuSource === 'structured' ? poweredBy('swiggy') : ''}<div class="orders">
      ${r.perPerson.map((pp) => `<div class="order">${av({ id: pp.personId, name: pp.name }, 's')}<div class="items"><b>${esc(pp.name)}</b>${pp.meal.items.map((i) => `<div>${mark(i.diet)}${esc(i.name)}</div>`).join('')}<div class="prefs">${pp.satisfied.map((p) => `<span class="pill ok">${esc(p.label)}</span>`).join('')}${pp.missed.map((p) => `<span class="pill warn">${esc(p.note || `No ${p.label}`)}</span>`).join('')}</div></div><div class="cost">${rs(pp.cost)}${pp.budget ? `<span>of ${rs(pp.budget)}</span>` : ''}</div></div>`).join('')}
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
  const ppl = (ids) => ids.map((id) => V.people.find((p) => p.id === id)).filter(Boolean);
  const tally = [votes.likes.length ? `<span class="vt ok" title="Works for ${esc(andList(names(votes.likes)))}">${ic('up', 15)}${faces(ppl(votes.likes), { size: 'xs' })}</span>` : '', votes.nos.length ? `<span class="vt bad" title="Not for ${esc(andList(names(votes.nos)))}">${ic('down', 15)}${faces(ppl(votes.nos), { size: 'xs' })}</span>` : ''].filter(Boolean).join('');
  return `<div class="foot votes">
    <div class="vtally small">${tally || '<span class="faint tiny">No votes yet</span>'}${been ? `<span class="vt been">${ic('clock', 14)}Been here ${esc(new Date(been.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }))}</span>` : ''}</div>
    <div class="vbtns">
      <button class="btn sm ${yes ? 'on-like' : ''}" data-vote="${esc(v.id)}" data-val="${yes ? 'clear' : 'like'}" aria-pressed="${yes}">${ic('up', 15)}${yes ? 'Works for me' : 'Works for me'}</button>
      <button class="btn sm ${no ? 'on-no' : 'ghost'}" data-vote="${esc(v.id)}" data-val="${no ? 'clear' : 'no'}" aria-pressed="${no}">${ic('down', 15)}Not for me</button>
      ${V.me.isHost ? `<button class="btn sm ${isSel ? '' : 'primary'}" data-select="${esc(v.id)}" data-nos="${votes.nos.length}" ${isSel || waiting ? 'disabled' : ''} title="${waiting ? 'You can pick once everyone has chosen' : ''}">${isSel ? 'Picked' : 'Pick this'}</button>` : ''}
    </div>
  </div>`;
}

/** Who has voted on any place on the list. */
function votedSet() {
  const ids = new Set(V.solution.ranked.map((r) => r.venue.id));
  return new Set(V.people.filter((p) => Object.entries(V.votes).some(([vid, x]) => ids.has(vid) && (x.likes.includes(p.id) || x.nos.includes(p.id)))).map((p) => p.id));
}

function renderResults() {
  const el = $('#results');
  const lq = $('#lq'), keepQ = lq?.value || '', keepFocus = document.activeElement === lq;
  if (V.archived) { el.innerHTML = ''; return; }
  if (V.stage !== 'gather') { el.innerHTML = ''; return; }
  const { ranked, rejected } = V.solution;
  if (V.readyCount === 0) {
    el.innerHTML = `<div class="panel ghosts"><div class="gcard-list" aria-hidden="true">${[92, 74, 61].map((n) => `<div class="gcard"><i></i><i class="s"></i><b>${n}%</b></div>`).join('')}</div><h2>Places show up as people choose</h2><div class="row" style="justify-content:center;margin-top:10px">${faces(V.people, { size: '', dim: (p) => !isReady(p) })}<span class="small mute">0/${V.people.length} chosen</span></div></div>`;
    return;
  }
  const ls = V.liveStatus;
  const liveBanner = config.mode !== 'live' ? '' : !ls ? '<div class="switch warn"><h3>Showing demo restaurants.</h3><p class="small">Click "Connect Swiggy" at the top to load real restaurants near NIT Calicut with their real menus.</p></div>'
    : ls.state === 'searching' ? '<div class="switch ok"><h3>Finding real restaurants near you…</h3></div>'
    : ls.state === 'menus' ? `<div class="switch ok"><h3>Loading real restaurants: ${ls.done} of ${ls.total} ready</h3><div class="loadbar"><i style="width:${Math.round((ls.done / Math.max(1, ls.total)) * 100)}%"></i></div></div>`
    : ls.state === 'error' ? `<div class="switch bad"><h3>Couldn't load real restaurants.</h3><p class="small">${esc(ls.message)} Showing demo restaurants instead.</p></div>`
    : `${ranked.some((r) => fromDineout(r.venue)) ? poweredBy('dineout', true) : ''}<p class="srcline" title="${esc(`${ls.real} with real menus; the rest use spend estimated from cost for two.${ls.skipped ? ` Skipped ${ls.skipped} with no menu or price.` : ''}${ls.noAddress ? ' Add a delivery address in the Swiggy app to get menus.' : ''}${V.liveAddress ? ` Dish lists for your saved address "${V.liveAddress.label}".` : ''}`)}">${ic('store', 14)}<span><b>${ls.total}</b> Dineout places ${esc(ls.where || '')}</span><span class="dot" aria-hidden="true"></span><span><b>${ls.real}</b> real menus</span>${V.demoPlaces ? `<span class="dot" aria-hidden="true"></span><span title="Made-up restaurants, each marked Demo restaurant, so any dish has somewhere to go"><b>${V.demoPlaces}</b> demo places</span>` : ''}${config.live?.fake ? `<span class="dot" aria-hidden="true"></span><span>recorded ${esc(config.live.recordedOn || '')}</span>` : ''}</p>`;
  if (ls && ['searching', 'menus'].includes(ls.state) && !ranked.length && !rejected.length) { el.innerHTML = liveBanner; return; }
  const crew = (V.crew?.together || [])[0];
  const crewCard = crew ? `<div class="crewline">${faces(crew.names.map((n) => V.people.find((p) => p.name === n) || { id: n, name: n }), { size: 'xs' })}${ic('clock', 15)}<span>Last time together: <b>${esc(crew.venueName || 'a restaurant')}</b>, ${esc(new Date(crew.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }))}</span></div>` : '';
  const searchBar = config.mode === 'live' && V.me.isHost ? `<form class="rsearch" id="lform" role="search"><input id="lq" type="search" placeholder="Search Dineout: a restaurant, dish or area" maxlength="60" aria-label="Search restaurants"><button id="lsearch" class="btn primary">Search</button></form>` : '';
  const hostP = V.people.find((p) => p.isHost);
  const votedIds = votedSet();
  let html = searchBar + liveBanner + crewCard + `<div class="reshead"><h2>${ranked.length ? `${ranked.length} place${ranked.length > 1 ? 's work' : ' works'} for everyone` : 'Nothing works for everyone yet'}</h2>
      <div class="chosen">${faces(V.people, { dim: (p) => !isReady(p), tick: isReady, max: 8 })}<span class="small mute">${V.readyCount}/${V.people.length} chosen</span></div></div>
    ${ranked.length ? `<div class="pickbar ${V.me.isHost && V.readyCount === V.people.length ? 'go' : ''}">${ic('crown', 16)}${hostP ? av(hostP, 's') : ''}<span><b>${V.me.isHost ? 'You pick' : `${esc(hostP?.name || 'Host')} picks`}</b></span><span class="grow"></span>${ic('up', 15)}${faces(V.people, { size: 'xs', dim: (p) => !votedIds.has(p.id), max: 8 })}<span class="small mute">${votedIds.size}/${V.people.length}</span></div>` : ''}`;
  html += ranked.length ? ranked.map(venueCard).join('') : `<div class="switch bad"><h3>No place meets every budget and diet yet.</h3>${(V.unlock || []).length ? `<div class="fixes">${[...new Map([...V.unlock].sort((x, y) => x.need - y.need).map((h) => [h.name, h])).values()].map((h) => { const p = V.people.find((x) => x.name === h.name) || { id: h.name, name: h.name }; return `<div class="fix">${av(p, 's')}<b>${esc(h.name)}</b>${h.has ? `<span class="from">${rs(h.has)}</span>` : '<span class="from">needs</span>'}${ic('arrow', 14)}<b class="num">${rs(h.need)}</b><span class="opens">opens ${esc(h.venueName)}</span></div>`; }).join('')}</div>` : ''}</div>`;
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
    const timed = V.people.some((p) => (p.times || []).length);
    const slotTime = (s) => (s.reservationTime ? new Date(s.reservationTime * 1000).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }) : null);
    const suitN = (s) => { const t = slotTime(s); return t ? V.people.filter((p) => suits(p, t)).length : V.people.length; };
    const away = slot && timed ? V.people.filter((p) => !suits(p, slotTime(slot) || '00:00')) : [];
    el.innerHTML = `<div class="panel"><h2>Book a table at ${esc(v.name)}</h2>${fromDineout(v) ? poweredBy('dineout', true) : ''}<div class="row" style="gap:8px;margin-top:8px">${faces(V.people, { max: 8 })}<span class="small mute">Table for ${V.people.length}</span></div>
      <div class="seg wrap" role="tablist" style="margin-top:14px">${[0, 1, 2, 3, 4, 5, 6].map((n) => { const d = addDays(today(), n); return `<button role="tab" data-d="${d}" class="${d === slotState.date ? 'on' : ''}" aria-selected="${d === slotState.date}">${dayLabel(d, n)}</button>`; }).join('')}</div>
      ${slotState.slots ? (slotState.slots.length ? slotGroups(slotState.slots).map(([g, list]) => `<p class="small mute" style="margin:14px 0 0;font-weight:600">${esc(g)}</p><div class="slots" style="margin-top:8px">${list.map((s) => { const n = suitN(s); return `<button class="slot ${String(s.slotId) === String(slotState.slotId) ? 'on' : ''}" data-s="${esc(s.slotId)}" ${s.availableInventory <= 0 ? 'disabled aria-label="' + esc(s.displayTime) + ', full"' : `aria-label="${esc(s.displayTime)}, suits ${n} of ${V.people.length}"`}>${esc(s.displayTime)}${timed ? `<span class="suit ${n === V.people.length ? 'all' : ''}">${n}/${V.people.length}</span>` : ''}</button>`; }).join('')}</div>`).join('') : '<p class="mute small" style="margin:14px 0">No tables left this day. Try another day.</p>') : '<p class="faint small" style="margin:14px 0">Finding free tables…</p>'}
      ${away.length ? `<p class="small row" style="color:var(--warn);gap:8px">${faces(away, { size: 'xs' })}${esc(fmtTime(slotTime(slot)))} doesn't suit ${esc(andList(away.map((p) => p.name)))}</p>` : slot && timed ? `<p class="small row" style="color:var(--ok);gap:6px">${ic('check', 14)}${esc(slot.displayTime)} suits everyone</p>` : ''}
      ${allReady ? '' : `<p class="small row" style="color:var(--warn);gap:8px">${faces(V.people.filter((p) => !isReady(p)), { size: 'xs' })}Still choosing</p>`}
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
  el.innerHTML = `<div class="confirm"><span class="tick" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><div><h2>Table booked at ${esc(b.venueName)}</h2><p class="mute small">${b.dateStr ? esc(new Date(b.dateStr + 'T12:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })) + ', ' + esc(b.displayTime) + '. ' : ''}${b.guests} people. Booking ${esc(b.orderId || '')}${b.mode === 'simulated' ? ' (demo)' : ''}</p>${b.mode === 'live' ? poweredBy('dineout') : ''}</div></div>`;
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
    const n = (x) => { const t = new Date(x.reservationTime * 1000).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }); return V.people.filter((p) => suits(p, t)).length; };
    const best = free.sort((a, b) => n(b) - n(a) || Math.abs(a.reservationTime - target) - Math.abs(b.reservationTime - target))[0]; // suits the most people, then nearest the plan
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

const isTax = (l) => l.kind === 'tax';
/** Someone's part so far, the way the split works it out: their dishes, plus tax and charges in proportion to them. */
function shareOf(id) {
  const all = V.people.map((p) => p.id), dishes = (V.lines || []).filter((l) => !isTax(l));
  let food = 0;
  for (const l of dishes) { const who = l.everyone ? all : l.claims; if (who.includes(id)) food += l.pricePaise / who.length; }
  const dishSum = dishes.reduce((t, l) => t + l.pricePaise, 0);
  const total = V.scan?.printedTotalPaise || (V.lines || []).reduce((t, l) => t + l.pricePaise, 0) + (V.scan?.adjustPaise || 0);
  return Math.round(food + (dishSum ? ((total - dishSum) * food) / dishSum : 0));
}

function renderBill() {
  const el = $('#bill');
  if (V.stage !== 'booked' || V.archived) { el.innerHTML = ''; return; }
  const host = V.people.find((p) => p.isHost), me = V.me.id, isHost = V.me.isHost;
  const lines = V.lines || [];
  const focusedId = document.activeElement?.id, keep = focusedId && $('#' + focusedId) ? { id: focusedId, v: $('#' + focusedId).value } : null;
  if (!lines.length) {
    const art = `<div class="billart ${scanState.busy ? 'reading' : ''}" aria-hidden="true"><div class="paper"><i></i><i></i><i></i><i class="s"></i><i class="t"></i></div>${scanState.busy ? '<span class="beam"></span>' : ''}</div>`;
    el.innerHTML = isHost
      ? `<div class="panel scanbox">${art}<h2>${scanState.busy ? 'Reading the bill…' : 'Scan the bill'}</h2>${scanState.busy ? `<p class="small mute" id="scanProg" style="margin-top:4px">${esc(scanState.prog || 'Reading it, then checking it adds up.')}</p>` : ''}
          <div class="scanbtns">
            <label class="btn primary scanbtn ${scanState.busy ? 'busy' : ''}">${ic('camera', 20)} Take photo<input id="scanCam" type="file" accept="image/*" capture="environment" hidden ${scanState.busy ? 'disabled' : ''}></label>
            <label class="btn scanbtn ${scanState.busy ? 'busy' : ''}">${ic('image', 20)} From gallery<input id="scanFile" type="file" accept="image/*" hidden ${scanState.busy ? 'disabled' : ''}></label>
          </div>
          ${scanState.error ? `<p class="small" style="color:var(--bad);margin-top:10px">${esc(scanState.error)}</p>` : ''}
          <div class="tips" aria-label="Photo tips"><span>Flat</span><span>Good light</span><span>Whole bill</span></div>
          <button class="linkbtn" id="typeBill" style="margin-top:6px">Type it in instead</button>
          ${scanState.busy ? '' : '<button class="linkbtn" id="sampleBill" style="margin-top:2px">No bill handy? Try a sample bill</button>'}
          ${lineEdit === 'new' ? lineForm(null) : ''}</div>`
      : `<div class="panel waitbill"><h2>Waiting for the bill</h2>
          <ol class="flow3">
            <li class="on">${host ? av(host, 's') : ''}${ic('camera', 22)}<span>${esc(host?.name || 'Host')} scans</span></li>
            <li>${ic('hand', 22)}<span>You tap yours</span></li>
            <li>${ic('rupee', 22)}<span>You pay your share</span></li>
          </ol></div>`;
    bindBill();
    return;
  }
  const all = V.people.map((p) => p.id);
  const unclaimed = lines.filter((l) => !isTax(l) && !l.everyone && !l.claims.length);
  const taxes = lines.filter(isTax), taxSum = taxes.reduce((t, l) => t + l.pricePaise, 0);
  const sum = lines.reduce((t, l) => t + l.pricePaise, 0) + (V.scan?.adjustPaise || 0);
  const typedTotal = Math.round(Number(splitDraft.total) * 100) || null;
  const printed = V.scan?.printedTotalPaise || typedTotal;
  const mineTotal = shareOf(me);
  const row = (l) => {
    const who = l.everyone ? all : l.claims, mine = who.includes(me);
    const per = who.length ? l.pricePaise / who.length : 0;
    if (isHost && lineEdit === l.id) return lineForm(l);
    return `<div class="bline ${!l.everyone && !l.claims.length ? 'open' : ''}">
      <div class="bl-top"><div class="grow"><b>${esc(l.name)}</b>${l.qty > 1 ? ` <span class="mute">×${l.qty}</span>` : ''}</div><b class="num">${rs2(l.pricePaise)}</b></div>
      <div class="bl-who small">${l.everyone ? `${faces(V.people, { max: 5, size: 'xs' })}<span class="pill plain">Everyone</span><span class="mute">${rs2(Math.round(per))} each</span>` : who.length ? `${who.map((id) => V.people.find((p) => p.id === id)).filter(Boolean).map((p) => `<span class="wc">${av(p, 'xs')}${esc(p.name)}</span>`).join('')}${who.length > 1 ? `<span class="mute">${rs2(Math.round(per))} each</span>` : ''}` : '<span class="wc nobody"><span class="av xs unk">?</span>Nobody yet</span>'}</div>
      <div class="bl-acts">
        ${`<button class="btn sm ${mine && !l.everyone ? 'on-like' : ''}" data-claim="${esc(l.id)}" aria-pressed="${mine && !l.everyone}">${mine && !l.everyone ? '✓ Mine' : l.everyone ? 'I didn\'t have this' : 'Mine'}</button>`}
        ${!l.everyone ? `<button class="btn sm ghost" data-every="${esc(l.id)}">Everyone</button>` : ''}
        ${isHost ? `<button class="btn sm ghost" data-assign="${esc(l.id)}">Names</button><button class="btn sm ghost" data-edit="${esc(l.id)}" aria-label="Edit ${esc(l.name)}">Edit</button>` : ''}
      </div>
      ${isHost && openAssign === l.id ? `<div class="chips" style="margin-top:8px">${V.people.map((p) => `<button class="chip" data-for="${esc(p.id)}" data-line="${esc(l.id)}" aria-pressed="${who.includes(p.id) && !l.everyone}">${esc(p.name)}</button>`).join('')}${!l.everyone && l.claims.length ? `<button class="linkbtn" data-clear="${esc(l.id)}">Clear</button>` : ''}</div>` : ''}
    </div>`;
  };
  const meP = V.people.find((p) => p.id === me);
  const doneN = V.people.filter((p) => p.orderDone).length;
  el.innerHTML = `<div class="panel">
      <div class="row between"><h2>Tap what you had</h2>${isHost ? `<span class="rescan">Rescan <label class="iconbtn" title="Take a new photo">${ic('camera')}<input id="scanCam" type="file" accept="image/*" capture="environment" hidden></label><label class="iconbtn" title="Choose from gallery">${ic('image')}<input id="scanFile" type="file" accept="image/*" hidden></label></span>` : ''}</div>
      ${(V.scan?.warnings || []).length && isHost ? `<div class="switch compact warn" style="margin-top:10px"><p class="small"><b>Check this bill before anyone pays.</b></p>${V.scan.warnings.map((w) => `<p class="small">${esc(w)}</p>`).join('')}<p class="tiny mute" style="margin-top:6px">Tap Edit on a line to fix it, add one the scan missed, or rescan.</p></div>`
        : V.scan?.checked ? `<p class="small row scanok" style="gap:6px;margin-top:8px;flex-wrap:nowrap;align-items:flex-start">${ic('check', 14)}Read and checked: every line, tax and round off adds up to the bill's total.</p>` : ''}
      ${(V.scan?.notes || []).map((n) => `<p class="small row" style="color:var(--ok);gap:6px;margin-top:8px">${ic('check', 14)}${esc(n)}</p>`).join('')}
      <div class="mytotal">${av(meP || { id: me, name: '?' }, 's')}<span class="lbl">Your part so far</span><b class="num">${rs2(mineTotal)}</b></div>
      <div class="blines">${lines.filter((l) => !isTax(l)).map(row).join('')}</div>
      ${taxes.length ? `<div class="taxbox">
        <div class="row between"><b>Tax and charges</b><b class="num">${rs2(taxSum)}</b></div>
        ${taxes.map((l) => (isHost && lineEdit === l.id ? lineForm(l) : `<div class="taxl"><span class="grow">${esc(l.name)}</span><span class="num">${rs2(l.pricePaise)}</span>${isHost ? `<button class="linkbtn" data-edit="${esc(l.id)}" aria-label="Edit ${esc(l.name)}">Edit</button>` : ''}</div>`)).join('')}
        <p class="tiny mute row" style="gap:6px;margin-top:6px">${ic('users', 14)}Shared in proportion to what each person had</p>
      </div>` : ''}
      ${isHost ? (lineEdit === 'new' ? lineForm(null) : '<button class="btn sm" id="addLine" style="margin-top:10px">Add a line the scan missed</button>') : ''}
      <div style="margin-top:14px">${meP?.orderDone ? `<p class="small" style="color:var(--ok)"><b>✓ You're done.</b> <button class="linkbtn" id="oUndo">I missed something</button></p>` : '<button class="btn block" id="oFin" style="height:46px">That\'s everything I had</button>'}</div>
    </div>
    <div class="panel">
      <div class="row between"><h2>The bill</h2><span class="pill ${unclaimed.length ? 'warn' : 'ok'}">${unclaimed.length ? `${unclaimed.length} line${unclaimed.length > 1 ? 's' : ''} unclaimed` : 'Every line claimed'}</span></div>
      <div style="margin-top:8px">${V.people.map((p) => `<div class="oline">${av(p, 's')}<div class="grow"><b>${esc(p.name)}</b><div class="tiny ${p.orderDone ? '' : 'mute'}" style="${p.orderDone ? 'color:var(--ok)' : ''}">${p.orderDone ? '✓ Done' : 'Tapping…'}</div></div><span class="num small">${rs2(shareOf(p.id))}</span></div>`).join('')}</div>
      ${(() => { const diff = printed ? sum - printed : 0, same = !printed || Math.abs(diff) < 100; return `<div class="match ${same ? 'ok' : 'warn'}">${ic(same ? 'check' : 'info', 16)}<span>Lines <b class="num">${rs2(sum)}</b></span>${printed ? `<span>Bill <b class="num">${rs2(printed)}</b></span>` : ''}${same ? '' : `<span class="pill warn">${rs2(Math.abs(diff))} ${diff > 0 ? 'over' : 'under'}</span>`}<span class="grow"></span>${faces(V.people, { size: 'xs', dim: (p) => !p.orderDone, tick: (p) => p.orderDone })}<span class="tiny mute">${doneN}/${V.people.length}</span></div>`; })()}
      ${isHost ? `<div class="splitbox"><label class="f" for="bTotal">Total on the bill</label>
        <input id="bTotal" type="number" inputmode="decimal" min="1" step="0.01" value="${esc(splitDraft.total || (printed ? printed / 100 : ''))}" placeholder="${(sum / 100).toFixed(2)}">
        <div class="row between" style="margin-top:12px"><span class="small mute">Split by</span><div class="seg"><button data-sm="items" class="${splitDraft.mode === 'items' ? 'on' : ''}">What each had</button><button data-sm="equal" class="${splitDraft.mode === 'equal' ? 'on' : ''}">Equally</button></div></div>
        <button class="btn primary block" id="bSplit" style="height:50px;margin-top:14px">Split the bill</button><p class="small" id="bErr" style="color:var(--bad)"></p></div>`
      : `<p class="nextup">${host ? av(host, 's') : ''}<span><b>${esc(host?.name || 'The host')}</b> splits it next</span></p>`}
    </div>`;
  if (keep && $('#' + keep.id)) { $('#' + keep.id).value = keep.v; $('#' + keep.id).focus(); }
  bindBill();
}
let openAssign = null;

function lineForm(l) {
  return `<div class="lineform"><div class="row" style="gap:8px;flex-wrap:nowrap"><input id="lfName" type="text" maxlength="60" placeholder="Dish or charge" value="${esc(l?.name || '')}" list="billMenu"><input id="lfQty" type="number" min="1" max="50" step="1" value="${l?.qty || 1}" style="width:70px" aria-label="Quantity"></div>
    <datalist id="billMenu">${(V.menuForBill || []).map((m) => `<option value="${esc(m.name)}">`).join('')}</datalist>
    <div class="row" style="gap:8px;margin-top:8px;flex-wrap:nowrap"><input id="lfPrice" type="number" inputmode="decimal" min="1" step="0.01" placeholder="Amount on the bill (₹)" value="${l ? l.pricePaise / 100 : ''}"><select id="lfKind" aria-label="What kind of line" style="width:auto"><option value="item" ${!l || l.kind === 'item' ? 'selected' : ''}>Dish</option><option value="shared" ${l?.kind === 'shared' ? 'selected' : ''}>Everyone equally</option><option value="tax" ${l?.kind === 'tax' ? 'selected' : ''}>Tax or charge</option></select></div>
    <div class="row" style="gap:8px;margin-top:8px"><button class="btn sm primary" id="lfSave">${l ? 'Save' : 'Add line'}</button><button class="btn sm ghost" id="lfCancel">Cancel</button>${l ? `<button class="btn sm ghost" id="lfDel" style="color:var(--bad);margin-left:auto">Remove line</button>` : ''}</div>
    <p class="small" id="lfErr" style="color:var(--bad)"></p></div>`;
}

function bindBill() {
  const el = $('#bill');
  const scan = guard(async (file) => {
    if (!file) return;
    const again = (V.lines || []).some((l) => l.claims.length);
    if (again && !confirmTwice('rescan')) { toast('People have already tapped lines. Choose the photo again to start over.'); return; }
    scanState = { busy: true, error: '', prog: '' }; renderBill();
    const prog = (t) => { scanState.prog = t; if ($('#scanProg')) $('#scanProg').textContent = t; };
    try {
      const { image, alt, original } = await preparePhoto(file);
      const photo = { image, alt, original, replace: again };
      const onPhone = async () => {
        const { readOnPhone } = await import('/ocr.js');
        const r = await readOnPhone([image, alt], (status, p) => prog(/recogniz/i.test(status) ? `Reading the bill… ${Math.round(p * 100)}%` : 'Getting the reader ready (the first time takes a little longer)…'));
        return api('POST', `/sessions/${SID}/scan`, { text: r.text, confidence: r.confidence, replace: again }, SID);
      };
      let next = null;
      // The server's vision model first, if it has a working one; if it can't settle the bill, the phone reads it
      // (many times faster than the free server's own OCR). If the phone can't run the reader, the server does it all.
      if (config.billReader === 'server') {
        const r = await api('POST', `/sessions/${SID}/scan`, { ...photo, phoneCanRead: true }, SID);
        if (!r.tryPhone) next = r;
      }
      if (!next) {
        try { next = await onPhone(); }
        catch (e) { if (e.status) throw e; console.warn('Reading on the phone failed, sending the photo instead:', e?.message || e); prog('Reading it on the server…'); next = await api('POST', `/sessions/${SID}/scan`, photo, SID); }
      }
      V = next; scanState = { busy: false, error: '' }; splitDraft.total = '';
    }
    catch (e) { scanState = { busy: false, error: e.message }; }
    render();
  });
  for (const f of [$('#scanFile'), $('#scanCam')].filter(Boolean)) f.onchange = () => scan(f.files?.[0]);
  // For a demo without a bill: a real one (a ramen place, a hand's shadow across it), read the same way as a photo.
  if ($('#sampleBill')) $('#sampleBill').onclick = async () => {
    try { const r = await fetch('/demo/sample-bill.jpg'); if (!r.ok) throw new Error(); scan(new File([await r.blob()], 'sample-bill.jpg', { type: 'image/jpeg' })); }
    catch { toast("Couldn't load the sample bill"); }
  };
  if ($('#typeBill')) $('#typeBill').onclick = () => { lineEdit = 'new'; renderBill(); $('#lfName')?.focus(); };
  if ($('#addLine')) $('#addLine').onclick = () => { lineEdit = 'new'; renderBill(); $('#lfName')?.focus(); };
  if ($('#lfCancel')) $('#lfCancel').onclick = () => { lineEdit = null; renderBill(); };
  if ($('#lfKind')) $('#lfKind').onchange = () => { $('#lfKind').dataset.chosen = '1'; };
  if ($('#lfName')) $('#lfName').oninput = () => {
    const name = $('#lfName').value.trim();
    const m = (V.menuForBill || []).find((x) => x.name.toLowerCase() === name.toLowerCase()); if (m && !$('#lfPrice').value) $('#lfPrice').value = m.price * (Number($('#lfQty').value) || 1);
    // a new line typed as "CGST 2.5%" or "Mineral water" gets the right kind unless the host has picked one
    if (lineEdit === 'new' && !$('#lfKind').dataset.chosen && name) $('#lfKind').value = lineKind(name);
  };
  if ($('#lfSave')) $('#lfSave').onclick = guard(async () => {
    const body = { name: $('#lfName').value, qty: Number($('#lfQty').value) || 1, price: Number($('#lfPrice').value), kind: $('#lfKind').value, kindChosen: !!$('#lfKind').dataset.chosen };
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
  if ($('#bTotal')) $('#bTotal').oninput = (e) => { splitDraft.total = e.target.value; if (!V.scan?.printedTotalPaise) renderBill(); }; // no total on the photo: check against the typed one
  for (const b of $$('[data-sm]', el)) b.onclick = () => { splitDraft.mode = b.dataset.sm; renderBill(); };
  if ($('#bSplit')) $('#bSplit').onclick = guard(async () => {
    const btn = $('#bSplit'), err = $('#bErr');
    const unclaimed = V.lines.filter((l) => !isTax(l) && !l.everyone && !l.claims.length);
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
  const nudge = (p) => `https://wa.me/?text=${encodeURIComponent(`${p.name}, your share for ${V.title} is ${rs2(V.payments[p.id].amountPaise)}. Pay it in Swiggy Squads so Swiggy can pay the restaurant: ${location.origin}/s/${V.id}`)}`;
  const html = `
    ${V.settlement && !V.archived ? `<div class="confirm"><span class="tick" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><div><h2>Paid to ${esc(V.booking.venueName)}</h2><p class="mute small">${rs2(V.settlement.paidPaise)} through Swiggy Dineout Pay, in one payment. Ref ${esc(V.settlement.ref)} (demo).</p></div></div>` : ''}
    <div class="stack-card">
      <div class="row between"><h2>Your table's price</h2><span class="pill ok">${ic('check', 13)} ${V.captured.verifiedStudents} students</span></div>
      ${pricing.source === 'swiggy' ? poweredBy('dineout') : ''}
      ${st.discountPaise ? `<div class="stack-row"><span>Restaurant bill</span><b>${rs2(st.billTotalPaise)}</b></div>
      <div class="stack-row ok"><span>${esc(pricing.label)}</span><b>−${rs2(st.discountPaise)}</b></div>` : ''}
      <div class="stack-row total"><span>Paid through Swiggy</span><b>${rs2(st.billToPayPaise)}</b></div>
      ${g ? (V.captured.verifiedStudents < g.minGuests && !V.rewards
        ? `<div class="stack-row" title="${esc(g.label)} needs ${g.minGuests}+ verified students"><span class="row" style="gap:8px">${ic('gift', 16)}${g.percent}% back <span class="pips">${Array.from({ length: g.minGuests }, (_, i) => `<i class="${i < V.captured.verifiedStudents ? 'on' : ''}"></i>`).join('')}</span><span class="tiny mute">${V.captured.verifiedStudents}/${g.minGuests} students</span></span><b class="faint">–</b></div>`
        : `<div class="stack-row bonus"><span class="row" style="gap:8px">${ic('gift', 16)}Student reward</span><b>${V.rewards?.released ? '+' + rs2(V.rewards.totalPaise) : `${g.percent}% back`}</b></div>`) : ''}
      ${pricing.note ? `<p class="tiny" style="color:var(--warn)">${esc(pricing.note)}</p>` : ''}
      ${pricing.cashback || pricing.source === 'demo' ? `<details class="fine" data-k="fine"><summary>Fine print</summary>${pricing.cashback ? `<p class="tiny faint">Plus ${pricing.cashback}% cashback under Dineout's own terms, not counted here.</p>` : ''}${pricing.source === 'demo' ? '<p class="tiny faint">Demo pricing from the restaurant\'s listed offer. With live carts on, Swiggy prices the bill itself.</p>' : ''}</details>` : ''}
    </div>
    ${V.me.isHost && !V.settlement && (V.bill.checks || []).length ? `<div class="switch compact warn">${V.bill.checks.map((t) => `<p class="small">${esc(t)}</p>`).join('')}${nobodyPaid ? `<button class="linkbtn" id="reopen">${ic('receipt', 14)} Reopen the bill</button>` : ''}</div>` : V.me.isHost && !V.settlement && nobodyPaid ? `<button class="linkbtn reopen" id="reopen">${ic('receipt', 14)} Reopen the bill</button>` : ''}
    ${mine && myPay && myPay.status === 'nothing' ? `<div class="panel mypay"><p class="small mute" style="margin:0">Your share</p><b class="num" style="font-size:40px;line-height:1">₹0</b><p class="small mute" style="margin-top:8px">No dishes on your name. Wrong? Ask ${esc(V.people.find((p) => p.isHost)?.name || 'the host')} to reopen the bill.</p></div>` : ''}
    ${mine && myPay && myPay.status !== 'nothing' ? `<div class="panel mypay"><div class="row between" style="align-items:flex-end"><div><p class="small mute" style="margin:0">Your share</p><b class="num" style="font-size:40px;line-height:1">${rs2(mine.payPaise)}</b>${mine.discountPaise ? `<p class="small" style="color:var(--ok);margin:4px 0 0">You save ${rs2(mine.discountPaise)}</p>` : ''}</div>${myPay.status === 'paid' ? '<span class="pill ok">Paid</span>' : ''}</div>
      ${myPay.status !== 'paid' ? `<button class="btn primary block" id="payMine" style="margin-top:14px;height:54px;font-size:17px">Pay ${rs2(mine.payPaise)} with UPI</button><p class="tiny faint" style="text-align:center;margin-top:6px">Demo: nothing is charged</p>`
        : `<p class="tiny mute" style="margin-top:8px">${myPay.coveredBy ? `${esc(V.people.find((p) => p.id === myPay.coveredBy)?.name || 'The host')} covered this for you` : `Ref ${esc(myPay.ref)}`}</p>${!V.settlement && waitingFor.length ? `<div class="waitfor">${waitingFor.map((p) => `<div class="wf">${av(p, 's')}<b>${esc(p.name)}</b><span class="pill warn">Due</span><a class="btn sm" target="_blank" rel="noopener" href="${nudge(p)}">Remind ${esc(p.name)}</a></div>`).join('')}</div>` : ''}`}</div>` : ''}
    <div class="panel"><div class="row between"><h2>Everyone's share</h2><span class="pill ${paid === total ? 'ok' : 'plain'}">${paid}/${total} paid</span></div>
      <div class="paybar" aria-hidden="true">${owing.map((x) => `<i class="${x.status === 'paid' ? 'on' : ''}"></i>`).join('')}<span class="end ${V.settlement ? 'on' : ''}">${ic('store', 16)}</span></div>
      <p class="tiny mute paybar-l">${V.settlement ? `${ic('check', 13)} Restaurant paid, one payment` : `Restaurant is paid when all ${total} have paid`}</p>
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
  return `<div class="reward"><div class="row between"><h2>Student group reward</h2><span class="sim" style="color:rgba(255,255,255,.7);border-color:rgba(255,255,255,.3)">demo ledger</span></div><div class="big num">${rs2(r.totalPaise)}</div><p class="faint small">${r.percent}% back as Dine Cash</p>
    <table style="margin-top:12px"><tbody>${r.perPerson.map((p) => `<tr><td>${esc(V.people.find((x) => x.id === p.id)?.name || p.name)}</td><td style="text-align:right" class="num">${rs2(p.rewardPaise)}${p.capped ? ' <span class="faint tiny">(max)</span>' : ''}</td></tr>`).join('')}</tbody></table>
    <details class="fine dark" data-k="rw"><summary>How it's worked out</summary><p class="tiny faint">${r.percent}% of what each verified student paid through Swiggy, so a padded bill always costs more than it earns. Dineout can't credit wallets through MCP today; this is the proposed reward.</p></details></div>`;
}

/** On everyone's receipt: what this one dinner brought Swiggy, in four numbers. */
function swiggyStrip() {
  const c = V.captured;
  return `<div class="rc-swiggy"><p class="tiny mute" style="margin:0 0 8px">What this table brought Swiggy</p><div class="captured">
      <div><b class="num">${c.verifiedStudents}</b><span>verified student users</span></div>
      <div><b class="num">${c.booked ? 1 : 0}</b><span>Dineout booking</span></div>
      <div><b class="num">${rs2(c.dineoutPayPaise)}</b><span>through Dineout Pay</span></div>
      <div><b class="num">${rs2(c.rewardsPaise)}</b><span>Dine Cash to spend on Swiggy</span></div>
    </div>${V.me.isHost ? `<a class="linkbtn" href="/restaurant/${esc(V.id)}" style="margin-top:8px">${ic('store', 14)} See the restaurant's side</a>` : ''}</div>`;
}

/** Host: what this one dinner brought Swiggy, open by default. Useful in the demo for the business case. */
function renderCaptured() {
  const c = V.captured;
  return `<details class="panel" data-k="cap" open><summary>What this table brought Swiggy</summary>
    <div class="captured">
      <div><b class="num">${c.verifiedStudents}</b><span>verified student users</span></div>
      <div><b class="num">${c.booked ? 1 : 0}</b><span>Dineout booking</span></div>
      <div><b class="num">${rs2(c.dineoutPayPaise)}</b><span>through Dineout Pay</span></div>
      <div><b class="num">${rs2(c.rewardsPaise)}</b><span>Dine Cash issued, spent on Swiggy</span></div>
    </div>
    <p class="tiny faint">Without this, one person books and pays and the rest of the table never touch Swiggy.</p>
    <a class="linkbtn" href="/restaurant/${esc(V.id)}">${ic('store', 14)} See the restaurant's side</a></details>`;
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
