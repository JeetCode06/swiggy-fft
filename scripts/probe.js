// Live check against the real Swiggy MCP servers. Read-only: never books or orders anything.
//   npm run probe
// Saves samples to docs/live-samples/ so the code can be checked against real responses.
// Never saves or prints your address text.
import http from 'node:http';
import fs from 'node:fs';
import { Live, LOCATION, CITY } from '../server/live.js';
import { CONTRACT, checkTool } from '../src/mcp/contract.js';
import { realMenuFor, nearestAddress } from '../server/menus.js';

const PORT = Number(process.env.PORT || 3000);
const live = new Live(PORT);
const save = (name, data) => fs.writeFileSync(`docs/live-samples/${name}.json`, JSON.stringify(data, null, 2));
fs.mkdirSync('docs/live-samples', { recursive: true });

let r = await live.connect();
if (r.needsAuth) {
  console.log('\nOpen this URL, sign in with your Swiggy phone number and OTP:\n\n' + r.authUrl + '\n');
  const code = await new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, `http://localhost:${PORT}`);
      if (u.pathname === '/oauth/callback') { res.end('Signed in. You can close this tab and return to the terminal.'); srv.close(); resolve(u.searchParams.get('code')); }
      else res.end('waiting');
    }).listen(PORT);
  });
  r = await live.finishAuth(code);
}
console.log('Connected:', r.connected === true);

const problems = [];
for (const server of ['dineout', 'food']) {
  const tools = await live.listTools(server);
  fs.writeFileSync(`docs/tools-live-${server}.json`, JSON.stringify(tools, null, 2));
  for (const name of Object.keys(CONTRACT[server])) problems.push(...checkTool(server, name, tools.find((t) => t.name === name)));
}
console.log(problems.length ? '\nCONTRACT MISMATCHES:\n- ' + problems.join('\n- ') : '\nContract OK for Dineout and Food.');

console.log('\nDineout searches:');
const places = [{ ...LOCATION, label: 'campus' }, { ...CITY, label: CITY.name }];
const queries = ['restaurants', 'cafe', 'Calicut', 'family restaurant', 'Kerala', 'fine dining', 'buffet'];
const found = new Map(); // id -> { r, where }
for (const where of places) {
  for (const q of queries) {
    try {
      const raw = await live.call('search_restaurants_dineout', { query: q, latitude: where.latitude, longitude: where.longitude, limit: 10 });
      const list = raw?.restaurants || [];
      console.log(`  ${where.label.padEnd(10)} "${q}": ${list.length}`);
      for (const x of list) if (!found.has(x.id)) found.set(x.id, { r: x, where });
      if (q === 'restaurants' && where.label === 'campus') save('search_restaurants_dineout', raw);
    } catch (e) { console.log(`  ${where.label} "${q}": error ${e.message}`); }
  }
}
const all = [...found.values()];
const withDeals = all.filter((x) => (x.r.availableDeals || []).length);
const withCost = all.filter((x) => x.r.costForTwo);
console.log(`\n${all.length} different restaurants. ${withCost.length} list a cost for two; ${withDeals.length} list reservation deals.`);

let addressId = null;
try {
  const a = await live.callOn('food', 'get_addresses', {});
  const first = (a?.addresses || [])[0] || {};
  // Field names only, never the address text.
  save('get_addresses-shape', { count: (a?.addresses || []).length, addressKeys: Object.keys(first), topKeys: Object.keys(a || {}), resolutionKeys: Object.keys(a?.resolution || {}) });
  const pick = nearestAddress(a, LOCATION);
  addressId = pick?.id || null;
  console.log(`Saved delivery addresses: ${(a?.addresses || []).length}. Using ${pick?.by === 'city' ? 'the one that mentions Kozhikode/Calicut/NIT' : pick?.km != null ? `the one about ${pick.km} km from campus` : 'the default one (none mentions Kozhikode/Calicut/NIT)'}.`);
} catch (e) { console.log('get_addresses failed:', e.message); }

console.log('\nReal-menu bridge (Dineout restaurant -> same restaurant on Swiggy delivery):');
const uniq = (arr) => arr.filter((x, k) => arr.indexOf(x) === k);
const bridge = [];
for (const { r } of uniq([...withDeals, ...withCost, ...all]).slice(0, 8)) {
  try {
    const m = await realMenuFor(live, { id: r.id, name: r.name, area: r.locality, cuisines: r.cuisine || [] }, addressId, 1);
    bridge.push({ dineout: r.name, status: m.status, food: m.foodName, foodArea: m.foodArea, dishes: m.menu.length, priceUnit: m.priceUnit, sample: m.menu.slice(0, 12).map((i) => ({ name: i.name, price: i.price, diet: i.diet, category: i.category, section: i.section })), candidates: m.candidates });
    console.log(`  ${r.name}: ${m.status}${m.foodName ? ` -> "${m.foodName}"` : ''}${m.menu.length ? `, ${m.menu.length} dishes, e.g. ${m.menu.slice(0, 3).map((i) => `${i.name} ₹${i.price}`).join(', ')}` : ''}${m.candidates ? ` (Food search showed: ${m.candidates.join(', ') || 'nothing'})` : ''}`);
  } catch (e) { console.log(`  ${r.name}: error ${e.message}`); }
}
save('menu-bridge', bridge);

console.log('\nTable slots:');
const tomorrow = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
for (const { r, where } of uniq([...withDeals, ...all]).slice(0, 3)) {
  try {
    const res = await live.callRaw('dineout', 'get_available_slots', { restaurantId: r.id, date: tomorrow, latitude: where.latitude, longitude: where.longitude });
    const text = res.content?.find((c) => c.type === 'text')?.text || '';
    save(`slots-${r.id}`, { structuredContent: res.structuredContent ?? null, isError: res.isError || false, textStart: text.slice(0, 4000), contentTypes: (res.content || []).map((c) => c.type) });
    const parsed = await live.slots(r.id, tomorrow, where);
    console.log(`  ${r.name}: ${parsed.length} bookable times tomorrow${parsed.length ? ` (${parsed[0].displayTime} to ${parsed[parsed.length - 1].displayTime}, ${parsed[0].deals[0]?.isFree ? 'free' : 'paid'} reservation)` : ''}`);
  } catch (e) { console.log(`  ${r.name}: error ${e.message}`); }
}
console.log('\nDone. Samples are in docs/live-samples/.');
process.exit(0);
