// TEST ONLY: a stand-in for server/live.js that replays responses recorded from the real Swiggy MCP
// servers (test/fixtures/live, captured by `npm run probe` on 9 Dec 2026). Lets the full live flow
// be exercised in a browser without signing in or touching the API.
//   SWIGGY_MODE=live SWIGGY_FAKE_SAMPLES=test/fixtures/live npm start
import fs from 'node:fs';
import path from 'node:path';
import { normaliseSearch, locationFor } from './live.js';

export class FakeLive {
  constructor(dir) {
    const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    this.search = read('search_restaurants_dineout.json');
    this.bridge = read('menu-bridge.json');
    try { this.details_ = read('details.json'); } catch { this.details_ = {}; }
    this.slotText = Object.fromEntries(['565298', '1493093', '549081'].map((id) => [id, read(`slots-${id}.json`).textStart]));
    // Cafés whose real menus were recorded, as Dineout would list them.
    this.cafes = this.bridge.map((b, k) => ({ id: `c${k}`, name: b.dineout, cuisine: ['Cafe'], locality: 'Kozhikode', rating: { value: '4.3', count: 0 }, costForTwo: k % 2 ? '₹700 for two' : '', offers: [{ offerTitle: '20% cashback' }] }));
  }
  status() { return { loggedIn: true, connected: ['dineout', 'food'], bookingEnabled: false, fake: true, recordedOn: '9 Dec 2026' }; }
  connect() { return Promise.resolve({ connected: true }); }
  async findRestaurants(query, limit, loc = locationFor()) {
    const list = /cafe/i.test(query) ? this.cafes : this.search.restaurants;
    return { venues: normaliseSearch({ restaurants: list }), query, where: loc.short, location: { ...loc.near } };
  }
  async details(id) {
    const costs = { 565298: 900, 1493093: 800, 1468526: 1600, 1455268: 600 }; // what get_restaurant_details would fill in
    // Real get_restaurant_details responses recorded on 9 Dec 2026 (details.json), matched by name.
    // Menu photos come only from those real menu pages; restaurants without a recording get none.
    const name = this.search.restaurants.find((r) => r.id === String(id))?.name || this.cafes.find((c) => c.id === String(id))?.name;
    const rec = name && this.details_[name];
    const menuImages = (rec?.menuImages || []).filter((i) => /^https:\/\//.test(i.imageUrl)).slice(0, 12).map((i) => ({ url: i.imageUrl, label: i.label || '' }));
    if (rec) { const cft = Number(String(rec.costForTwo ?? '').replace(/[^\d.]/g, '')) || costs[id]; return { costForTwo: cft, estimatedPerHead: cft ? cft / 2 : undefined, cuisines: rec.cuisines || [], rating: Number(rec.avgRating) || undefined, amenities: rec.amenities || [], menuImages, timings: rec.timings }; }
    return costs[id] ? { costForTwo: costs[id], estimatedPerHead: costs[id] / 2, cuisines: ['Kerala', 'Arabian'], rating: undefined, amenities: ['Parking Available', 'Family Friendly'], menuImages: [] } : { amenities: ['Wifi'], menuImages: [] };
  }
  async addressInfo(loc = locationFor()) { return { id: 'addr-test', label: 'Hostel', by: 'city' }; }
  async addressId() { return 'addr-test'; }
  async callOn(server, name, args) {
    if (name === 'search_restaurants') {
      const b = this.bridge.find((x) => x.status === 'real' && x.dineout.toLowerCase().includes(String(args.query).toLowerCase()));
      return { restaurants: b ? [{ id: `f-${b.dineout}`, name: b.dineout, areaName: 'Kozhikode' }] : [] };
    }
    if (name === 'get_restaurant_menu') {
      const b = this.bridge.find((x) => `f-${x.dineout}` === args.restaurantId);
      const bySection = {};
      for (const [k, i] of (b?.sample || []).entries()) (bySection[i.section || i.category] ||= []).push({ id: k, name: i.name, price: i.price, isVeg: i.diet === 'veg', inStock: 1 });
      return { categories: Object.entries(bySection).map(([title, items]) => ({ title, items })), hasMore: false };
    }
    throw new Error(`fake: ${name} not recorded`);
  }
  async slots(id, date) {
    const { parseSlotsText } = await import('./slots.js');
    const text = this.slotText[id] ?? this.slotText['565298'];
    const first = (text.match(/Slots for (\d{4}-\d{2}-\d{2})/) || [])[1];
    if (!first) return parseSlotsText(text).filter((s) => s.dateStr === date);
    // Take the recorded first day only, and move it (and its timestamps) to the date asked for,
    // so past-slot filtering is realistic. (The recording holds more than one day.)
    const shift = Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(first + 'T00:00:00Z')) / 1000);
    return parseSlotsText(text).filter((s) => s.dateStr === first).map((s) => {
      const t = s.reservationTime ? Number(s.reservationTime) + shift : s.reservationTime;
      return { ...s, dateStr: date, reservationTime: t, key: `${date}-${t}` };
    });
  }
}
