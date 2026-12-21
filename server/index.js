// Swiggy Squads: HTTP + SSE server. No framework, Node built-ins only (plus qrcode, MCP SDK).
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import QRCode from 'qrcode';
import { VENUES, fixtureSlots } from '../src/data/fixtures.js';
import { DEMO_CATALOG } from '../src/data/demo-catalog.js';
import { solve, switchReport, bestMealForPerson } from '../src/shared/solver.js';
import { computeRewards } from '../src/shared/rewards.js';
import { lineKind, billLine, parseBillText } from '../src/shared/billparse.js';
import { checksOut, readingWarnings } from '../src/shared/billread.js';
import { createRequire } from 'node:module';
import * as scanner from './scan.js';
const require = createRequire(import.meta.url);
import { toPaise, TAX_RATE, DIETS, CUISINES, CRAVINGS } from '../src/shared/model.js';
import { DISHES } from '../src/shared/catalog.js';
import { parsePrefs, aiEnabled } from './ai.js';
import { startVerification, confirmVerification, studentFor } from './verify.js';
import { computeSettlement, parseDineoutOffer, demoBillToPay } from '../src/shared/settle.js';
import { getSession, putSession, rid, token, addHistory, historyFor, allHistory } from './store.js';

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3000);
const MODE = process.env.SWIGGY_MODE === 'live' ? 'live' : 'fixture';

let live = null, LOCATION = null, cachedMenuFor = null, cachedMenuStatus = () => null, LOCATIONS = {}, locationFor = () => null, DEFAULT_LOCATION = 'campus';
if (MODE === 'live') {
  const mod = await import('./live.js');
  live = process.env.SWIGGY_FAKE_SAMPLES ? new (await import('./fake-live.js')).FakeLive(process.env.SWIGGY_FAKE_SAMPLES) : new mod.Live(PORT);
  LOCATION = mod.LOCATION;
  ({ LOCATIONS, locationFor, DEFAULT_LOCATION } = mod);
  // A restart can leave a group mid-load; let it load again on the next visit.
  for (const s of (await import('./store.js')).allSessions()) if (s.loading || ['searching', 'menus'].includes(s.liveStatus?.state)) { s.loading = false; s.seeded = false; }
  ({ cachedMenuFor, cachedMenuStatus } = await import('./menus.js'));
}

// Menus are cached 24 h in data/menus.json (shared with `npm run probe`; see server/menus.js).

const STUDENT_REWARD = { label: '5% student group reward (proposed)', percent: 5, minGuests: 4, minSpend: 1000, proposal: true };
const SEED_QUERIES = (process.env.SWIGGY_SEED_QUERIES || 'restaurants,cafe,family restaurant,fine dining').split(',').map((q) => q.trim()).filter(Boolean);
const LIVE_TARGET = 12; // usable restaurants to show
const LIVE_SCAN = 14; // most candidates to check, to stay gentle on the per-account cap

/**
 * Load real Dineout restaurants near campus and keep only the ones we can price:
 * a real menu borrowed from Swiggy delivery, or at least a cost for two (from search, or from
 * get_restaurant_details when search left it blank). Listings with neither are skipped, because a
 * restaurant we can't price can't be checked against anyone's budget.
 */
async function loadLive(s, query) {
  if (s.loading) return; // one load at a time per group
  s.loading = true;
  const queries = query ? [query] : SEED_QUERIES;
  s.liveStatus = { state: 'searching', query: queries.join(', ') };
  s.selectedVenueId = null; // the old pick was a demo restaurant
  s.switch = null;
  putSession(s); broadcast(s.id);
  try {
    const seen = new Map();
    let where = null;
    const loc = sessionLoc(s);
    for (const q of queries) {
      const found = await live.findRestaurants(q, 20, loc);
      where ||= found;
      for (const v of found.venues) if (!seen.has(v.id)) seen.set(v.id, v);
      if (seen.size >= LIVE_SCAN) break;
    }
    // Already-known restaurants first: they cost no Swiggy calls and have real menus.
    const known = (v) => (cachedMenuStatus(v.id) === 'real' ? 2 : 0) + (v.costForTwo ? 1 : 0);
    const before = live.usage ? live.usage() : null;
    const candidates = [...seen.values()].sort((a, b) => known(b) - known(a)).slice(0, LIVE_SCAN);
    if (!candidates.length) throw new Error(`Dineout found no restaurants for "${queries.join(', ')}" near campus or in the city.`);
    s.liveWhere = where?.location || null; // slots and bookings must use the same location
    const address = await live.addressInfo(loc).catch(() => null);
    const addressId = address?.id || null;
    s.liveAddress = address ? { label: address.label, by: address.by, matched: address.matched || null } : null;
    const usable = [];
    let skipped = 0;
    s.liveStatus = { state: 'menus', done: 0, total: Math.min(LIVE_TARGET, candidates.length), checked: 0, query: queries.join(', '), where: where?.where };
    putSession(s); broadcast(s.id);
    let rateLimited = false;
    for (const v of candidates) {
      if (usable.length >= LIVE_TARGET) break;
      try {
      // Details give the cost for two when search left it blank, menu photos, parking and timings.
      try {
        const d = await live.details(v.id, s.liveWhere || undefined);
        if (d) Object.assign(v, { costForTwo: v.costForTwo || d.costForTwo, estimatedPerHead: v.estimatedPerHead || d.estimatedPerHead, cuisines: v.cuisines.length ? v.cuisines : d.cuisines, rating: v.rating || d.rating, amenities: d.amenities, parking: (d.amenities || []).length ? d.amenities.some((a) => /parking/i.test(a)) : null, menuImages: d.menuImages || [], timings: d.timings });
      } catch (e) { if (e.code === 429) throw e; /* otherwise details are a bonus */ }
      let r;
      try { r = await cachedMenuFor(live, v, addressId); }
      catch (e) { if (e.code === 429) throw e; r = { status: 'error', menu: [], error: e.message }; }
      v.menu = r.menu || [];
      v.menuStatus = r.status;
      v.priceUnit = r.priceUnit;
      s.liveStatus.checked += 1;
      // Real restaurants have no group offer in MCP; this student group reward is the proposal we pitch.
      v.groupOffer = STUDENT_REWARD;
      if (v.menu.some((i) => i.isMeal) || v.estimatedPerHead) {
        usable.push(v);
        s.liveVenues = [...usable];
        s.liveStatus.done = usable.length;
      } else skipped += 1;
      putSession(s); broadcast(s.id);
      } catch (e) {
        // Rate limited part-way: keep what we have rather than throwing it all away.
        if (e.code === 429) { rateLimited = e.message; break; }
        skipped += 1;
      }
    }
    s.liveVenues = usable;
    if (before && live.usage) {
      const u = live.usage();
      console.log(`Loaded ${usable.length} restaurants: ${u.calls - before.calls} Swiggy calls, ${u.saved - before.saved} answered from saved data (${u.lastHour}/${u.budget} calls this hour).`);
    }
    s.liveStatus = { state: usable.length ? 'ready' : 'error', message: usable.length ? (rateLimited ? `This list is shorter than usual. ${rateLimited}` : null) : rateLimited ? rateLimited : 'None of the restaurants found list a menu or price yet.', total: usable.length, real: usable.filter((v) => v.menuStatus === 'real').length, skipped, query: queries.join(', '), where: where?.where, noAddress: !addressId };
  } catch (e) {
    s.liveStatus = { state: 'error', message: e.code === 'NEEDS_AUTH' ? 'Connect Swiggy first.' : e.message, query };
  }
  s.loading = false;
  putSession(s); broadcast(s.id);
}

/** Only tables at least 30 minutes from now can be booked. */
const future = (slot) => !slot.reservationTime || Number(slot.reservationTime) * 1000 > Date.now() + 30 * 60e3;

