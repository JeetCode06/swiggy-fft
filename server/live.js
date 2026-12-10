// Swiggy MCP adapter (Dineout). Everything here follows docs/MCP-FACTS.md.
// Reads are retried with backoff; book_table is NEVER retried and is gated twice.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import path from 'node:path';
import fs from 'node:fs';
import { FileOAuthProvider } from './oauth.js';
import { SERVERS, args } from '../src/mcp/contract.js';

const BASE = process.env.SWIGGY_MCP_BASE || 'https://mcp.swiggy.com';
// Where a group eats. Each place has a search point, a wider "city" fallback, and the words used to
// pick the matching saved Swiggy address (Food menus depend on the delivery address).
export const LOCATIONS = {
  campus: {
    id: 'campus', label: 'NIT Calicut', short: 'near campus',
    near: { latitude: 11.3215, longitude: 75.934 },
    city: { latitude: 11.2588, longitude: 75.7804, name: 'Kozhikode' },
    keywords: ['kozhikode', 'calicut', 'nitc', 'nit campus', '673'],
  },
};
export const DEFAULT_LOCATION = LOCATIONS[process.env.LIVE_LOCATION] ? process.env.LIVE_LOCATION : 'campus';
export const locationFor = (id) => LOCATIONS[id] || LOCATIONS[DEFAULT_LOCATION];
// Kept for older callers: the default place's search point and city.
export const LOCATION = locationFor().near;
export const CITY = locationFor().city;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Swiggy publishes no numeric rate limit but does return 429 under bursts (seen in testing), and asks
// clients not to burst. So calls to each server are spaced out, one at a time.
const minGap = () => Number(process.env.SWIGGY_MIN_GAP_MS || 350); // read each time so scripts can slow it down
// Swiggy caps calls per account without saying how many, and a 429 seems to last a while.
// So this app keeps its own, lower ceiling, and after a real 429 it stops calling Swiggy for a
// cool-down instead of retrying into the limit (which only extends it).
const HOURLY_BUDGET = Number(process.env.SWIGGY_HOURLY_BUDGET || 150);
const COOLDOWN_MS = Number(process.env.SWIGGY_COOLDOWN_MIN || 20) * 60e3;
const RATE_RETRY_MS = () => Number(process.env.SWIGGY_RATE_RETRY_MS || 5000);
const isRateLimit = (e) => e?.code === 429 || /\b429\b|rate.?limit|too many/i.test(e?.message || '');
const isTransient = (e) => isRateLimit(e) || [500, 502, 503, 504].includes(e?.code) || /timeout|ECONN|fetch failed|socket hang up/i.test(e?.message || '');

