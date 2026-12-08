// Swiggy MCP adapter (Dineout). Everything here follows docs/MCP-FACTS.md.
// Reads are retried with backoff; book_table is NEVER retried and is gated twice.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import path from 'node:path';
import { FileOAuthProvider } from './oauth.js';
import { SERVERS, args } from '../src/mcp/contract.js';

const BASE = process.env.SWIGGY_MCP_BASE || 'https://mcp.swiggy.com';
export const LOCATION = {
  latitude: Number(process.env.LAT || 11.3215), // NIT Calicut area by default
  longitude: Number(process.env.LNG || 75.934),
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Live {
  constructor(port) {
    this.provider = new FileOAuthProvider({
      redirectUrl: `http://localhost:${port}/oauth/callback`,
      file: path.join(process.cwd(), '.swiggy-auth.json'),
    });
    this.client = null;
    this.transport = null;
    this.connecting = null;
  }

  status() {
    return { loggedIn: this.provider.loggedIn(), connected: !!this.client, bookingEnabled: process.env.ALLOW_LIVE_BOOKING === '1' };
  }

  async _open() {
    const transport = new StreamableHTTPClientTransport(new URL(BASE + SERVERS.dineout), { authProvider: this.provider });
    const client = new Client({ name: 'swiggy-group-dine', version: '0.1.0' }, { capabilities: {} });
    try {
      await client.connect(transport);
    } catch (e) {
      if (e instanceof UnauthorizedError || /unauthori[sz]ed|401/i.test(e.message)) {
        this.transport = transport; // keep: finishAuth must be called on this transport
        return { needsAuth: true, authUrl: this.provider.pendingAuthUrl };
      }
      throw e;
    }
    this.client = client;
    this.transport = transport;
    return { connected: true };
  }

  connect() {
    if (this.client) return Promise.resolve({ connected: true });
    this.connecting ??= this._open().finally(() => (this.connecting = null));
    return this.connecting;
  }

  async finishAuth(code) {
    if (!this.transport) throw new Error('No sign-in in progress. Start from "Connect Swiggy".');
    await this.transport.finishAuth(code);
    this.client = null;
    return this.connect();
  }

  logout() {
    this.provider.logout();
    this.client = null;
    this.transport = null;
  }

  /** Call a tool. Reads retry on transient errors (backoff 500ms..4s + jitter); mutating calls never retry. */
  async call(name, toolArgs, { mutating = false } = {}) {
    const r = await this.connect();
    if (!r.connected) {
      const e = new Error('Not signed in to Swiggy. Click "Connect Swiggy" first.');
      e.code = 'NEEDS_AUTH';
      e.authUrl = r.authUrl;
      throw e;
    }
    const delays = mutating ? [] : [500, 1000, 2000, 4000];
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await this.client.callTool({ name, arguments: toolArgs });
        const payload = res.structuredContent ?? tryJson(res.content?.[0]?.text);
        if (res.isError || payload?.success === false) {
          const err = new Error(payload?.error?.message || payload?.message || res.content?.[0]?.text || `${name} failed`);
          err.tool = name;
          err.detail = payload?.error;
          throw err;
        }
        return payload?.data ?? payload;
      } catch (e) {
        const transient = /429|rate|timeout|ECONN|fetch failed|50\d/i.test(e.message);
        if (mutating || !transient || attempt >= delays.length) throw e;
        await sleep(delays[attempt] + Math.random() * 250);
      }
    }
  }

  async listTools() {
    const r = await this.connect();
    if (!r.connected) return null;
    return (await this.client.listTools()).tools;
  }

  async searchRestaurants(query, limit = 10) {
    const data = await this.call('search_restaurants_dineout', args.searchDineout({ query, ...LOCATION, limit }));
    return normaliseSearch(data);
  }

  async slots(restaurantId, date) {
    return this.call('get_available_slots', args.availableSlots({ restaurantId, date, ...LOCATION }));
  }

  /** Gated: requires ALLOW_LIVE_BOOKING=1 AND an explicit confirm from the caller. Free deals only. */
  async book({ restaurantId, slot, deal, guestCount, confirm }) {
    if (process.env.ALLOW_LIVE_BOOKING !== '1') throw new Error('Live booking is disabled. Set ALLOW_LIVE_BOOKING=1 to enable it.');
    if (confirm !== true) throw new Error('Booking needs explicit confirmation.');
    if (!deal?.isFree) throw new Error('Only free reservations are booked by this prototype.');
    return this.call('book_table', args.bookTable({ restaurantId, slot, deal, guestCount, ...LOCATION }), { mutating: true });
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
 * The docs describe the search response only loosely, so this is deliberately defensive: it looks
 * for a list and reads a few likely field names. `npm run probe` saves a raw response to
 * docs/live-samples/ so the mapping can be tightened against the real shape.
 */
export function normaliseSearch(data) {
  const list =
    (Array.isArray(data) && data) ||
    pick(data, ['restaurants', 'results', 'items', 'data']) ||
    Object.values(data || {}).find(Array.isArray) ||
    [];
  return (Array.isArray(list) ? list : []).map((r) => {
    const cft = num(pick(r, ['costForTwo', 'cost_for_two', 'costForTwoString', 'priceForTwo']));
    const cuisines = pick(r, ['cuisines', 'cuisine']);
    return {
      id: String(pick(r, ['restaurantId', 'id', 'restaurant_id'])),
      name: pick(r, ['name', 'restaurantName', 'title']) || 'Unnamed venue',
      cuisines: Array.isArray(cuisines) ? cuisines.map(String) : String(cuisines || '').split(/[,|]/).map((s) => s.trim()).filter(Boolean),
      area: pick(r, ['locality', 'area', 'address', 'location']),
      rating: num(pick(r, ['rating', 'avgRating', 'avg_rating'])),
      costForTwo: cft,
      estimatedPerHead: cft ? Math.round(cft / 2) : undefined,
      distance: pick(r, ['distance', 'distanceString']),
      groupOffer: null, // offers are venue-specific commercial terms, not something MCP returns as group tiers
      menu: [], // Dineout returns menu images, not structured dishes
      source: 'live',
    };
  }).filter((v) => v.id !== 'undefined');
}
