// Swiggy Group Dine: HTTP + SSE server. No framework, Node built-ins only (plus qrcode, MCP SDK).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import QRCode from 'qrcode';
import { VENUES, fixtureSlots } from '../src/data/fixtures.js';
import { solve, switchReport } from '../src/shared/solver.js';
import { computeSplit, upiPayLink } from '../src/shared/split.js';
import { computeRewards, verifyBill } from '../src/shared/rewards.js';
import { toPaise, TAX_RATE, DIETS, CUISINES, CRAVINGS } from '../src/shared/model.js';
import { parsePrefs, aiEnabled } from './ai.js';
import { getSession, putSession, rid, token, seenHashes, rememberHash } from './store.js';

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3000);
const MODE = process.env.SWIGGY_MODE === 'live' ? 'live' : 'fixture';

let live = null, LOCATION = null, realMenuFor = null;
if (MODE === 'live') {
  const mod = await import('./live.js');
  live = process.env.SWIGGY_FAKE_SAMPLES ? new (await import('./fake-live.js')).FakeLive(process.env.SWIGGY_FAKE_SAMPLES) : new mod.Live(PORT);
  LOCATION = mod.LOCATION;
  // A restart can leave a group mid-load; let it load again on the next visit.
  for (const s of (await import('./store.js')).allSessions()) if (s.loading || ['searching', 'menus'].includes(s.liveStatus?.state)) { s.loading = false; s.seeded = false; }
  ({ realMenuFor } = await import('./menus.js'));
}

// Real menus are cached for 12 hours so a demo doesn't refetch them (data/menus.json, git-ignored).
const MENU_FILE = path.join(process.cwd(), 'data', 'menus.json');
let menuCache = {};
try { menuCache = JSON.parse(fs.readFileSync(MENU_FILE, 'utf8')); } catch { /* none yet */ }
const saveMenus = () => { try { fs.mkdirSync(path.dirname(MENU_FILE), { recursive: true }); fs.writeFileSync(MENU_FILE, JSON.stringify(menuCache)); } catch { /* best effort */ } };