export class Live {
  constructor(port) {
    this.provider = new FileOAuthProvider({
      // On a laptop Swiggy accepts http://localhost. A deployed site needs its HTTPS callback
      // registered with Swiggy (email builders@swiggy.in, per docs/start/authenticate), then PUBLIC_URL set.
      redirectUrl: process.env.PUBLIC_URL ? `${process.env.PUBLIC_URL.replace(/\/+$/, '')}/oauth/callback` : `http://localhost:${port}/oauth/callback`,
      file: path.join(process.cwd(), '.swiggy-auth.json'),
    });
    this.clients = new Map(); // server name -> connected Client (one OAuth sign-in covers every server)
    this.pendingTransport = null;
    this.chain = Promise.resolve(); // servers are initialised one at a time, as the docs ask
    this.queues = new Map(); // server -> promise chain, so calls never burst
    this.lastCall = new Map();
    this.slotCache = new Map();
    // Swiggy caps calls per user and asks callers to cache restaurant metadata and menu images.
    // Searches and details are kept on disk (data/live-cache.json, git-ignored; no personal data),
    // so test groups and restarts don't spend the account's quota again.
    this.cacheFile = path.join(process.cwd(), 'data', 'live-cache.json');
    try { this.cache = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8')); } catch { this.cache = {}; }
    this.callTimes = (this.cache['meta:calls']?.v || []).filter((t) => t > Date.now() - 3600e3); // survives restarts
    this.stats = { calls: 0, saved: 0 };
  }

  /** How much of Swiggy we've used: calls in the last hour, the local ceiling, and any cool-down. */
  usage() {
    const until = this.cache['meta:cooldown']?.v || 0;
    return { lastHour: this.callTimes.filter((t) => t > Date.now() - 3600e3).length, budget: HOURLY_BUDGET, coolingDownUntil: until > Date.now() ? until : null, ...this.stats };
  }

  _check({ essential = false } = {}) {
    const until = this.cache['meta:cooldown']?.v || 0;
    if (until > Date.now()) {
      const err = new Error(`Swiggy rate-limited this account, so the app is pausing Swiggy calls for ${Math.ceil((until - Date.now()) / 60e3)} more minutes to let the limit clear. Restaurants already loaded still work.`);
      err.code = 429; err.local = true; throw err;
    }
    this.callTimes = this.callTimes.filter((t) => t > Date.now() - 3600e3);
    if (!essential && this.callTimes.length >= HOURLY_BUDGET) {
      const err = new Error(`This app has made ${this.callTimes.length} Swiggy calls in the last hour, its own safety limit, so it is using saved restaurants only for now.`);
      err.code = 429; err.local = true; throw err;
    }
  }

  _coolDown() {
    this.cache['meta:cooldown'] = { at: Date.now(), v: Date.now() + COOLDOWN_MS };
    this._save();
  }

  async _cached(key, ttlMs, fn) {
    const hit = this.cache[key];
    if (hit && Date.now() - hit.at < ttlMs) { this.stats.saved += 1; return hit.v; }
    const v = await fn();
    this.cache[key] = { at: Date.now(), v };
    this._save();
    return v;
  }

  _save() {
    this.cache['meta:calls'] = { at: Date.now(), v: this.callTimes };
    clearTimeout(this._saveT);
    this._saveT = setTimeout(() => {
      try {
        const cut = Date.now() - 2 * 864e5; // drop anything older than two days
        for (const [k, x] of Object.entries(this.cache)) if (x.at < cut) delete this.cache[k];
        fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
        fs.writeFileSync(this.cacheFile, JSON.stringify(this.cache));
      } catch { /* cache is best-effort */ }
    }, 500);
  }

  /** Run fn after the previous call to this server finished and minGap() has passed. */
  _paced(server, fn) {
    const prev = this.queues.get(server) || Promise.resolve();
    const run = prev.catch(() => {}).then(async () => {
      const wait = (this.lastCall.get(server) || 0) + minGap() - Date.now();
      if (wait > 0) await sleep(wait);
      try { return await fn(); } finally { this.lastCall.set(server, Date.now()); }
    });
    this.queues.set(server, run);
    return run;
  }

  status() {
    return { loggedIn: this.provider.loggedIn(), connected: [...this.clients.keys()], bookingEnabled: process.env.ALLOW_LIVE_BOOKING === '1' };
  }

  async _open(server) {
    // The handshake itself can be rate-limited (429) right after earlier runs, so it waits and retries too.
    if (this.provider.loggedIn()) this._check({ essential: true }); // signing in (maybe as someone else) is always allowed
    const delays = [5000]; // one retry only: the cap is per account, and hammering it only extends it
    for (let attempt = 0; ; attempt++) {
      const transport = new StreamableHTTPClientTransport(new URL(BASE + SERVERS[server]), { authProvider: this.provider });
      const client = new Client({ name: 'swiggy-group-dine', version: '0.2.0' }, { capabilities: {} });
      try {
        await client.connect(transport);
        this.clients.set(server, client);
        return { connected: true };
      } catch (e) {
        if (e instanceof UnauthorizedError || /unauthori[sz]ed|401/i.test(e.message)) {
          this.pendingTransport = transport; // finishAuth must be called on this transport
          return { needsAuth: true, authUrl: this.provider.pendingAuthUrl };
        }
        if (!isTransient(e) || attempt >= delays.length) {
          if (isRateLimit(e)) {
            this._coolDown();
            const err = new Error(`Swiggy is rate-limiting this account (HTTP 429). The app will not call Swiggy for ${COOLDOWN_MS / 60e3} minutes so the limit can clear. Restaurants already loaded still work, or sign in with a different Swiggy account.`);
            err.code = 429;
            throw err;
          }
          throw e;
        }
        const wait = delays[attempt] + Math.random() * 500;
        if (this.onWait) this.onWait(`Swiggy asked us to slow down. Retrying in ${Math.round(wait / 1000)} s...`);
        await sleep(wait);
      }
    }
  }

  connect(server = 'dineout') {
    if (this.clients.has(server)) return Promise.resolve({ connected: true });
    const run = this.chain.then(() => (this.clients.has(server) ? { connected: true } : this._open(server)));
    this.chain = run.catch(() => {});
    return run;
  }

  async finishAuth(code) {
    if (!this.pendingTransport) throw new Error('No sign-in in progress. Start from "Connect Swiggy".');
    await this.pendingTransport.finishAuth(code);
    this.pendingTransport = null;
    this.clients.clear();
    delete this.cache['meta:cooldown']; // a fresh sign-in may be a different account with its own limit
    this.callTimes = []; this._save();
    return this.connect('dineout');
  }

  logout() {
    this.provider.logout();
    this.clients.clear();
    this.pendingTransport = null;
  }

  /** Call a tool on one server. Reads retry on transient errors (500ms..4s + jitter); mutating calls never retry. */
  async callOn(server, name, toolArgs, { mutating = false, essential = mutating } = {}) {
    this._check({ essential });
    const r = await this.connect(server);
    if (!r.connected) {
      const e = new Error('Not signed in to Swiggy. Click "Connect Swiggy" first.');
      e.code = 'NEEDS_AUTH';
      e.authUrl = r.authUrl;
      throw e;
    }
    const client = this.clients.get(server);
    const delays = mutating ? [] : [500, 1000, 2000, 4000]; // per the docs, for 5xx and timeouts
    for (let attempt = 0; ; attempt++) {
      try {
        this.callTimes.push(Date.now()); this.stats.calls += 1;
        const res = await this._paced(server, () => client.callTool({ name, arguments: toolArgs }));
        const payload = res.structuredContent ?? tryJson(res.content?.[0]?.text);
        if (res.isError || payload?.success === false) {
          const err = new Error(payload?.error?.message || payload?.message || res.content?.[0]?.text || `${name} failed`);
          err.tool = name;
          err.detail = payload?.error;
          throw err;
        }
        return payload?.data ?? payload;
      } catch (e) {
        if (e?.code === 401 || /\b401\b|unauthori[sz]ed/i.test(e.message)) this.clients.delete(server);
        // A rate limit gets at most one retry (after Retry-After or 5 s), then a cool-down.
        const limited = isRateLimit(e);
        if (mutating || !isTransient(e) || attempt >= (limited ? 1 : delays.length)) {
          if (limited) {
            this._coolDown();
            const err = new Error(`Swiggy is rate-limiting this account. The app will not call Swiggy for ${COOLDOWN_MS / 60e3} minutes so the limit can clear. Restaurants already loaded still work.`);
            err.code = 429; throw err;
          }
          throw e;
        }
        const retryAfter = Number(e?.headers?.get?.('retry-after')) * 1000 || 0;
        await sleep(Math.max(retryAfter, (limited ? RATE_RETRY_MS() : delays[attempt]) + Math.random() * 300));
      }
    }
  }

  call(name, toolArgs, opts) {
    return this.callOn('dineout', name, toolArgs, opts);
  }

  async listTools(server = 'dineout') {
    const r = await this.connect(server);
    if (!r.connected) return null;
    return (await this.clients.get(server).listTools()).tools;
  }

  /** Raw Dineout search, cached 6 h. */
  searchRaw(query, limit = 12, where = LOCATION) {
    const key = `search:${String(query).toLowerCase()}:${where.latitude.toFixed(3)},${where.longitude.toFixed(3)}:${limit}`;
    return this._cached(key, 6 * 3600e3, () => this.call('search_restaurants_dineout', args.searchDineout({ query, latitude: where.latitude, longitude: where.longitude, limit })));
  }

  async searchRestaurants(query, limit = 12, where = LOCATION) {
    return normaliseSearch(await this.searchRaw(query, limit, where));
  }

  /**
   * Find real restaurants, widening the search if needed: the query near campus, then a few
   * general queries, then the same in the city centre. Returns { venues, query, where }.
   */
  async findRestaurants(query, limit = 12, loc = locationFor()) {
    const queries = [...new Set([query, 'restaurants', loc.city.name, 'cafe', 'family restaurant'].filter(Boolean))];
    for (const where of [{ ...loc.near, label: loc.short }, { ...loc.city, label: `in ${loc.city.name}` }]) {
      for (const q of queries) {
        const venues = await this.searchRestaurants(q, limit, where);
        if (venues.length) return { venues, query: q, where: where.label, location: { latitude: where.latitude, longitude: where.longitude } };
      }
    }
    return { venues: [], query, where: 'nowhere' };
  }

  /** Venue details (docs: structuredContent.data.data.restaurant). Used to fill a missing cost for two. */
  async details(restaurantId, where = LOCATION) {
    const d = await this._cached(`details:${restaurantId}`, 24 * 3600e3, () => this.call('get_restaurant_details', args.restaurantDetails({ restaurantId, latitude: where.latitude, longitude: where.longitude })));
    const r = d?.data?.restaurant || d?.restaurant || null;
    if (!r) return null;
    const cft = num(r.costForTwo);
    const inner = d?.data || d || {};
    const imgs = [...(inner.menuImages || []), ...(inner.menuImageGroups || []).flatMap((g) => (g.images || []).map((i) => ({ ...i, label: i.label || g.title })))];
    const seen = new Set();
    const menuImages = imgs.filter((i) => i?.imageUrl && /^https:\/\//.test(i.imageUrl) && !seen.has(i.imageUrl) && seen.add(i.imageUrl)).slice(0, 12).map((i) => ({ url: i.imageUrl, label: i.label || '' }));
    return { costForTwo: cft, estimatedPerHead: cft ? Math.round(cft / 2) : undefined, cuisines: Array.isArray(r.cuisines) ? r.cuisines : [], rating: num(r.avgRating), amenities: Array.isArray(inner.amenities) ? inner.amenities : [], menuImages, timings: r.timings || null, address: r.locality || null };
  }

  /** The signed-in user's saved address nearest to campus (Food menus need an address). Cached. */
  async addressId(loc) {
    return (await this.addressInfo(loc))?.id || null;
  }

  /** { id, label, by } for the saved address used for menus. label is the user's own tag (e.g. "Hostel"), never the address. */
  async addressInfo(loc = locationFor()) {
    this._addresses ||= {};
    if (this._addresses[loc.id] !== undefined) return this._addresses[loc.id];
    const { nearestAddress } = await import('./menus.js');
    this._addrData ||= await this.callOn('food', 'get_addresses', {});
    const a = this._addrData;
    const pick = nearestAddress(a, loc.near, loc.keywords);
    const item = (a?.addresses || []).find((x) => x.id === pick?.id);
    // Only use an address that is actually in this place; the default address elsewhere gives wrong menus.
    this._addresses[loc.id] = pick && pick.by !== 'default' ? { id: pick.id, by: pick.by, matched: pick.matched || null, label: item?.addressTag || item?.addressCategory || 'saved address' } : null;
    return this._addresses[loc.id];
  }

  /** Full tool result, for the probe: structuredContent plus the text content. */
  async callRaw(server, name, toolArgs, { essential = true } = {}) {
    this._check({ essential }); // booking times are essential: they skip the hourly ceiling, not the cool-down
    const r = await this.connect(server);
    if (!r.connected) { const e = new Error('Not signed in to Swiggy. Click "Connect Swiggy" first.'); e.code = 'NEEDS_AUTH'; throw e; }
    const delays = [1000, 2000, 4000];
    for (let attempt = 0; ; attempt++) {
      try {
        this.callTimes.push(Date.now()); this.stats.calls += 1;
        return await this._paced(server, () => this.clients.get(server).callTool({ name, arguments: toolArgs }));
      } catch (e) {
        const limited = isRateLimit(e);
        if (limited && attempt >= 1) {
          this._coolDown();
          const err = new Error(`Swiggy is rate-limiting this account. The app will not call Swiggy for ${COOLDOWN_MS / 60e3} minutes so the limit can clear.`);
          err.code = 429; throw err;
        }
        if (!isTransient(e) || attempt >= delays.length) throw e;
        await sleep((limited ? RATE_RETRY_MS() : delays[attempt]) + Math.random() * 300);
      }
    }
  }

  /** Bookable times for one date, parsed from the tool's text content (see server/slots.js). */
  // One call returns 7 days, so results are cached for 10 minutes per restaurant (the docs also say
  // not to call it again just because the user picks another date).
  async slots(restaurantId, date, where = LOCATION, { fresh = false } = {}) {
    const { parseSlotsText } = await import('./slots.js');
    const hit = this.slotCache.get(restaurantId);
    let list = !fresh && hit && Date.now() - hit.at < 10 * 60e3 && hit.dates.includes(date) ? hit.list : null;
    if (!list) {
      const res = await this.callRaw('dineout', 'get_available_slots', args.availableSlots({ restaurantId, date, latitude: where.latitude, longitude: where.longitude }));
      if (res.isError) throw new Error(res.content?.find((c) => c.type === 'text')?.text?.slice(0, 200) || 'Could not load times');
      const text = (res.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      list = parseSlotsText(text);
      const dates = [...new Set([date, ...list.map((x) => x.dateStr)])];
      this.slotCache.set(restaurantId, { at: Date.now(), list, dates });
    }
    return list.filter((s) => s.dateStr === date);
  }

  /** Gated: requires ALLOW_LIVE_BOOKING=1 AND an explicit confirm from the caller. Free deals only. */
  async book({ restaurantId, slot, deal, guestCount, confirm, where = LOCATION }) {
    if (process.env.ALLOW_LIVE_BOOKING !== '1') throw new Error('Live booking is disabled. Set ALLOW_LIVE_BOOKING=1 to enable it.');
    if (confirm !== true) throw new Error('Booking needs explicit confirmation.');
    if (!deal?.isFree) throw new Error('Only free reservations are booked by this prototype.');
    return this.call('book_table', args.bookTable({ restaurantId, slot, deal, guestCount, latitude: where.latitude, longitude: where.longitude }), { mutating: true });
  }
}

function tryJson(t) {
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
}

const pick = (o, keys) => keys.map((k) => o?.[k]).find((v) => v !== undefined && v !== null && v !== '');
const num = (v) => {
  const m = String(v ?? '').replace(/,/g, '').match(/\d+(\.\d+)?/);
  return m ? Number(m[0]) : undefined;
};

/**
 * Dineout search response, per docs/reference/dineout/search_restaurants_dineout:
 * data.restaurants[] = { id, name, cuisine: string[], locality, area, rating: { value, count },
 * costForTwo: string, distance?, offers?: [{ offerTitle }], availableDeals?: [{ dealTitle }] }.
 * Kept tolerant of small shape differences; `npm run probe` saves a real response to compare.
 */
export function normaliseSearch(data) {
  const list = Array.isArray(data) ? data : data?.restaurants || Object.values(data || {}).find(Array.isArray) || [];
  return list.map((r) => {
    const cft = num(pick(r, ['costForTwo', 'cost_for_two']));
    const cuisines = pick(r, ['cuisine', 'cuisines']);
    const rating = typeof r.rating === 'object' && r.rating ? r.rating.value : r.rating;
    return {
      id: String(pick(r, ['id', 'restaurantId'])),
      name: pick(r, ['name', 'restaurantName']) || 'Unnamed restaurant',
      cuisines: Array.isArray(cuisines) ? cuisines.map(String) : String(cuisines || '').split(/[,|]/).map((x) => x.trim()).filter(Boolean),
      area: pick(r, ['locality', 'area']),
      rating: num(rating),
      ratingCount: r.rating?.count,
      costForTwo: cft,
      estimatedPerHead: cft ? Math.round(cft / 2) : undefined,
      distance: pick(r, ['distance']),
      offers: [...(r.offers || []).map((o) => o.offerTitle), ...(r.availableDeals || []).map((d) => d.dealTitle)].filter(Boolean).slice(0, 3),
      groupOffer: null, // group-size offers are a proposal; no MCP tool returns them
      menu: [],
      menuStatus: 'pending',
      source: 'live',
    };
  }).filter((v) => v.id !== 'undefined');
}