// ---------- the plan: when and where (the host sets it when creating the group) ----------
const istDate = (days = 0) => new Date(Date.now() + days * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const planEpoch = (plan) => Date.parse(`${plan.date}T${plan.time}:00+05:30`) / 1000;
const kmBetween = (a, b) => { const R = 6371, r = (x) => (x * Math.PI) / 180; const h = Math.sin(r(b.latitude - a.latitude) / 2) ** 2 + Math.cos(r(a.latitude)) * Math.cos(r(b.latitude)) * Math.sin(r(b.longitude - a.longitude) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
function parsePlan(b, { allowPast = false } = {}) {
  const date = String(b.date || '');
  const time = String(b.time || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < istDate(0) || date > istDate(6)) throw new HttpError(400, 'Pick a date in the next 7 days');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new HttpError(400, 'Pick a time');
  if (!allowPast && planEpoch({ date, time }) * 1000 < Date.now() + 30 * 60e3) throw new HttpError(400, 'Pick a time at least 30 minutes from now');
  let place = null;
  const lat = Number(b.place?.lat), lng = Number(b.place?.lng);
  if (b.place && Number.isFinite(lat) && Number.isFinite(lng)) {
    if (lat < 6 || lat > 37.5 || lng < 68 || lng > 97.5) throw new HttpError(400, 'That location is outside India');
    place = { lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100 }; // ~1 km: privacy, and saved searches get reused
  }
  return { date, time, place };
}
/** Where to search for this group: a preset area, or the host's own location. */
function sessionLoc(s) {
  const p = s.plan?.place;
  if (!p) return locationFor(s.location);
  const campus = locationFor('campus') || locationFor();
  const here = { latitude: p.lat, longitude: p.lng };
  const nearCampus = campus && kmBetween(here, campus.near) < 25;
  // Dish lists need a saved delivery address in the same city. Near campus we know which words to look for;
  // elsewhere we don't, so those groups get menu photos and estimated spend, never another city's menus.
  return { id: nearCampus ? 'here-campus' : 'here', label: 'Near the host', short: 'near you', near: here, city: nearCampus ? campus.city : { ...here, name: '' }, keywords: nearCampus ? campus.keywords : [] };
}
/** The free slot closest to the planned time. */
function nearestSlot(slots, plan) {
  if (!plan) return null;
  const want = planEpoch(plan);
  const free = slots.filter((x) => x.availableInventory > 0 && x.reservationTime && future(x));
  if (!free.length) return null;
  const best = free.reduce((a, x) => (Math.abs(x.reservationTime - want) < Math.abs(a.reservationTime - want) ? x : a));
  return { ...best, offMin: Math.round((best.reservationTime - want) / 60) };
}

const availCache = new Map(); // `${venueId}:${date}` -> { at, data }
async function availabilityFor(s, venue, date) {
  const key = `${venue.id}:${date}:${s.plan?.time || ''}`;
  const hit = availCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60e3) return hit.data;
  const nowSec = Date.now() / 1000 + 30 * 60; // only tables at least 30 minutes away
  let slots, parking = null;
  if (venue.source === 'live') {
    slots = await live.slots(venue.id, date, s.liveWhere || undefined);
    if (venue.parking === undefined) {
      const d = await live.details(venue.id, s.liveWhere || undefined).catch(() => null);
      venue.parking = d?.amenities ? d.amenities.some((a) => /parking/i.test(a)) : null;
      venue.amenities = d?.amenities || [];
    }
    parking = venue.parking;
  } else {
    slots = fixtureSlots(venue.id, date).filter((x) => x.dateStr === date);
    parking = venue.id.charCodeAt(2) % 2 === 0; // demo
  }
  const free = slots.filter((x) => x.availableInventory > 0 && (!x.reservationTime || Number(x.reservationTime) > nowSec));
  const near = s.plan && s.plan.date === date ? nearestSlot(slots.filter((x) => x.dateStr === date), s.plan) : null;
  const data = { count: free.length, next: free.slice(0, 4).map((x) => x.displayTime), parking, source: venue.source === 'live' ? 'live' : 'demo', date, atPlan: near ? { time: near.displayTime, offMin: near.offMin } : null };
  availCache.set(key, { at: Date.now(), data });
  return data;
}

/** get_available_slots: collect every object that carries a slotId, whatever the nesting. */
function flattenSlots(data, date) {
  const out = [];
  const walk = (x, day) => {
    if (Array.isArray(x)) return x.forEach((y) => walk(y, day));
    if (!x || typeof x !== 'object') return;
    const d = x.dateStr || x.date || day;
    if (x.slotId != null && (x.displayTime || x.reservationTime)) out.push({ ...x, dateStr: x.dateStr || d, availableInventory: x.availableInventory ?? (x.deals?.every((k) => k.soldOut) ? 0 : 1) });
    else for (const v of Object.values(x)) walk(v, d);
  };
  walk(data);
  return out.filter((x) => !date || !x.dateStr || x.dateStr === date);
}

// ---------- helpers ----------
const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};
class HttpError extends Error {
  constructor(code, msg) {
    super(msg);
    this.code = code;
  }
}
const readRaw = (req, limit) =>
  new Promise((resolve, reject) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > limit) reject(new HttpError(413, 'Body too large')); });
    req.on('end', () => resolve(d));
    req.on('error', reject);
  });
const readBody = (req, limit = 2e6) =>
  new Promise((resolve, reject) => {
    let d = '';
    req.on('data', (c) => {
      d += c;
      if (d.length > limit) reject(new HttpError(413, limit > 2e6 ? 'That photo is too big. Try again; the app shrinks it first.' : 'Body too large'));
    });
    req.on('end', () => {
      try {
        resolve(d ? JSON.parse(d) : {});
      } catch {
        reject(new HttpError(400, 'Invalid JSON'));
      }
    });
  });

const clients = new Map(); // sessionId -> Set(res)
const broadcast = (id) => {
  for (const r of clients.get(id) || []) r.write(`data: ${JSON.stringify({ type: 'update', t: Date.now() })}\n\n`);
};

// Live mode uses only real restaurants once they've loaded; demo restaurants otherwise.
// The ranking only changes when someone's choices or the restaurants (menus, prices, offers) change, but every
// phone asks for it on every refresh. Remember recent answers; the key covers everything the solver reads.
const solveMemo = new Map();
function solveCached(people, pool) {
  const key = JSON.stringify([
    people.map((p) => [p.id, p.name, p.budget, p.diet, p.cuisines, p.cravings, p.avoid, p.wants]),
    pool.map((v) => [v.id, v.name, (v.menu || []).length, (v.menu || []).reduce((t, i) => t + (i.price || 0), 0), v.estimatedPerHead, v.costForTwo, (v.cuisines || []).join(), v.groupOffer?.percent, v.groupOffer?.minGuests, v.menuSource]),
  ]);
  let r = solveMemo.get(key);
  if (!r) {
    r = solve(people, pool);
    solveMemo.set(key, r);
    if (solveMemo.size > 300) solveMemo.delete(solveMemo.keys().next().value);
  }
  return r;
}
// Made-up demo restaurants fill the gaps next to recorded Swiggy data, so any dish a judge picks has somewhere to go.
// On by default with recorded data only; DEMO_FILL=0 turns it off, DEMO_FILL=1 turns it on elsewhere.
const DEMO_FILL = process.env.DEMO_FILL ? process.env.DEMO_FILL !== '0' : MODE === 'live' && !!process.env.SWIGGY_FAKE_SAMPLES;
const withDemo = (list) => (DEMO_FILL ? [...list, ...DEMO_CATALOG.filter((d) => !list.some((v) => v.id === d.id))] : list);
const venuePool = (s) => (MODE === 'live' && (s.liveVenues || []).length ? withDemo(s.liveVenues) : MODE === 'live' && s.liveStatus && s.liveStatus.state !== 'error' ? [] : VENUES);
const ready = (p) => Number.isFinite(p.budget) && p.budget > 0 && !!p.diet;
const readyPeople = (s) => s.people.filter(ready);
const inr = (paise) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function auth(s, req) {
  const t = req.headers['x-token'];
  return s.people.find((p) => p.token === t) || null;
}
const needMe = (s, req) => {
  const me = auth(s, req);
  if (!me) throw new HttpError(401, 'Join this session first');
  return me;
};
const needHost = (s, req) => {
  const me = needMe(s, req);
  if (!me.isHost) throw new HttpError(403, 'Only the host can do this');
  return me;
};

function sanitisePerson(p, me) {
  const { token: _t, student, budget, ...rest } = p;
  // Everyone sees that a member is a verified student and where from; only you see your own masked email.
  // Budgets are private: others only see whether you're ready.
  const mine = me && me.id === p.id;
  return { ...rest, ...(mine ? { budget } : {}), ready: !!(budget && p.diet), verified: !!student, institution: student?.institution || null, ...(mine && student ? { maskedEmail: student.masked } : {}) };
}

/**
 * "Your budget stays private" holds in what the server sends too: other people's budgets, headroom and the rupee
 * figure in their "over ₹300" notes are taken out. A coarse "tight" flag stays, so the card can still say so.
 */
function privateFor(me, r) {
  if (!r) return r;
  const meId = me?.id;
  const over = (t) => String(t || '').replace(/,? over (your )?₹[\d,]+(\.\d+)?/g, ', over their budget');
  return {
    ...r,
    perPerson: (r.perPerson || []).map((x) => {
      if (x.personId === meId) return x;
      const { budget, headroom: _h, ...rest } = x;
      return { ...rest, tight: budget ? x.cost / budget > 0.9 : false, missed: (rest.missed || []).map((m) => (m.note ? { ...m, note: over(m.note) } : m)) };
    }),
    blockers: (r.blockers || []).map((b) => (b.personId === meId ? b : { ...b, reason: over(b.reason) })),
    why: (r.why || []).filter((w) => !/^Tightest budget is /.test(w) || (me && w.startsWith(`Tightest budget is ${me.name}'s`))),
  };
}

