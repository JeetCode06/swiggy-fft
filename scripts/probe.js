// Live check against the real Swiggy MCP servers. Read-only: never books or orders anything.
//   npm run probe
// Saves samples to docs/live-samples/<place>/ so the code can be checked against real responses.
// Shares the app's saved data (data/live-cache.json, data/menus.json): a probe run warms the app,
// and running it twice in a day costs almost no Swiggy calls.
// Never saves or prints your address text.
import http from 'node:http';
import fs from 'node:fs';
import { Live, LOCATIONS, locationFor } from '../server/live.js';
import { CONTRACT, checkTool } from '../src/mcp/contract.js';
import { cachedMenuFor } from '../server/menus.js';
import { parseSlotsText } from '../server/slots.js';

const PORT = Number(process.env.PORT || 3000);
process.env.SWIGGY_MIN_GAP_MS ||= '900'; // the probe makes many calls in a row; go slower than the app
const live = new Live(PORT);
live.onWait = (msg) => console.log('  ' + msg);
// One plain message instead of a stack trace, e.g. when Swiggy rate-limits us.
process.on('unhandledRejection', (e) => { console.log(`\nStopped: ${e?.message || e}`); process.exit(1); });
const LOC = locationFor(process.argv[2] || process.env.LIVE_LOCATION);
if (process.argv[2] && !LOCATIONS[process.argv[2]]) { console.log(`Unknown place "${process.argv[2]}". Use one of: ${Object.keys(LOCATIONS).join(', ')}`); process.exit(1); }
const OUT = `docs/live-samples/${LOC.id}`;
const save = (name, data) => fs.writeFileSync(`${OUT}/${name}.json`, JSON.stringify(data, null, 2));
fs.mkdirSync(OUT, { recursive: true });
console.log(`Checking real Swiggy data for: ${LOC.label}`);

const stop = (e) => { console.log(`\nStopped: ${e?.message || e}`); process.exit(1); };
let r = await live.connect().catch(stop);
if (r.needsAuth) {
  console.log('\nOpen this URL, sign in with your Swiggy phone number and OTP:\n\n' + r.authUrl + '\n');
  const code = await new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, `http://localhost:${PORT}`);
      if (u.pathname === '/oauth/callback') { res.end('Signed in. You can close this tab and return to the terminal.'); srv.close(); resolve(u.searchParams.get('code')); }
      else res.end('waiting');
    }).listen(PORT);
  });
  r = await live.finishAuth(code).catch(stop);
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
const places = [{ ...LOC.near, label: 'nearby' }, { ...LOC.city, label: LOC.city.name }];
const queries = ['restaurants', 'cafe', 'family restaurant', 'fine dining'];
const found = new Map(); // id -> { r, where }
for (const where of places) {
  for (const q of queries) {
    try {
      const raw = await live.searchRaw(q, 20, where); // same cache as the app, so the probe warms it
      const list = raw?.restaurants || [];
      console.log(`  ${where.label.padEnd(10)} "${q}": ${list.length}`);
      for (const x of list) if (!found.has(x.id)) found.set(x.id, { r: x, where });
      if (q === 'restaurants' && where.label === 'nearby') save('search_restaurants_dineout', raw);
    } catch (e) { if (e.code === 429) stop(e); console.log(`  ${where.label} "${q}": error ${e.message}`); }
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
  save('get_addresses-shape', { count: (a?.addresses || []).length, addressKeys: Object.keys(first), topKeys: Object.keys(a || {}) });
  const info = await live.addressInfo(LOC);
  addressId = info?.id || null;
  console.log(`Saved delivery addresses: ${(a?.addresses || []).length}. ${info ? `Using your "${info.label}" address for menus (it mentions ${info.matched || LOC.city.name}).` : `None of them is in ${LOC.city.name}, so no real menus (add one in the Swiggy app). Menu photos still work.`}`);
} catch (e) { console.log('get_addresses failed:', e.message); }

console.log('\nReal-menu bridge (Dineout restaurant -> same restaurant on Swiggy delivery):');
const uniq = (arr) => arr.filter((x, k) => arr.indexOf(x) === k);
const bridge = [];
let photos = 0, menus = 0, priced = 0;
for (const { r, where } of uniq([...withDeals, ...withCost, ...all]).slice(0, 10)) {
  try {
    const d = await live.details(r.id, where).catch(() => null);
    if (d?.menuImages?.length) photos += 1;
    if (d?.costForTwo) priced += 1;
    const m = addressId ? await cachedMenuFor(live, { id: r.id, name: r.name, area: r.locality, cuisines: r.cuisine || [] }, addressId, 2) : { status: 'no-address', menu: [] };
    if (m.menu.length) menus += 1;
    bridge.push({ dineout: r.name, area: r.locality, costForTwo: d?.costForTwo || null, menuPhotos: d?.menuImages?.length || 0, status: m.status, food: m.foodName, dishes: m.menu.length, priceUnit: m.priceUnit, sample: m.menu.slice(0, 12).map((i) => ({ name: i.name, price: i.price, diet: i.diet, category: i.category, section: i.section })), candidates: m.candidates });
    console.log(`  ${r.name} (${r.locality || '?'}): ${d?.costForTwo ? `₹${d.costForTwo} for two, ` : ''}${d?.menuImages?.length || 0} menu photos; dish list ${m.status}${m.foodName ? ` -> "${m.foodName}"` : ''}${m.menu.length ? `, ${m.menu.length} dishes, e.g. ${m.menu.slice(0, 3).map((i) => `${i.name} ₹${i.price}`).join(', ')}` : ''}`);
  } catch (e) { if (e.code === 429) { console.log(`  Stopping the menu check early: ${e.message}`); break; } console.log(`  ${r.name}: error ${e.message}`); }
}
console.log(`\nOf ${bridge.length} checked: ${priced} have a cost for two, ${photos} have menu photos, ${menus} have a real dish list.`);
save('menu-bridge', bridge);

console.log('\nTable slots:');
const tomorrow = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
for (const { r, where } of uniq([...withDeals, ...all]).slice(0, 3)) {
  try {
    const res = await live.callRaw('dineout', 'get_available_slots', { restaurantId: r.id, date: tomorrow, latitude: where.latitude, longitude: where.longitude });
    const text = res.content?.find((c) => c.type === 'text')?.text || '';
    save(`slots-${r.id}`, { structuredContent: res.structuredContent ?? null, isError: res.isError || false, textStart: text.slice(0, 4000), contentTypes: (res.content || []).map((c) => c.type) });
    const parsed = parseSlotsText(text).filter((x) => x.dateStr === tomorrow); // parse what we already have: no second call
    console.log(`  ${r.name}: ${parsed.length} bookable times tomorrow${parsed.length ? ` (${parsed[0].displayTime} to ${parsed[parsed.length - 1].displayTime}, ${parsed[0].deals[0]?.isFree ? 'free' : 'paid'} reservation)` : ''}`);
  } catch (e) { console.log(`  ${r.name}: error ${e.message}`); }
}
const u = live.usage();
console.log(`\nSwiggy calls this run: ${u.calls} (${u.saved} answered from saved data). Last hour: ${u.lastHour} of this app's ${u.budget} limit.`);
console.log(`Done. Samples are in ${OUT}/. The app will reuse what this run loaded for the next 6 to 24 hours.`);
process.exit(0);
process.exit(0);