const SEED_QUERIES = (process.env.SWIGGY_SEED_QUERIES || 'restaurants,cafe,family restaurant,fine dining').split(',').map((q) => q.trim()).filter(Boolean);
const LIVE_TARGET = 12; // usable restaurants to show
const LIVE_SCAN = 20; // most candidates to check, to stay gentle on the API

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
    for (const q of queries) {
      const found = await live.findRestaurants(q, 20);
      where ||= found;
      for (const v of found.venues) if (!seen.has(v.id)) seen.set(v.id, v);
      if (seen.size >= LIVE_SCAN) break;
    }
    const candidates = [...seen.values()].sort((a, b) => (b.costForTwo ? 1 : 0) - (a.costForTwo ? 1 : 0)).slice(0, LIVE_SCAN);
    if (!candidates.length) throw new Error(`Dineout found no restaurants for "${queries.join(', ')}" near campus or in the city.`);
    s.liveWhere = where?.location || null; // slots and bookings must use the same location
    const address = await live.addressInfo().catch(() => null);
    const addressId = address?.id || null;
    s.liveAddress = address ? { label: address.label, by: address.by } : null;
    const usable = [];
    let skipped = 0;
    s.liveStatus = { state: 'menus', done: 0, total: Math.min(LIVE_TARGET, candidates.length), checked: 0, query: queries.join(', '), where: where?.where };
    putSession(s); broadcast(s.id);
    for (const v of candidates) {
      if (usable.length >= LIVE_TARGET) break;
      if (!v.costForTwo || !v.cuisines.length) {
        try {
          const d = await live.details(v.id, s.liveWhere || undefined);
          if (d) Object.assign(v, { costForTwo: v.costForTwo || d.costForTwo, estimatedPerHead: v.estimatedPerHead || d.estimatedPerHead, cuisines: v.cuisines.length ? v.cuisines : d.cuisines, rating: v.rating || d.rating });
        } catch { /* details are a bonus */ }
      }
      const hit = menuCache[v.id];
      let r = hit && Date.now() - hit.at < 12 * 3600e3 ? hit : null;
      if (!r) {
        try { r = { ...(await realMenuFor(live, v, addressId)), at: Date.now() }; if (r.status !== 'no-address') { menuCache[v.id] = r; saveMenus(); } }
        catch (e) { r = { status: 'error', menu: [], error: e.message }; }
      }
      v.menu = r.menu || [];
      v.menuStatus = r.status;
      v.priceUnit = r.priceUnit;
      s.liveStatus.checked += 1;
      if (v.menu.some((i) => i.isMeal) || v.estimatedPerHead) {
        usable.push(v);
        s.liveVenues = [...usable];
        s.liveStatus.done = usable.length;
      } else skipped += 1;
      putSession(s); broadcast(s.id);
    }
    s.liveVenues = usable;
    s.liveStatus = { state: usable.length ? 'ready' : 'error', message: usable.length ? null : 'None of the restaurants found list a menu or price yet.', total: usable.length, real: usable.filter((v) => v.menuStatus === 'real').length, skipped, query: queries.join(', '), where: where?.where, noAddress: !addressId };
  } catch (e) {
    s.liveStatus = { state: 'error', message: e.code === 'NEEDS_AUTH' ? 'Connect Swiggy first.' : e.message, query };
  }
  s.loading = false;
  putSession(s); broadcast(s.id);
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
const readBody = (req) =>
  new Promise((resolve, reject) => {
    let d = '';
    req.on('data', (c) => {
      d += c;
      if (d.length > 2e6) reject(new HttpError(413, 'Body too large'));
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
const venuePool = (s) => (MODE === 'live' && (s.liveVenues || []).length ? s.liveVenues : MODE === 'live' && s.liveStatus && s.liveStatus.state !== 'error' ? [] : VENUES);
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

function sanitisePerson(p) {
  const { token: _t, ...rest } = p;
  return rest;
}

function view(s, req) {
  const me = auth(s, req);
  if (live && !s.seeded && s.stage === 'gather' && live.status().loggedIn) {
    s.seeded = true;
    loadLive(s, null);
  }
  const people = readyPeople(s);
  const solution = solve(people, venuePool(s));
  const selected = s.selectedVenueId ? [...solution.ranked, ...solution.rejected].find((r) => r.venue.id === s.selectedVenueId) : null;
  return {
    id: s.id,
    title: s.title,
    stage: s.stage,
    mode: MODE,
    me: me ? { id: me.id, isHost: me.isHost } : null,
    people: s.people.map(sanitisePerson),
    readyCount: people.length,
    solution: {
      top: solution.top?.venue.id || null,
      ranked: solution.ranked,
      rejected: solution.rejected,
    },
    selectedVenueId: s.selectedVenueId,
    selected,
    liveStatus: s.liveStatus || null,
    liveAddress: me?.isHost ? s.liveAddress || null : null, // the host's own address label; never shown to guests
    dishNames: [...new Set(venuePool(s).flatMap((v) => (v.menu || []).map((i) => i.name)))].slice(0, 400),
    switch: s.switch,
    booking: s.booking,
    bill: s.bill,
    payments: s.payments,
    rewards: s.rewards,
    taxRate: TAX_RATE,
  };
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
  return out;
};

// ---------- routes ----------
async function api(req, res, u) {
  const m = (method, re) => req.method === method && re.test(u.pathname) && u.pathname.match(re);
  let r;

  if ((r = m('GET', /^\/api\/config$/)))
    return send(res, 200, { mode: MODE, ai: aiEnabled(), live: live?.status() || null, cuisines: CUISINES, cravings: CRAVINGS, diets: DIETS, taxRate: TAX_RATE, dishNames: [...new Set(VENUES.flatMap((v) => v.menu.map((i) => i.name)))] });

  if ((r = m('GET', /^\/api\/qr$/))) {
    const text = u.searchParams.get('text') || '';
    if (!text || text.length > 500) throw new HttpError(400, 'text required');
    const svg = await QRCode.toString(text, { type: 'svg', margin: 1, width: 220 });
    return send(res, 200, svg, 'image/svg+xml');
  }

  if ((r = m('POST', /^\/api\/parse$/))) {
    const b = await readBody(req);
    const names = [...new Set(VENUES.flatMap((v) => v.menu.map((i) => i.name)))];
    return send(res, 200, await parsePrefs(String(b.text || '').slice(0, 400), names));
  }

  // create
  if ((r = m('POST', /^\/api\/sessions$/))) {
    const b = await readBody(req);
    const name = String(b.hostName || '').trim().slice(0, 30);
    if (!name) throw new HttpError(400, 'Your name is required');
    const host = { id: rid(3), name, token: token(), isHost: true, joinedAt: Date.now() };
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
      rewards: null,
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

    if (req.method === 'GET' && action === 'events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      if (!clients.has(s.id)) clients.set(s.id, new Set());
      clients.get(s.id).add(res);
      req.on('close', () => clients.get(s.id)?.delete(res));
      return;
    }

    if (req.method === 'GET' && action === 'slots') {
      const venueId = u.searchParams.get('venueId');
      const date = u.searchParams.get('date') || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const venue = venuePool(s).find((v) => v.id === venueId);
      if (!venue) throw new HttpError(404, 'Unknown venue');
      if (venue.source === 'live') {
        const list = await live.slots(venue.id, date, s.liveWhere || undefined);
        return send(res, 200, { source: 'live', slots: list.map((x) => ({ ...x, slotId: x.key })) }); // one slotId covers a whole day, so the UI picks by time
      }
      return send(res, 200, { source: 'fixture', slots: fixtureSlots(venueId, date).filter((x) => x.dateStr === date) });
    }

    if (req.method !== 'POST' && req.method !== 'PUT') throw new HttpError(405, 'Method not allowed');
    const b = await readBody(req);

    if (action === 'join') {
      if (s.stage !== 'gather') throw new HttpError(409, 'This session has already moved past choosing');
      const name = String(b.name || '').trim().slice(0, 30);
      if (!name) throw new HttpError(400, 'Your name is required');
      if (s.people.length >= 20) throw new HttpError(409, 'Dineout bookings take at most 20 guests');
      const p = { id: rid(3), name, token: token(), isHost: false, joinedAt: Date.now() };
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
      const prev = solve(before, venuePool(s));
      Object.assign(me, myPrefsFromBody(b, me));
      s.switch = null;
      if (wasReady && ready(me) && prev.ranked.length + prev.rejected.length > 0) {
        const next = solve(readyPeople(s), venuePool(s));
        const rep = switchReport(prev, next, s.selectedVenueId, me.name);
        s.switch = { ...rep, at: Date.now() };
      }
      putSession(s);
      broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    if (action === 'select') {
      needHost(s, req);
      if (s.stage !== 'gather') throw new HttpError(409, 'Already booked');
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
      const sol = solve(readyPeople(s), venuePool(s));
      const sel = sol.ranked.find((r) => r.venue.id === s.selectedVenueId);
      if (!sel) throw new HttpError(409, 'Pick a venue that works for everyone first');
      const guests = readyPeople(s).length;
      if (guests < s.people.length) throw new HttpError(409, `${s.people.length - guests} member(s) have not entered budget and diet yet`);
      if (guests < 1 || guests > 20) throw new HttpError(400, 'Guest count must be 1 to 20');
      const venue = venuePool(s).find((v) => v.id === sel.venue.id);

      if (venue.source === 'live') {
        const date = b.date || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        const slot = (await live.slots(venue.id, date, s.liveWhere || undefined)).find((x) => x.key === String(b.slotId));
        if (!slot) throw new HttpError(409, 'That time is no longer available');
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
        if (!slot || slot.availableInventory <= 0) throw new HttpError(409, 'That slot is no longer available');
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

    if (action === 'bill') {
      needHost(s, req);
      if (!s.booking) throw new HttpError(409, 'Book a table first');
      if (s.rewards?.released) throw new HttpError(409, 'Rewards already released; the bill is final');
      const people = s.people.map((p) => ({ id: p.id, name: p.name }));
      const items = (Array.isArray(b.items) ? b.items : []).slice(0, 80).map((i, k) => ({
        id: String(k + 1),
        name: String(i.name || `Item ${k + 1}`).slice(0, 60),
        pricePaise: toPaise(i.price),
        consumers: (i.consumers || []).map((c) => (typeof c === 'string' ? c : { id: c.id, w: c.w })),
      }));
      if (!items.length) throw new HttpError(400, 'Add at least one item');
      if (items.some((i) => !Number.isFinite(i.pricePaise) || i.pricePaise <= 0)) throw new HttpError(400, 'Every item needs a price above zero');
      const mode = b.mode === 'equal' ? 'equal' : 'items';
      const billTotalPaise = b.billTotal != null && b.billTotal !== '' ? toPaise(b.billTotal) : undefined;
      const adjustments = {};
      for (const [id, v] of Object.entries(b.adjustments || {})) if (Number(v)) adjustments[id] = toPaise(v);
      let split;
      try {
        split = computeSplit({ people, items, mode, billTotalPaise, taxRate: TAX_RATE, adjustments });
      } catch (e) {
        throw new HttpError(400, e.message);
      }

      const receipt = b.receipt?.hash ? { hash: String(b.receipt.hash).slice(0, 80), name: String(b.receipt.name || '').slice(0, 80) } : null;
      const resub = s.bill?.receipt?.hash === receipt?.hash; // resubmitting the same bill in this session is an edit, not a duplicate
      const seen = resub ? seenHashes().filter((h) => h !== receipt.hash) : seenHashes();
      const verification = verifyBill({
        claimedTotalPaise: split.totalPaise,
        itemsSubtotalPaise: split.subtotalPaise,
        taxRate: TAX_RATE,
        booking: s.booking,
        receipt,
        seenHashes: seen,
        reservedAt: s.booking.reservationTime,
        // A real bill has a printed time (OCR in production). The prototype takes it from the form and
        // defaults to 90 minutes after the reservation so a demo run is not flagged for "billed before dinner".
        billedAt: Number(b.billedAt) || (s.booking.reservationTime ? s.booking.reservationTime + 90 * 60000 : undefined),
      });
      if (verification.result !== 'rejected' && receipt) rememberHash(receipt.hash);

      const hostId = s.people.find((p) => p.isHost).id;
      s.bill = { items, mode, split, verification, receipt, vpa: String(b.vpa || '').slice(0, 60), submittedAt: Date.now() };
      s.payments = Object.fromEntries(split.perPerson.map((p) => [p.id, { status: p.id === hostId ? 'confirmed' : 'owed', amountPaise: p.totalPaise }]));
      s.rewards = null;
      s.stage = 'billed';
      putSession(s);
      broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    if (action === 'pay') {
      const me = needMe(s, req);
      const pay = s.payments[me.id];
      if (!pay) throw new HttpError(409, 'No bill yet');
      if (pay.status === 'owed') pay.status = 'claimed';
      putSession(s);
      broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    if (action === 'confirm-payment') {
      needHost(s, req);
      const pay = s.payments[b.personId];
      if (!pay) throw new HttpError(404, 'Unknown person');
      pay.status = b.confirmed === false ? 'owed' : 'confirmed';
      putSession(s);
      broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    if (action === 'release-rewards') {
      needHost(s, req);
      if (!s.bill) throw new HttpError(409, 'No bill yet');
      if (s.rewards?.released) throw new HttpError(409, 'Already released');
      if (s.bill.verification.result !== 'verified') throw new HttpError(409, `Bill is "${s.bill.verification.result}". Rewards are only released for a verified bill.`);
      const unpaid = Object.values(s.payments).filter((p) => p.status !== 'confirmed').length;
      if (unpaid) throw new HttpError(409, `${unpaid} payment(s) not confirmed yet`);
      const venue = venuePool(s).find((v) => v.id === s.booking.venueId);
      const o = venue.groupOffer;
      const rewards = computeRewards({
        offer: o ? { percent: o.percent, minGuests: o.minGuests, minSpendPaise: Math.round(o.minSpend * 100) } : null,
        split: s.bill.split,
        guests: s.people.length,
      });
      s.rewards = { ...rewards, released: rewards.eligible, simulated: true, at: Date.now() };
      s.stage = 'settled';
      putSession(s);
      broadcast(s.id);
      return send(res, 200, view(s, req));
    }

    if (action === 'upi') {
      const me = needMe(s, req);
      const pay = s.payments[me.id];
      if (!s.bill?.vpa || !pay) throw new HttpError(409, 'The host has not added a UPI ID');
      const host = s.people.find((p) => p.isHost);
      return send(res, 200, { link: upiPayLink({ vpa: s.bill.vpa, payeeName: host.name, amountPaise: pay.amountPaise, note: s.title }) });
    }

    throw new HttpError(404, 'Unknown action');
  }

  // live connection
  if (live) {
    if ((r = m('GET', /^\/api\/live\/status$/))) return send(res, 200, live.status());
    if ((r = m('POST', /^\/api\/live\/login$/))) {
      const out = await live.connect();
      return send(res, 200, out);
    }
    if ((r = m('POST', /^\/api\/live\/logout$/))) {
      live.logout();
      return send(res, 200, { ok: true });
    }
  }
  throw new HttpError(404, 'Not found');
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png' };
function serveStatic(req, res, u) {
  let rel = decodeURIComponent(u.pathname);
  if (/^\/(join|s)\/[a-f0-9]+/.test(rel) || rel === '/') rel = '/index.html';
  const base = rel.startsWith('/src/') ? ROOT : path.join(ROOT, 'web');
  const file = path.normalize(path.join(base, rel));
  const allowed = rel.startsWith('/src/') ? path.join(ROOT, 'src') : path.join(ROOT, 'web');
  if (!file.startsWith(allowed) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, 'Not found', 'text/plain');
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host}`);
  try {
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
  console.log(`Swiggy Group Dine on http://localhost:${port}  (mode: ${MODE}${aiEnabled() ? ', AI parsing on' : ''})`);
});
server.listen(port);