function view(s, req) {
  const me = auth(s, req);
  if (live && !s.seeded && s.stage === 'gather' && live.status().loggedIn) {
    s.seeded = true;
    loadLive(s, null);
  }
  const people = readyPeople(s);
  const solution = applyVotes(s, solveCached(people, venuePool(s)));
  const selected = privateFor(me, s.selectedVenueId ? [...solution.ranked, ...solution.rejected].find((r) => r.venue.id === s.selectedVenueId) : null);
  return {
    id: s.id,
    title: s.title,
    stage: s.stage,
    mode: MODE,
    me: me ? { id: me.id, isHost: me.isHost } : null,
    people: s.people.map((p) => sanitisePerson(p, me)),
    readyCount: people.length,
    solution: {
      top: solution.top?.venue.id || null,
      ranked: solution.ranked.map((r) => privateFor(me, r)),
      rejected: solution.rejected.map((r) => privateFor(me, r)),
    },
    selectedVenueId: s.selectedVenueId,
    selected,
    liveStatus: s.liveStatus || null,
    demoPlaces: MODE === 'live' && DEMO_FILL && (s.liveVenues || []).length ? DEMO_CATALOG.length : 0,
    liveAddress: me?.isHost ? s.liveAddress || null : null, // the host's own address label; never shown to guests
    dishNames: [...new Set(venuePool(s).flatMap((v) => (v.menu || []).map((i) => i.name)))].slice(0, 1000),
    switch: s.switch,
    booking: s.booking,
    bill: s.bill,
    payments: s.payments,
    settlement: s.settlement || null,
    rewards: s.rewards,
    captured: {
      // What this table brings Swiggy (shown in the host's "Swiggy view")
      verifiedStudents: s.people.filter((p) => p.student).length,
      institutions: [...new Set(s.people.map((p) => p.student?.institution).filter(Boolean))],
      booked: !!s.booking,
      dineoutPayPaise: s.settlement ? s.settlement.paidPaise : 0,
      rewardsPaise: s.rewards?.released ? s.rewards.totalPaise : 0,
    },
    notice: s.notice || null,
    location: s.location ? { id: s.location, label: locationFor(s.location)?.label } : null,
    plan: s.plan ? { date: s.plan.date, time: s.plan.time, where: s.plan.place ? 'Near the host' : (live ? locationFor(s.location)?.label : 'Demo restaurants') } : null,
    lines: s.lines || [],
    scan: s.scan || null,
    again: me?.isHost && s.stage === 'gather' ? s.again || null : null,
    menuForBill: billMenu(s),
    pickProblem: s.selectedVenueId && selected && !selected.feasible && s.stage === 'gather' ? selected.blockers.map((b) => `${b.name}: ${b.reason}`) : null,
    unlock: !solution.ranked.length && solution.rejected.length && s.stage === 'gather' ? unlockHints(people, venuePool(s), solution).map((h) => (me && h.name === me.name ? h : { ...h, has: null })) : [],
    votes: votesOf(s),
    crew: crewMemory(s, me),
    archived: !!s.archived,
    endedAs: s.endedAs || null,
    taxRate: TAX_RATE,
  };
}

/** Dishes and menu prices of the booked restaurant, so people can pick what they had. */
function billMenu(s) {
  if (!s.booking) return [];
  const v = venuePool(s).find((x) => x.id === s.booking.venueId);
  const seen = new Set();
  return (v?.menu || []).filter((i) => i.name && i.price > 0 && !seen.has(i.name.toLowerCase()) && seen.add(i.name.toLowerCase())).slice(0, 400).map((i) => ({ name: i.name, price: Math.round(i.price * 100) / 100, diet: i.diet }));
}

/** When nothing works, find the smallest budget change that would open a place up. */
function unlockHints(people, venues, sol) {
  const hints = [];
  for (const r of sol.rejected) {
    if (r.blockers.length !== 1 || /rather not/.test(r.blockers[0].reason)) continue;
    const p = people.find((x) => x.id === r.blockers[0].personId);
    const venue = venues.find((v) => v.id === r.venue.id);
    if (!p || !venue) continue;
    // Smallest budget (to the nearest ₹10) at which this person gets a full meal here.
    const ok = (budget) => bestMealForPerson({ ...p, budget }, venue).feasible;
    if (!ok(5000)) continue; // a diet problem, not money
    let lo = p.budget, hi = 5000;
    while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (ok(mid)) hi = mid; else lo = mid; }
    const need = Math.ceil(hi / 10) * 10;
    if (need > p.budget) hints.push({ name: p.name, venueName: venue.name, need, has: p.budget });
  }
  return hints.sort((a, b) => a.need - a.has - (b.need - b.has)).slice(0, 3);
}

/** Someone left: their name comes off every bill line. */
function dropOrdersOf(s, id) {
  s.lines = (s.lines || []).map((l) => ({ ...l, claims: l.claims.filter((x) => x !== id) }));
}
const lineFrom = (l, k) => {
  const name = String(l.name || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const pricePaise = Number.isFinite(l.pricePaise) ? Math.round(l.pricePaise) : toPaise(l.price);
  const qty = Math.round(Number(l.qty) || 1);
  if (!name) throw new HttpError(400, 'Every line needs a name');
  if (!(pricePaise >= 100) || pricePaise > toPaise(100000)) throw new HttpError(400, `"${name}" needs an amount between ₹1 and ₹1,00,000`);
  if (qty < 1 || qty > 50) throw new HttpError(400, 'Quantity must be 1 to 50');
  // 'tax': tax and charges, shared by what each person had (never tapped). 'shared': split evenly (water).
  // 'item': a dish, tapped by whoever had it. A line marked shared that is really a tax becomes 'tax'.
  const kind = l.kind === 'tax' || (l.kind === 'shared' && lineKind(name) === 'tax') ? 'tax' : l.kind === 'shared' ? 'shared' : 'item';
  return { id: l.id || rid(3), name, qty, pricePaise, kind, everyone: kind === 'shared' || (kind === 'item' && !!l.everyone), claims: [] };
};

// ---------- votes: "works for me" / "not for me" ----------
function votesOf(s) {
  const out = {};
  for (const p of s.people) {
    for (const id of p.likes || []) (out[id] ||= { likes: [], nos: [] }).likes.push(p.id);
    for (const id of p.nos || []) (out[id] ||= { likes: [], nos: [] }).nos.push(p.id);
  }
  return out;
}
/**
 * Votes are advice for the host, who makes the final pick: "works for me" lifts a place, "not for me"
 * lowers it, but neither hides it. Budgets and diets stay hard rules (the solver already enforces them).
 */
function applyVotes(s, sol) {
  const votes = votesOf(s);
  const ranked = sol.ranked.map((r) => ({ ...r, likes: votes[r.venue.id]?.likes.length || 0, nos: votes[r.venue.id]?.nos.length || 0 }));
  ranked.sort((a, b) => b.compat + b.likes * 6 - b.nos * 8 - (a.compat + a.likes * 6 - a.nos * 8));
  return { ...sol, ranked, top: ranked[0] || null };
}

// ---------- memory: what this crew and this person ate before ----------
function crewMemory(s, me) {
  const keys = new Set(s.people.map((p) => p.student?.key).filter(Boolean));
  const past = allHistory().filter((h) => h.id !== s.id && h.status === 'settled');
  const together = past
    .map((h) => ({ h, shared: h.members.filter((m) => keys.has(m.key)) }))
    .filter((x) => x.shared.length >= 2)
    .sort((a, b) => b.h.date - a.h.date)
    .slice(0, 3)
    .map(({ h, shared }) => ({ title: h.title, date: h.date, venueId: h.venueId, venueName: h.venueName, names: shared.map((m) => m.name), dishes: h.dishes.slice(0, 6) }));
  let mine = null;
  if (me?.student?.key) {
    const mineH = historyFor(me.student.key).filter((h) => h.status === 'settled');
    const dishes = [...new Set(mineH.flatMap((h) => h.perPerson?.[me.student.key] || []))].filter((d) => !/meal$|estimated/i.test(d)).slice(0, 5);
    mine = { dishes, visits: mineH.length };
  }
  return { together, mine };
}

/**
 * What the restaurant sees of a table: the booking, the bill, one payment through Swiggy, the student
 * reward it funds, and what it nets. No names, emails or budgets.
 */
function restaurantView(s) {
  const st = s.bill?.settlement, rw = s.rewards;
  const pays = Object.values(s.payments || {}).filter((p) => p.status !== 'nothing');
  const reward = rw?.released ? rw.totalPaise : 0;
  return {
    venueName: s.booking?.venueName || null,
    booking: s.booking ? { ref: s.booking.orderId, simulated: s.booking.mode !== 'live', guests: s.booking.guests, dateStr: s.booking.dateStr, displayTime: s.booking.displayTime, at: s.booking.bookedAt || null } : null,
    verifiedStudents: s.people.filter((p) => p.student).length,
    bill: st ? { totalPaise: st.billTotalPaise, offerPaise: st.discountPaise, offerLabel: s.bill.pricing?.label || null, toPayPaise: st.billToPayPaise, at: s.bill.submittedAt || null } : null,
    paying: s.bill ? { paid: pays.filter((p) => p.status === 'paid').length, of: pays.length } : null,
    settlement: s.settlement ? { at: s.settlement.at, ref: s.settlement.ref, paidPaise: s.settlement.paidPaise } : null,
    reward: rw ? (rw.eligible ? { percent: rw.percent, paise: reward } : { reason: rw.reason }) : pendingReward(s),
    netPaise: s.settlement ? s.settlement.paidPaise - reward : null,
    cancelled: s.endedAs === 'cancelled',
  };
}

/** Before payment: will this table earn the student reward? Same rules computeRewards applies. */
function pendingReward(s) {
  const o = s.bill?.groupOffer;
  if (!o) return null;
  const students = s.people.filter((p) => p.student).length, spend = s.bill.settlement?.payTotalPaise || 0, minSpend = Math.round((o.minSpend || 0) * 100);
  if (students < (o.minGuests || 0)) return { reason: `needs ${o.minGuests}+ verified students (this table has ${students})` };
  if (spend < minSpend) return { reason: `needs ₹${o.minSpend} paid through Swiggy` };
  return { percent: o.percent, pending: true };
}

/** Move a finished or cancelled group into history. The link keeps showing a read-only summary. */
function archive(s, status) {
  const venue = s.booking ? venuePool(s).find((v) => v.id === s.booking.venueId) : null;
  const items = s.bill?.items || [];
  const perPerson = {};
  for (const p of s.people) {
    if (!p.student) continue;
    perPerson[p.student.key] = items.filter((i) => !i.shared && i.consumers.some((c) => (typeof c === 'string' ? c : c.id) === p.id)).map((i) => i.name.replace(/ ×\d+$/, '')); // the dish, not how many
    if (!perPerson[p.student.key].length && s.selectedVenueId) {
      const sel = solveCached(readyPeople(s), venuePool(s)).ranked.find((r) => r.venue.id === s.selectedVenueId);
      perPerson[p.student.key] = sel?.perPerson.find((x) => x.personId === p.id)?.meal.items.map((i) => i.name) || [];
    }
  }
  // What each person paid, saved and got back, so their history can show it.
  const mine = {};
  const st = s.bill?.settlement;
  for (const p of s.people) {
    if (!p.student) continue;
    const pp = st?.perPerson.find((x) => x.id === p.id);
    const rw = s.rewards?.released ? s.rewards.perPerson?.find((x) => x.id === p.id)?.rewardPaise || 0 : 0;
    mine[p.student.key] = { paidPaise: pp?.payPaise || 0, savedPaise: pp?.discountPaise || 0, rewardPaise: rw, coveredBy: s.payments?.[p.id]?.coveredBy ? s.people.find((x) => x.id === s.payments[p.id].coveredBy)?.name || null : null };
  }
  addHistory({
    id: s.id, title: s.title, status, date: Date.now(),
    venueId: venue?.id || s.booking?.venueId || null, venueName: s.booking?.venueName || null, cuisines: venue?.cuisines || [], area: venue?.area || null,
    when: s.booking ? { date: s.booking.dateStr, time: s.booking.displayTime } : s.plan ? { date: s.plan.date, time: s.plan.time } : null,
    members: s.people.filter((p) => p.student).map((p) => ({ key: p.student.key, name: p.name })),
    dishes: [...new Set(items.filter((i) => !i.shared).map((i) => i.name.replace(/ ×\d+$/, '')))],
    perPerson,
    mine,
    paidPaise: s.settlement?.paidPaise || 0,
    rewardPaise: s.rewards?.released ? s.rewards.totalPaise : 0,
  });
  s.archived = true;
  s.endedAs = status;
}

const myPrefsFromBody = (b, prev = {}) => {
  const out = { ...prev };
  if ('budget' in b) {
    const n = Number(b.budget);
    if (!Number.isFinite(n) || n < 20 || n > 20000) throw new HttpError(400, 'Budget must be between ₹20 and ₹20,000 per person');
    out.budget = Math.round(n);
  }
  if ('diet' in b) {
    if (!DIETS[b.diet]) throw new HttpError(400, 'Unknown dietary choice');
    out.diet = b.diet;
  }
  const list = (v, allowed) => [...new Set((Array.isArray(v) ? v : []).map(String))].filter((x) => !allowed || allowed.includes(x)).slice(0, 8);
  if ('cuisines' in b) out.cuisines = list(b.cuisines, CUISINES);
  if ('cravings' in b) out.cravings = list(b.cravings, CRAVINGS);
  if ('avoid' in b) out.avoid = list(b.avoid, CRAVINGS).filter((c) => !(out.cravings || []).includes(c));
  if ('wants' in b) out.wants = list(b.wants).map((w) => w.slice(0, 60));
  // Times that suit you (any one is fine); none means any time.
  if ('times' in b) out.times = [...new Set((Array.isArray(b.times) ? b.times : []).map(String).filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)))].sort().slice(0, 8);
  return out;
};

