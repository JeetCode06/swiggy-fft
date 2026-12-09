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
    this.slotText = Object.fromEntries(['565298', '1493093', '549081'].map((id) => [id, read(`slots-${id}.json`).textStart]));
    // Cafés whose real menus were recorded, as Dineout would list them.
    this.cafes = this.bridge.map((b, k) => ({ id: `c${k}`, name: b.dineout, cuisine: ['Cafe'], locality: 'Kozhikode', rating: { value: '4.3', count: 0 }, costForTwo: k % 2 ? '₹700 for two' : '', offers: [{ offerTitle: '20% cashback' }] }));
  }
  status() { return { loggedIn: true, connected: ['dineout', 'food'], bookingEnabled: false, fake: true }; }
  connect() { return Promise.resolve({ connected: true }); }
  async findRestaurants(query, limit, loc = locationFor()) {
    const list = /cafe/i.test(query) ? this.cafes : this.search.restaurants;
    return { venues: normaliseSearch({ restaurants: list }), query, where: loc.short, location: { ...loc.near } };
  }
  async details(id) {
    const costs = { 565298: 900, 1493093: 800, 1468526: 1600, 1455268: 600 }; // what get_restaurant_details would fill in
    // Menu photos: the recorded search has restaurant images; they stand in for menu images here.
    const img = this.search.restaurants.find((r) => r.id === String(id))?.imageUrl;
    const menuImages = img ? [{ url: img, label: 'Menu page 1' }, { url: img, label: 'Menu page 2' }] : [];
    return costs[id] ? { costForTwo: costs[id], estimatedPerHead: costs[id] / 2, cuisines: ['Kerala', 'Arabian'], rating: undefined, amenities: ['Parking Available', 'Family Friendly'], menuImages } : { amenities: ['Wifi'], menuImages };
  }
  async addressInfo(loc = locationFor()) { return { id: 'addr-test', label: loc.id === 'beckbagan' ? 'Home' : 'Hostel', by: 'city' }; }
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
    // Move the recorded day (and its timestamps) to the date asked for, so past-slot filtering is realistic.
    const shift = Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(first + 'T00:00:00Z')) / 1000);
    const moved = text.replaceAll(first, date).replace(/(→|->|=>)\s*(\d{9,})/g, (_, a, n) => `${a}${Number(n) + shift}`);
    return parseSlotsText(moved).filter((s) => s.dateStr === date);
  }
}