// ---------- routes ----------
async function api(req, res, u) {
  const m = (method, re) => req.method === method && re.test(u.pathname) && u.pathname.match(re);
  let r;

  if ((r = m('GET', /^\/api\/config$/)))
    return send(res, 200, { locations: Object.values(LOCATIONS).map((l) => ({ id: l.id, label: l.label })), defaultLocation: live ? DEFAULT_LOCATION : null, mode: MODE, ai: aiEnabled(), billReader: scanner.visionUsable() ? 'server' : 'phone', visionError: scanner.vision.error, live: live?.status() || null, cuisines: CUISINES, cravings: CRAVINGS, diets: DIETS, taxRate: TAX_RATE, dishNames: [...new Set([...DISHES, ...VENUES.flatMap((v) => v.menu.map((i) => i.name)), ...(DEMO_FILL ? DEMO_CATALOG.flatMap((v) => v.menu.map((i) => i.name)) : [])])] });

  if ((r = m('GET', /^\/api\/qr$/))) {
    const text = u.searchParams.get('text') || '';
    if (!text || text.length > 500) throw new HttpError(400, 'text required');
    const svg = await QRCode.toString(text, { type: 'svg', margin: 1, width: 220 });
    return send(res, 200, svg, 'image/svg+xml');
  }

  if ((r = m('POST', /^\/api\/parse$/))) {
    const b = await readBody(req);
    const names = [...new Set([...DISHES, ...VENUES.flatMap((v) => v.menu.map((i) => i.name)), ...(DEMO_FILL ? DEMO_CATALOG.flatMap((v) => v.menu.map((i) => i.name)) : [])])];
    return send(res, 200, await parsePrefs(String(b.text || '').slice(0, 400), names));
  }

  // create
  // ---- student verification (simulated; see server/verify.js) ----
  if ((r = m('POST', /^\/api\/verify\/start$/))) {
    const b = await readBody(req);
    try { return send(res, 200, startVerification(String(b.email || '').slice(0, 120))); } catch (e) { throw new HttpError(e.status || 400, e.message); }
  }
  if ((r = m('POST', /^\/api\/verify\/confirm$/))) {
    const b = await readBody(req);
    try { return send(res, 200, confirmVerification(b.challengeId, b.code)); } catch (e) { throw new HttpError(e.status || 400, e.message); }
  }

  // Is this browser's remembered sign-in still good? Lets the page ask again before anyone types their name.
  if ((r = m('GET', /^\/api\/verify\/me$/))) {
    const st = studentFor(req.headers['x-student']);
    if (!st) throw new HttpError(401, 'Verify your college email again');
    return send(res, 200, { institution: st.institution, masked: st.masked, name: st.name?.first || null });
  }

  if ((r = m('GET', /^\/api\/history$/))) {
    const st = studentFor(req.headers['x-student']);
    if (!st) throw new HttpError(401, 'Verify first');
    return send(res, 200, historyFor(st.emailHash).slice(0, 50).map((h) => ({
      id: h.id, title: h.title, status: h.status, date: h.date, when: h.when || null, venueName: h.venueName, area: h.area || null, cuisines: h.cuisines || [],
      names: h.members.map((m) => m.name), others: h.members.filter((m) => m.key !== st.emailHash).map((m) => m.name),
      paidPaise: h.paidPaise, rewardPaise: h.rewardPaise,
      mine: h.mine?.[st.emailHash] || null,
      myDishes: h.perPerson?.[st.emailHash] || [],
    })));
  }

  if ((r = m('POST', /^\/api\/sessions$/))) {
    const b = await readBody(req);
    const student = studentFor(b.studentToken);
    if (!student) throw new HttpError(403, 'Verify your college email first');
    const name = (String(b.hostName || '').trim() || student.name?.first || '').slice(0, 30);
    if (!name) throw new HttpError(400, 'Your name is required');
    // No date or time given: 8 pm today, or tomorrow if that's too soon.
    const plan = parsePlan(b.date || b.time ? b : { ...b, date: planEpoch({ date: istDate(0), time: '20:00' }) * 1000 > Date.now() + 30 * 60e3 ? istDate(0) : istDate(1), time: '20:00' });
    if (plan.place && !live) plan.place = null; // demo restaurants don't move
    const host = { id: rid(3), name, token: token(), isHost: true, joinedAt: Date.now(), student: { institution: student.institution, masked: student.masked, key: student.emailHash, at: student.at } };
    const s = putSession({
      id: rid(4),
      title: String(b.title || 'Group dinner').slice(0, 60),
      stage: 'gather',
      people: [host],
      selectedVenueId: null,
      liveVenues: [],
      switch: null,
      booking: null,
      bill: null,
      payments: {},
      settlement: null,
      rewards: null,
      location: live ? (LOCATIONS[b.location] ? b.location : DEFAULT_LOCATION) : null,
      plan,
      lines: [],
      again: (() => { const h = b.again && historyFor(student.emailHash).find((x) => x.id === String(b.again)); return h ? { title: h.title, names: h.members.filter((m) => m.key !== student.emailHash).map((m) => m.name) } : null; })(),
      createdAt: Date.now(),
    });
    return send(res, 201, { sessionId: s.id, me: { id: host.id, token: host.token } });
  }

  // session-scoped
  const sm = u.pathname.match(/^\/api\/sessions\/([a-f0-9]+)(?:\/([a-z-]+))?$/);
  if (sm) {
    const s = getSession(sm[1]);
    if (!s) throw new HttpError(404, 'Session not found');
    const action = sm[2] || '';

    if (req.method === 'GET' && action === '') return send(res, 200, view(s, req));
    if (req.method === 'GET' && action === 'restaurant') return send(res, 200, restaurantView(s));

    if (req.method === 'GET' && action === 'events') {
      // no-transform stops proxies (e.g. a Cloudflare tunnel) from compressing and holding back events.
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.flushHeaders?.();
      res.write('retry: 2000\n\n');
      const ping = setInterval(() => res.write(': ping\n\n'), 20000); // keeps idle connections open through proxies
      req.on('close', () => clearInterval(ping));
      if (!clients.has(s.id)) clients.set(s.id, new Set());
      clients.get(s.id).add(res);
      req.on('close', () => clients.get(s.id)?.delete(res));
      return;
    }

    if (req.method === 'GET' && action === 'availability') {
      // Live tables (and parking, where Dineout lists it) for the top few places, so nobody has to
      // phone around. Dineout doesn't publish wait times; free reservation slots are the real signal.
      const date = u.searchParams.get('date') || s.plan?.date || istDate(0);
      const ids = String(u.searchParams.get('venues') || '').split(',').filter(Boolean).slice(0, 3);
      const out = {};
      for (const id of ids) {
        const venue = venuePool(s).find((v) => v.id === id);
        if (!venue) continue;
        out[id] = await availabilityFor(s, venue, date).catch((e) => ({ error: e.code === 429 ? 'Swiggy is busy, try again shortly' : 'Times unavailable' }));
      }
      return send(res, 200, { date, venues: out });
    }

    if (req.method === 'GET' && action === 'slots') {
      const venueId = u.searchParams.get('venueId');
      const date = u.searchParams.get('date') || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const venue = venuePool(s).find((v) => v.id === venueId);
      if (!venue) throw new HttpError(404, 'Unknown venue');
      if (venue.source === 'live') {
        const seen = new Set();
        const list = (await live.slots(venue.id, date, s.liveWhere || undefined)).filter(future)
          .filter((x) => x.dateStr === date && !seen.has(x.displayTime) && seen.add(x.displayTime))
          .sort((a, b) => (a.reservationTime || 0) - (b.reservationTime || 0));
        return send(res, 200, { source: 'live', slots: list.map((x) => ({ ...x, slotId: x.key })) }); // one slotId covers a whole day, so the UI picks by time
      }
      return send(res, 200, { source: 'fixture', slots: fixtureSlots(venueId, date).filter((x) => x.dateStr === date && future(x)) });
    }

    if (req.method !== 'POST' && req.method !== 'PUT') throw new HttpError(405, 'Method not allowed');
    const b = await readBody(req, action === 'scan' ? 12e6 : 2e6);
    if (s.archived && action !== 'pay' && action !== 'join') throw new HttpError(409, s.endedAs === 'cancelled' ? 'This plan was cancelled. Start a new group.' : 'This group is finished. Start a new group.');

    if (action === 'join') {
      const student = studentFor(b.studentToken);
      if (!student) throw new HttpError(403, 'Verify your college email first');
      // Same verified email again (new phone, cleared browser, or opening a past dinner): sign them back in as themselves.
      const already = s.people.find((x) => x.student?.key === student.emailHash);
      if (already) return send(res, 200, { me: { id: already.id, token: already.token }, rejoined: true });
      if (s.archived) throw new HttpError(409, s.endedAs === 'cancelled' ? 'This plan was cancelled. Start a new group.' : 'This group is finished. Start a new group.');
      if (s.stage !== 'gather') throw new HttpError(409, 'This group has already booked its table');
      const typed = String(b.name || '').trim().slice(0, 30);
      let name = typed || student.name?.first || '';
      if (!name) throw new HttpError(400, 'Your name is required');
      const taken = (n) => s.people.some((x) => x.name.trim().toLowerCase() === n.toLowerCase());
      // Two Anweshas: use the surname initial from the email if we have it, so nobody has to type anything.
      if (taken(name) && !typed && student.name?.initial) name = `${name} ${student.name.initial}`;
      if (taken(name)) { const nice = name[0].toUpperCase() + name.slice(1); throw new HttpError(409, `Someone called ${nice} is already in this group. Add your surname initial, like ${nice} B.`); }
      if (s.people.length >= 20) throw new HttpError(409, 'Dineout bookings take at most 20 guests');
      const p = { id: rid(3), name, token: token(), isHost: false, joinedAt: Date.now(), student: { institution: student.institution, masked: student.masked, key: student.emailHash, at: student.at } };
      s.people.push(p);
      putSession(s);
      broadcast(s.id);
      return send(res, 201, { me: { id: p.id, token: p.token } });
    }

    if (action === 'me') {
      const me = needMe(s, req);
      if (s.stage !== 'gather') throw new HttpError(409, 'Choices are locked once a table is booked');
      const wasReady = ready(me);
      const before = readyPeople(s).map((p) => ({ ...p }));
      const prev = solveCached(before, venuePool(s));
      Object.assign(me, myPrefsFromBody(b, me));
      s.switch = null;
      if (wasReady && ready(me) && prev.ranked.length + prev.rejected.length > 0) {
        const next = solveCached(readyPeople(s), venuePool(s));
        const rep = switchReport(prev, next, s.selectedVenueId, me.name);
        s.switch = { ...rep, at: Date.now() };
      }
      putSession(s);
      broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    if (action === 'plan') {
      needHost(s, req);
      if (s.stage !== 'gather') throw new HttpError(409, 'The table is already booked');
      const next = parsePlan({ ...b, place: s.plan?.place ? { lat: s.plan.place.lat, lng: s.plan.place.lng } : null });
      s.plan = { ...s.plan, date: next.date, time: next.time };
      for (const k of availCache.keys()) if (k.includes(':')) availCache.delete(k);
      const [hh, mm] = next.time.split(':').map(Number), at12 = `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
      s.notice = { at: Date.now(), text: `The host moved the plan to ${new Date(next.date + 'T12:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}, ${at12}.` };
      putSession(s); broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    if (action === 'vote') {
      const me = needMe(s, req);
      if (s.stage !== 'gather') throw new HttpError(409, 'Voting closes once a table is booked');
      const id = String(b.venueId || '');
      if (!venuePool(s).some((v) => v.id === id)) throw new HttpError(404, 'Unknown restaurant');
      me.likes = (me.likes || []).filter((x) => x !== id);
      me.nos = (me.nos || []).filter((x) => x !== id);
      if (b.value === 'like') me.likes.push(id);
      else if (b.value === 'no') me.nos.push(id);
      putSession(s); broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    if (action === 'leave') {
      // Last-minute opt-out. Allowed until the bill is split; after that the shares already include you.
      const me = needMe(s, req);
      if (me.isHost) throw new HttpError(409, 'As the host, cancel the plan instead (or ask someone else to host)');
      if (s.archived) throw new HttpError(409, 'This group has ended');
      if (s.bill) throw new HttpError(409, 'The bill has already been split. Ask the host to settle it first');
      s.people = s.people.filter((p) => p.id !== me.id);
      dropOrdersOf(s, me.id);
      if (s.booking) s.booking.guests = s.people.length; // live bookings must be changed in the Swiggy app
      s.notice = { at: Date.now(), text: `${me.name} can't make it and left the group.` };
      s.switch = null;
      putSession(s); broadcast(s.id);
      return send(res, 200, { left: true });
    }

    if (action === 'remove') {
      // Host removes someone who joined but never chose (or isn't coming), so the group isn't stuck.
      needHost(s, req);
      if (s.bill) throw new HttpError(409, 'The bill has already been split');
      const target = s.people.find((p) => p.id === b.personId);
      if (!target || target.isHost) throw new HttpError(400, 'Pick a member to remove');
      s.people = s.people.filter((p) => p.id !== target.id);
      dropOrdersOf(s, target.id);
      if (s.booking) s.booking.guests = s.people.length;
      s.notice = { at: Date.now(), text: `${target.name} was removed by the host.` };
      putSession(s); broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    if (action === 'cover') {
      // Host pays someone's share so the table can settle (e.g. their phone died). Simulated payment.
      const host = needHost(s, req);
      const pay = s.payments?.[b.personId];
      if (!pay) throw new HttpError(404, 'No share for that person');
      if (pay.status === 'nothing') throw new HttpError(409, 'They have nothing to pay');
      if (pay.status !== 'paid') Object.assign(pay, { status: 'paid', at: Date.now(), ref: 'UPI-' + rid(3).toUpperCase(), coveredBy: host.id });
      req.coveredSettle = true;
    }

    if (action === 'cancel') {
      needHost(s, req);
      if (s.settlement) throw new HttpError(409, 'Already paid; nothing to cancel');
      if (Object.values(s.payments || {}).some((p) => p.status === 'paid')) throw new HttpError(409, 'Someone has already paid their share, so the plan can\'t be cancelled here');
      archive(s, 'cancelled');
      s.stage = 'cancelled';
      putSession(s); broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    if (action === 'select') {
      needHost(s, req);
      if (s.stage !== 'gather') throw new HttpError(409, 'Already booked');
      const waiting = s.people.filter((p) => !ready(p));
      if (b.venueId && waiting.length) throw new HttpError(409, `Wait until everyone has chosen (${waiting.map((p) => p.name).join(', ')} still choosing), or remove them`);
      if (b.venueId && !venuePool(s).some((v) => v.id === b.venueId)) throw new HttpError(404, 'Unknown venue');
      s.selectedVenueId = b.venueId || null;
      s.switch = null;
      putSession(s);
      broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    if (action === 'live-venues') {
      needHost(s, req);
      if (!live) throw new HttpError(400, 'Start the server with SWIGGY_MODE=live to search real Dineout venues');
      if (!live.status().loggedIn) throw new HttpError(401, 'Connect Swiggy first');
      s.seeded = true;
      loadLive(s, String(b.query || '').slice(0, 60) || 'restaurants');
      return send(res, 202, { started: true });
    }

    if (action === 'book') {
      needHost(s, req);
      if (s.booking) throw new HttpError(409, 'Already booked');
      if (b.confirm !== true) throw new HttpError(400, 'Confirm the booking first');
      const sol = solveCached(readyPeople(s), venuePool(s));
      const sel = sol.ranked.find((r) => r.venue.id === s.selectedVenueId);
      if (!sel) throw new HttpError(409, 'Pick a venue that works for everyone first');
      const guests = readyPeople(s).length;
      if (guests < s.people.length) throw new HttpError(409, `${s.people.length - guests} member(s) have not entered budget and diet yet`);
      if (guests < 1 || guests > 20) throw new HttpError(400, 'Guest count must be 1 to 20');
      const venue = venuePool(s).find((v) => v.id === sel.venue.id);

      if (venue.source === 'live') {
        const date = b.date || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        const slot = (await live.slots(venue.id, date, s.liveWhere || undefined)).find((x) => x.key === String(b.slotId));
        if (!slot || !future(slot)) throw new HttpError(409, 'That time is no longer available. Pick another.');
        const deal = (slot.deals || []).find((d) => d.isFree && !d.soldOut);
        const base = { venueId: venue.id, venueName: venue.name, guests, dateStr: slot.dateStr || date, displayTime: slot.displayTime, reservationTime: slot.reservationTime ? Number(slot.reservationTime) * 1000 : undefined, bookedAt: Date.now() };
        if (process.env.ALLOW_LIVE_BOOKING === '1' && deal) {
          const result = await live.book({ restaurantId: venue.id, slot, deal, guestCount: guests, confirm: true, where: s.liveWhere || undefined });
          s.booking = { ...base, mode: 'live', orderId: result?.orderId || result?.bookingId || null, raw: result };
        } else {
          // Real restaurant and real time, but no reservation is made unless ALLOW_LIVE_BOOKING=1.
          s.booking = { ...base, mode: 'simulated', orderId: 'SIM-' + rid(3).toUpperCase(), note: deal ? 'Live booking is turned off' : 'No free reservation deal at that time' };
        }
      } else {
        const slot = fixtureSlots(venue.id, b.date || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })).find((x) => x.slotId === Number(b.slotId));
        if (!slot || slot.availableInventory <= 0 || !future(slot)) throw new HttpError(409, 'That time is no longer available. Pick another.');
        s.booking = {
          mode: 'simulated',
          orderId: 'SIM-' + rid(3).toUpperCase(),
          venueId: venue.id,
          venueName: venue.name,
          guests,
          dateStr: slot.dateStr,
          displayTime: slot.displayTime,
          reservationTime: slot.reservationTime * 1000,
          bookedAt: Date.now(),
        };
      }
      s.stage = 'booked';
      putSession(s);
      broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    // ---- after dinner: the host scans the bill, and everyone puts their name on what they had ----
    if (['scan', 'line', 'line-remove', 'claim'].includes(action)) {
      const me = needMe(s, req);
      if (!s.booking) throw new HttpError(409, 'Book a table first');
      if (s.bill) throw new HttpError(409, 'The bill has been split. Ask the host to reopen it to change anything');
      s.lines ||= [];
      if (action === 'scan') {
        needHost(s, req);
        if (s.lines.some((l) => l.claims.length) && b.replace !== true) throw new HttpError(409, 'People have already put their names on lines. Scanning again starts over');
        let r;
        if (typeof b.text === 'string' && !b.image) {
          // Read on the phone (offline OCR there): the server only turns the text into lines, by the same rules.
          const p = parseBillText(b.text.slice(0, 20000));
          r = { ...p, source: 'ocr', checked: checksOut(p), lowConfidence: b.confidence != null && Number(b.confidence) < 55 };
          r.warnings = readingWarnings(r);
          // A vision reading of this same photo that didn't add up: keep whichever of the two is better.
          const v = s.visionDraft && Date.now() - s.visionDraft.at < 10 * 60e3 ? s.visionDraft.r : null;
          if (v && v.lines.length && !r.checked && (v.lines.length >= r.lines.length || !r.lines.length)) r = v;
          s.visionDraft = null;
          if (!r.lines.length) throw new HttpError(422, r.warnings[0] || "Couldn't find any dishes on that photo. Try again in better light, flat and close, or type the bill in.");
        }
        const m = String(b.image || '').match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
        if (!r && !m) throw new HttpError(400, 'Send a photo of the bill');
        const { scanBill } = await import('./scan.js');
        const o = String(b.original || '').match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
        const a = String(b.alt || '').match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
        if (!r) try { r = await scanBill(Buffer.from(m[2], 'base64'), m[1], o ? { buffer: Buffer.from(o[2], 'base64'), mediaType: o[1] } : null, a ? Buffer.from(a[2], 'base64') : null, { visionOnly: b.phoneCanRead === true }); } catch (e) { if (e?.status) throw new HttpError(e.status, e.message); console.warn('Scan failed:', String(e?.message || e).slice(0, 160)); throw new HttpError(422, "Couldn't read that photo. Try again, flat and in good light, or type the bill in"); }
        if (r.tryPhone) { // the vision model couldn't settle it: the phone reads it now, and the better reading is kept
          s.visionDraft = r.lines.length ? { r: { ...r, tryPhone: undefined }, at: Date.now() } : null;
          putSession(s);
          return send(res, 202, { tryPhone: true });
        }
        if (!r.lines.length) throw new HttpError(422, r.warnings[0]);
        s.lines = r.lines.slice(0, 80).map(lineFrom);
        s.scan = { source: r.source, checked: !!r.checked, printedTotalPaise: r.printedTotalPaise, adjustPaise: r.adjustPaise, warnings: r.warnings, notes: r.notes || [], at: Date.now() };
        for (const p of s.people) p.orderDone = false;
      } else if (action === 'line') {
        needHost(s, req);
        if ('name' in b && ['total', 'subtotal', 'pay'].includes(billLine(String(b.name || '')))) throw new HttpError(400, "That's the bill's total or a payment, not something anyone ate. Leave it out: the lines add up on their own");
        if (b.id) {
          const l = s.lines.find((x) => x.id === b.id);
          if (!l) throw new HttpError(404, 'That line is gone');
          const next = lineFrom({ ...l, ...b, kind: b.kind || l.kind, pricePaise: 'price' in b ? undefined : l.pricePaise, price: b.price }, 0);
          if (next.kind !== l.kind) Object.assign(l, { everyone: next.everyone, claims: next.kind === 'item' ? l.claims : [] });
          Object.assign(l, { name: next.name, qty: next.qty, pricePaise: next.pricePaise, kind: next.kind });
        } else {
          if (s.lines.length >= 80) throw new HttpError(409, 'That is a long bill. Split equally instead');
          // A new line typed as "CGST 2.5%" counts as tax unless the host deliberately chose its kind.
          s.lines.push(lineFrom(!b.kindChosen && (b.kind || 'item') === 'item' && lineKind(String(b.name || '')) === 'tax' ? { ...b, kind: 'tax' } : b, s.lines.length));
          s.scan ||= { source: 'typed', printedTotalPaise: null, adjustPaise: 0, warnings: [], at: Date.now() };
        }
      } else if (action === 'line-remove') {
        needHost(s, req);
        s.lines = s.lines.filter((x) => x.id !== b.id);
      } else {
        // claim: your own name on a line (anyone), someone else's (host), or "everyone"/"clear"
        const l = s.lines.find((x) => x.id === b.lineId);
        if (!l) throw new HttpError(404, 'That line is gone');
        if (l.kind === 'tax') throw new HttpError(400, 'Tax and charges are shared by what each person had, so nobody taps them');
        const who = b.personId || me.id;
        if (who !== me.id && !me.isHost) throw new HttpError(403, 'Only the host can put someone else\'s name on a line');
        if (!s.people.some((p) => p.id === who)) throw new HttpError(404, 'Not in this group');
        if (b.op === 'everyone') { l.everyone = true; l.claims = []; }
        else if (b.op === 'clear') { if (!me.isHost) throw new HttpError(403, 'Only the host can clear a line'); l.everyone = false; l.claims = []; }
        else {
          if (l.everyone) { l.everyone = false; l.claims = s.people.map((p) => p.id); } // "everyone" becomes an explicit list you can edit
          l.claims = l.claims.includes(who) ? l.claims.filter((x) => x !== who) : [...l.claims, who];
        }
      }
      putSession(s); broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    if (action === 'orders-done') { // "I've put my name on everything I had"
      const me = needMe(s, req);
      if (!s.booking || s.bill) throw new HttpError(409, 'Not now');
      me.orderDone = b.done !== false;
      putSession(s); broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    // ---- the host splits the bill: one settlement through Swiggy Dineout Pay ----
    if (action === 'bill') {
      const host = needHost(s, req);
      if (!s.booking) throw new HttpError(409, 'Book a table first');
      if (s.settlement) throw new HttpError(409, 'Already settled with the restaurant');
      if (Object.values(s.payments || {}).some((p) => p.status === 'paid')) throw new HttpError(409, 'Someone has already paid their share, so the bill is locked');
      if (s.people.some((p) => !p.student)) throw new HttpError(403, 'Everyone must be a verified student to split through Swiggy');
      const people = s.people.map((p) => ({ id: p.id, name: p.name }));
      const mode = b.mode === 'equal' ? 'equal' : 'items';
      const linesSum = (s.lines || []).reduce((t, l) => t + l.pricePaise, 0) + (s.scan?.adjustPaise || 0);
      const billTotalPaise = b.billTotal != null && b.billTotal !== '' ? toPaise(b.billTotal) : s.scan?.printedTotalPaise || linesSum;
      if (!(billTotalPaise > 0) || billTotalPaise > toPaise(500000)) throw new HttpError(400, 'Enter the total printed on the restaurant\'s bill');
      const everyoneIds = s.people.map((p) => p.id);
      const present = new Set(everyoneIds);
      // Tax and charge lines never become dishes: the bill total minus the dishes (so tax, service, round-off,
      // discounts) is shared in proportion to each person's food by computeSplit.
      const charges = (s.lines || []).filter((l) => l.kind === 'tax');
      const lines = (s.lines || []).filter((l) => l.kind !== 'tax');
      const unclaimed = lines.filter((l) => !l.everyone && !l.claims.some((id) => present.has(id)));
      if (mode === 'items') {
        if (!lines.length) throw new HttpError(400, 'Scan the bill (or type it in) first, or split equally');
        if (unclaimed.length && b.force !== true) throw new HttpError(409, `Nobody has put their name on ${unclaimed.map((l) => l.name).slice(0, 3).join(', ')}${unclaimed.length > 3 ? ` and ${unclaimed.length - 3} more` : ''}`);
      }
      // Lines come only from the scanned (or typed) bill, never from the request. Unclaimed lines are split
      // between everyone when the host splits anyway; shared lines (tax, service, water) always are.
      const items = lines.map((l) => ({ id: l.id, shared: !!l.everyone, name: l.qty > 1 ? `${l.name} ×${l.qty}` : l.name, pricePaise: l.pricePaise, consumers: l.everyone || !l.claims.some((id) => present.has(id)) ? everyoneIds : l.claims.filter((id) => present.has(id)) }));
      // Price the bill the way Dineout Pay would. Live: create_cart(cartType DINEOUT, billAmount) returns
      // bill.billToPay with the restaurant's offers applied; it creates a cart only, no payment.
      // It runs only when ALLOW_LIVE_CART=1; otherwise the restaurant's listed "Flat N% off" is applied.
      const venue = venuePool(s).find((v) => v.id === s.booking.venueId) || {};
      const offer = parseDineoutOffer(venue.offers || []);
      let pricing = { source: 'demo', ...demoBillToPay(billTotalPaise, offer.percent), percent: offer.percent, cashback: offer.cashback, label: offer.percent ? `Flat ${offer.percent}% off with Dineout Pay` : 'No instant Dineout Pay offer at this restaurant' };
      if (live && venue.source === 'live' && process.env.ALLOW_LIVE_CART === '1') {
        try {
          const cart = await live.call('create_cart', { restaurantId: venue.id, cartType: 'DINEOUT', billAmount: billTotalPaise / 100, latitude: (s.liveWhere || LOCATION).latitude, longitude: (s.liveWhere || LOCATION).longitude }, { mutating: true });
          const toPay = Number(String(cart?.bill?.billToPay ?? cart?.cart?.bill?.billToPay ?? '').replace(/[^\d.]/g, ''));
          if (toPay > 0 && toPay <= billTotalPaise / 100) pricing = { ...pricing, source: 'swiggy', billToPayPaise: Math.round(toPay * 100), discountPaise: billTotalPaise - Math.round(toPay * 100), cartKey: cart?.cartKey || null, label: 'Price from Swiggy Dineout Pay' };
        } catch (e) { pricing.note = `Couldn't get Swiggy's price (${e.message.slice(0, 80)}); used the listed offer.`; }
      }
      let settlement;
      try {
        settlement = computeSettlement({ people, items: mode === 'equal' ? [] : items, mode, taxRate: TAX_RATE, billTotalPaise, billToPayPaise: pricing.billToPayPaise });
      } catch (e) { throw new HttpError(400, e.message); }
      const subtotal = items.reduce((t, i) => t + i.pricePaise, 0);
      const expected = subtotal + charges.reduce((t, l) => t + l.pricePaise, 0) + (s.scan?.adjustPaise || 0);
      const checks = [];
      if (mode === 'items' && Math.abs(billTotalPaise - expected) > 100) checks.push(billTotalPaise > expected ? `The total is ${inr(billTotalPaise - expected)} more than the bill's lines. It's shared in proportion to what each person had.` : `The total is ${inr(expected - billTotalPaise)} less than the bill's lines (a discount?), so everyone's share is a little lower.`);
      if (mode === 'items' && unclaimed.length) checks.push(`Nobody claimed ${unclaimed.map((l) => l.name).join(', ')}, so ${unclaimed.length > 1 ? 'they were' : 'it was'} split between everyone.`);
      const nothing = settlement.perPerson.filter((p) => p.payPaise === 0).map((p) => p.name);
      if (nothing.length) checks.push(`${nothing.join(', ')} had nothing on the bill, so ${nothing.length > 1 ? 'they pay' : 'pays'} nothing.`);
      s.bill = { items, mode, billTotalPaise, pricing, settlement, checks, groupOffer: venue.groupOffer || null, submittedAt: Date.now() };
      // A zero share needs no payment; nobody is ever asked to pay a negative amount.
      s.payments = Object.fromEntries(settlement.perPerson.map((p) => [p.id, p.payPaise > 0 ? { status: 'due', amountPaise: p.payPaise } : { status: 'nothing', amountPaise: 0 }]));
      s.rewards = null;
      s.stage = 'billed';
      putSession(s);
      broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    if (action === 'reopen') {
      needHost(s, req);
      if (!s.bill || s.settlement) throw new HttpError(409, 'Nothing to reopen');
      if (Object.values(s.payments || {}).some((p) => p.status === 'paid')) throw new HttpError(409, 'Someone has already paid, so the bill can\'t change');
      s.bill = null; s.payments = {}; s.stage = 'booked'; // the lines and names stay, so only the mistake needs fixing
      for (const p of s.people) p.orderDone = false;
      putSession(s); broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    if (action === 'pay' || req.coveredSettle) {
      // SIMULATED: each member pays their share to Swiggy (UPI), and Swiggy settles the restaurant once.
      // No MCP tool completes a Dineout bill payment, so nothing real is charged.
      if (!req.coveredSettle) {
        const me = needMe(s, req);
        if (!me.student) throw new HttpError(403, 'Verify as a student to pay through Swiggy');
        const pay = s.payments?.[me.id];
        if (!pay) throw new HttpError(409, 'The host hasn\'t started the payment yet');
        if (pay.status === 'nothing' || !(pay.amountPaise > 0)) throw new HttpError(409, 'You have nothing to pay on this bill');
        if (pay.status !== 'paid') Object.assign(pay, { status: 'paid', at: Date.now(), ref: 'UPI-' + rid(3).toUpperCase() });
      }
      if (Object.values(s.payments).every((p) => p.status === 'paid' || p.status === 'nothing') && !s.settlement) {
        s.settlement = { at: Date.now(), ref: 'DP-' + rid(3).toUpperCase(), paidPaise: s.bill.settlement.billToPayPaise, simulated: true };
        const venue = venuePool(s).find((v) => v.id === s.booking.venueId) || {};
        const o = venue.groupOffer;
        const st = s.bill.settlement;
        // Reward = % of what each verified member actually paid through Swiggy.
        const rewards = computeRewards({
          offer: o ? { percent: o.percent, minGuests: o.minGuests, minSpendPaise: Math.round(o.minSpend * 100) } : null,
          split: { subtotalPaise: st.payTotalPaise, perPerson: st.perPerson.map((p) => ({ ...p, foodPaise: p.payPaise })) },
          guests: s.people.filter((p) => p.student).length,
        });
        s.rewards = { ...rewards, label: o?.label || null, released: rewards.eligible, simulated: true, at: Date.now() };
        s.stage = 'settled';
        archive(s, 'settled');
      }
      putSession(s);
      broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    throw new HttpError(404, 'Unknown action');
  }

  // live connection
  if (live) {
    if ((r = m('GET', /^\/api\/live\/status$/))) return send(res, 200, { ...live.status(), operatorOnly: PUBLIC });
    if ((r = m('POST', /^\/api\/live\/login$/))) {
      needOperator(req);
      const out = await live.connect();
      return send(res, 200, out);
    }
    if ((r = m('POST', /^\/api\/live\/logout$/))) {
      needOperator(req);
      live.logout();
      return send(res, 200, { ok: true });
    }
  }
  throw new HttpError(404, 'Not found');
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg' };
// The offline bill reader, for phones to run themselves (far quicker than a free server's tenth of a CPU).
// Long-cached: about 15 MB the first time, then from the phone's cache.
const VENDOR = (() => {
  const mod = (p) => { try { return path.dirname(require.resolve(p)); } catch { return null; } };
  const tj = mod('tesseract.js/package.json'), core = mod('tesseract.js-core/package.json'), eng = mod('@tesseract.js-data/eng/package.json');
  return {
    'tesseract.esm.min.js': tj && path.join(tj, 'dist', 'tesseract.esm.min.js'),
    'worker.min.js': tj && path.join(tj, 'dist', 'worker.min.js'),
    'lang/eng.traineddata.gz': eng && path.join(eng, '4.0.0', 'eng.traineddata.gz'),
    core,
  };
})();
function serveVendor(res, rel) {
  const name = rel.replace(/^\/vendor\/tesseract\//, '');
  const file = /^core\/tesseract-core[\w-]*\.(wasm\.js|wasm|js)$/.test(name) && VENDOR.core ? path.join(VENDOR.core, name.slice(5)) : VENDOR[name];
  if (!file || !fs.existsSync(file)) return send(res, 404, 'Not found', 'text/plain');
  const type = file.endsWith('.wasm') ? 'application/wasm' : file.endsWith('.gz') ? 'application/octet-stream' : 'text/javascript; charset=utf-8';
  res.writeHead(200, { 'content-type': type, 'cache-control': 'public, max-age=2592000, immutable' });
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res); // a read error ends this response, never the server
}

function serveStatic(req, res, u) {
  let rel = decodeURIComponent(u.pathname);
  if (rel.startsWith('/vendor/tesseract/')) return serveVendor(res, rel);
  if (/^\/(join|s|restaurant)\/[a-f0-9]+/.test(rel) || rel === '/' || rel === '/history') rel = '/index.html';
  const base = rel.startsWith('/src/') ? ROOT : path.join(ROOT, 'web');
  const file = path.normalize(path.join(base, rel));
  const allowed = rel.startsWith('/src/') ? path.join(ROOT, 'src') : path.join(ROOT, 'web');
  if (!file.startsWith(allowed) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, 'Not found', 'text/plain');
  const cache = rel.startsWith('/brand/') ? 'public, max-age=604800' : 'no-store'; // Swiggy's logos never change; the app's own files might
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': cache });
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

// A public deployment needs a little protection: per-address limits on the costly or spammable
// calls (verification codes, new groups, bill scans). Generous for a real group, tight for a script.
const LIMITS = { 'verify/start': [20, 10 * 60e3], sessions: [20, 10 * 60e3], scan: [12, 10 * 60e3] };
const hits = new Map();
function limited(req, u) {
  if (process.env.PUBLIC_DEPLOY !== '1') return false; // on for the public site (render.yaml), off on a laptop
  const m = u.pathname.match(/^\/api\/(verify\/start|sessions)$/) || (req.method === 'POST' && u.pathname.match(/^\/api\/sessions\/[a-f0-9]+\/(scan)$/));
  if (!m || req.method !== 'POST') return false;
  const [max, win] = LIMITS[m[1]];
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const key = `${m[1]}:${ip}`, now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < win);
  list.push(now); hits.set(key, list);
  if (hits.size > 5000) for (const [k2, v] of hits) if (!v.some((t) => now - t < 3600e3)) hits.delete(k2);
  return list.length > max;
}

// On the public site only the person running it may connect or disconnect the Swiggy account:
// they set ADMIN_KEY in Render and sign in at /oauth/start. On a laptop anyone at the keyboard can.
const PUBLIC = process.env.PUBLIC_DEPLOY === '1';
function operatorOk(key) {
  const want = process.env.ADMIN_KEY || '';
  if (!PUBLIC) return true;
  if (want.length < 12 || typeof key !== 'string') return false;
  const a = crypto.createHash('sha256').update(key).digest(), b = crypto.createHash('sha256').update(want).digest();
  return crypto.timingSafeEqual(a, b);
}
function needOperator(req) {
  if (!operatorOk(req.headers['x-admin-key'])) throw new HttpError(403, 'Only the person running this site can connect Swiggy');
}
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const startPage = (msg = '') => `<!doctype html><meta name="viewport" content="width=device-width"><title>Connect Swiggy</title>
<body style="font:16px system-ui;max-width:420px;margin:60px auto;padding:0 20px"><h1 style="font-size:22px">Connect the Swiggy account</h1>
<p>For the person running this site. Enter the admin key set in Render, then sign in to Swiggy with your phone number.</p>
${msg ? `<p style="color:#b42318">${msg}</p>` : ''}<form method="post"><input type="password" name="key" autocomplete="current-password" placeholder="Admin key" style="font:inherit;padding:10px;width:100%;box-sizing:border-box" required>
<button style="font:inherit;margin-top:12px;padding:10px 16px">Continue to Swiggy sign-in</button></form></body>`;

// A site that has moved (REDIRECT_TO=https://new-address) sends every page and link to the same path there,
// so links people already shared keep working. Its health check still answers here.
const MOVED_TO = (process.env.REDIRECT_TO || '').replace(/\/+$/, '');

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host}`);
  if (MOVED_TO && u.pathname !== '/api/config') {
    res.writeHead(307, { location: MOVED_TO + u.pathname + u.search, 'cache-control': 'no-store' });
    return res.end();
  }
  try {
    if (limited(req, u)) throw new HttpError(429, 'Too many tries from this network. Wait a few minutes and try again.');
    if (u.pathname === '/oauth/start' && live) {
      if (req.method !== 'POST') return send(res, 200, startPage(), 'text/html; charset=utf-8');
      const key = new URLSearchParams(await readRaw(req, 4096)).get('key');
      if (!operatorOk(key)) return send(res, 403, startPage(process.env.ADMIN_KEY ? 'That key is wrong.' : 'Set ADMIN_KEY (12+ characters) in Render first.'), 'text/html; charset=utf-8');
      let out;
      try { out = await live.connect(); } catch (e) {
        console.error('Swiggy sign-in could not start:', e.message);
        const cb = live.provider.redirectUrl;
        return send(res, 502, startPage(`Swiggy didn't start the sign-in (${esc(e.message.slice(0, 120))}). If this keeps happening, check that Swiggy has registered ${esc(cb)} (email builders@swiggy.in).`), 'text/html; charset=utf-8');
      }
      res.writeHead(302, { location: out.needsAuth && out.authUrl ? out.authUrl : '/' });
      return res.end();
    }
    if (u.pathname === '/oauth/callback' && live) {
      const code = u.searchParams.get('code');
      if (!code) return send(res, 400, 'Missing code', 'text/plain');
      await live.finishAuth(code);
      res.writeHead(302, { location: '/' });
      return res.end();
    }
    if (u.pathname.startsWith('/api/')) return await api(req, res, u);
    return serveStatic(req, res, u);
  } catch (e) {
    const code = e instanceof HttpError ? e.code : e.code === 'NEEDS_AUTH' ? 401 : 500;
    if (code === 500) console.error(e);
    send(res, code, { error: e.message, authUrl: e.authUrl });
  }
});

// One bad request must not take the whole site down (on Render that's a 502 until it restarts): log it and keep serving.
process.on('unhandledRejection', (e) => console.error('Unhandled rejection (still running):', e?.stack || e));
process.on('uncaughtException', (e) => { if (e?.code === 'EADDRINUSE') return; console.error('Uncaught exception (still running):', e?.stack || e); });

let port = PORT;
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  // Demo mode can simply move to the next free port. Live mode cannot: the OAuth redirect URI
  // contains the port, so there the user must pick one explicitly.
  if (!process.env.PORT && MODE === 'fixture' && port < PORT + 10) {
    port += 1;
    console.log(`Port ${port - 1} is busy, trying ${port}...`);
    return server.listen(port);
  }
  console.error(`Port ${port} is already in use. Pick another one, e.g.  PowerShell: $env:PORT=3001; npm start`);
  process.exit(1);
});
server.on('listening', () => {
  console.log(`Swiggy Squads on http://localhost:${port}  (mode: ${MODE}${process.env.SWIGGY_FAKE_SAMPLES ? ', recorded Swiggy data' : ''}${aiEnabled() ? ', AI parsing on' : ''})`);
});
server.listen(port);
