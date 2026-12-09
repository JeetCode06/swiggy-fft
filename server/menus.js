// Real dish data for Dineout venues.
//
// Dineout MCP gives venue details and menu IMAGES only. Swiggy's Food MCP has structured menus
// (get_restaurant_menu: dish name, price, isVeg, inStock). Many dine-in restaurants also deliver, so
// we look the same restaurant up on Food and borrow its menu. Caveats, shown in the UI:
//   - prices are delivery-menu prices; dine-in prices can differ;
//   - isVeg only says veg / not veg, so egg dishes count as non-veg and Jain can't be verified;
//   - the docs don't say whether `price` is rupees or paise, so we infer it from the values.
// Field names follow docs/reference/food/search_restaurants and get_restaurant_menu.
import fs from 'node:fs';
import path from 'node:path';
import { norm } from '../src/shared/model.js';

const GENERIC = new Set(['the', 'restaurant', 'restaurants', 'cafe', 'kitchen', 'hotel', 'and', 'co', 'family', 'veg', 'pure']);
// "Bombay Restaurant - Silk Street" -> "bombay": drop the branch after a dash/pipe/"at", then generic words.
const core = (s) => norm(String(s || '').split(/\s[-–|@]\s|\sat\s/i)[0]).split(' ').filter((w) => w && !GENERIC.has(w)).join(' ');

/** Pick the Food restaurant that is the same place as the Dineout venue, or null. */
export function matchRestaurant(venue, foodRestaurants) {
  const want = core(venue.name);
  if (!want) return null;
  const area = norm(venue.area || '');
  let best = null, bestScore = 0;
  for (const r of foodRestaurants || []) {
    if (!r?.id || !r.name) continue;
    if (r.availabilityStatus && r.availabilityStatus === 'UNAVAILABLE') continue;
    const got = core(r.name);
    if (got.replace(/ /g, '').length < 3 || want.replace(/ /g, '').length < 3) continue; // "Family Restaurant" has no real name left
    const [short, long] = got.length <= want.length ? [got, want] : [want, got];
    const contained = short.split(' ').every((w) => long.split(' ').includes(w));
    let score = got === want ? 3 : contained ? 2 : 0;
    if (!score) continue;
    if (area && r.areaName && (norm(r.areaName).includes(area) || area.includes(norm(r.areaName)))) score += 1;
    if (norm(r.name) === norm(String(venue.name).split(/\s[-–|@]\s|\sat\s/i)[0])) score += 0.5; // exact name beats a near miss
    if (score > bestScore) { best = r; bestScore = score; }
  }
  return best;
}

// Order matters: drinks and desserts first, so a "Mango Shake" or "Matcha Latte" is never someone's main.
const W = (words) => new RegExp(`\\b(${words})\\b`, 'i');
const CATEGORY_RULES = [
  [W('beverages?|drinks?|juices?|mocktails?|shakes?|milkshakes?|smoothies?|coffees?|teas?|chai|lattes?|matcha|frappes?|cappuccinos?|americanos?|espressos?|mochas?|lassi|soda|coolers?|mojitos?|lemonade|lime|brews?|iced|hot chocolate|water'), 'drink'],
  [W('desserts?|sweets?|ice ?creams?|gelatos?|sorbets?|kulfi|cakes?|pastry|pastries|brownies?|kunafa|sundaes?|scoops?|puddings?|cheesecakes?|waffles?|halwa|payasam|kheer|jamun|falooda|tiramisu|donuts?|cookies?'), 'dessert'],
  [W('breads?|roti|naan|kulcha|paratha|parotta|porotta|chapati|appam'), 'bread'],
  [W('starters?|appetizers?|snacks?|soups?|salads?|fries|sides?|momos?|nachos|wings|kebabs?|tikka|pakoras?|rolls?'), 'starter'],
  [W('biryani|biriyani|rice|pulao|mandi|kuzhimandhi|fried rice'), 'rice'],
];
const categoryFor = (name, cat) => (CATEGORY_RULES.find(([re]) => re.test(cat)) || CATEGORY_RULES.find(([re]) => re.test(name)) || [null, 'main'])[1];

const TAG_RULES = {
  spicy: /chilli|chili|schezwan|szechuan|pepper|65|kolhapuri|chettinad|peri|spicy|hot/i,
  cheesy: /cheese|cheesy|pizza|alfredo/i,
  creamy: /butter|cream|malai|korma|alfredo|makhani|stew/i,
  crispy: /fry|fried|crispy|pakora|65|roll|fritter/i,
  sweet: /sweet|halwa|jamun|payasam|kheer|brownie|cake|shake|kunafa/i,
  filling: /biryani|thali|meals|combo|mandi|platter/i,
  light: /soup|salad|idli|steamed|stew|appam/i,
};

/** Flatten get_restaurant_menu pages into the item shape the solver uses. */
export function normaliseMenu(pages, venueCuisines = []) {
  const raw = [];
  for (const data of pages) {
    for (const cat of data?.categories || []) {
      const groups = cat.items ? [cat] : (cat.subcategories || []);
      for (const g of groups) for (const it of g.items || []) raw.push({ ...it, _cat: `${cat.title || ''} ${g.title || ''}` });
    }
  }
  const prices = raw.map((i) => Number(i.price)).filter((p) => p > 0).sort((a, b) => a - b);
  const median = prices.length ? prices[Math.floor(prices.length / 2)] : 0;
  const inPaise = median > 2000; // a typical dish is ₹100-500, so a median above 2000 must be paise
  const seen = new Set();
  const items = [];
  for (const it of raw) {
    const price = Number(it.price);
    if (!it.name || !(price > 0) || it.inStock === 0) continue;
    const key = norm(it.name);
    if (seen.has(key)) continue;
    seen.add(key);
    // The menu's own section title is the best signal; the dish name is the fallback.
    const name = String(it.name);
    const byName = CATEGORY_RULES.find(([re]) => re.test(name))?.[1];
    let category = categoryFor(name, it._cat);
    if (category === 'main' && byName) category = byName;
    // A bare fruit name ("Mango", "Fresh Lime") on a café menu is a juice, not a meal.
    if (category === 'main' && /^(fresh\s+)?(mango|watermelon|pineapple|orange|lime|lemon|grape|apple|pomegranate|papaya|musk ?melon|chikoo|strawberry|avocado|banana|guava)s?$/i.test(name.trim())) category = 'drink'; // a "Mango Shake" listed under "Specials"
    if (['starter', 'bread'].includes(category) && byName && ['drink', 'dessert'].includes(byName)) category = byName;
    items.push({
      id: `m_${it.id}`,
      name: String(it.name).trim(),
      price: Math.round(inPaise ? price / 100 : price),
      diet: it.isVeg === true ? 'veg' : it.isVeg === false ? 'nonveg' : 'nonveg', // unknown counts as non-veg: safe for veg diners
      category,
      isMeal: category === 'main' || category === 'rice',
      cuisine: venueCuisines[0] || '',
      tags: Object.entries(TAG_RULES).filter(([, re]) => re.test(it.name)).map(([t]) => t),
      jain: false, // not in the data, so never claimed
      section: String(it._cat || '').trim().slice(0, 60),
      source: 'swiggy-food-menu',
    });
  }
  return { items, priceUnit: inPaise ? 'paise' : 'rupees' };
}

/**
 * Fetch a real menu for a Dineout venue via the Food server. Returns { menu, status, foodId }.
 * Food menus are tied to a delivery address (get_restaurant_menu requires addressId), so only
 * restaurants that deliver to the user's saved address can be matched.
 */
export async function realMenuFor(live, venue, addressId, maxPages = 2) {
  if (!addressId) return { status: 'no-address', menu: [] };
  const query = core(venue.name) || venue.name;
  const found = await live.callOn('food', 'search_restaurants', { query: query.slice(0, 60), addressId });
  const match = matchRestaurant(venue, found?.restaurants);
  if (!match) return { status: 'no-match', menu: [], candidates: (found?.restaurants || []).slice(0, 3).map((r) => r.name) };
  const pages = [];
  for (let page = 1; page <= maxPages; page++) {
    const data = await live.callOn('food', 'get_restaurant_menu', { restaurantId: match.id, addressId, page, pageSize: 8 });
    pages.push(data);
    if (!data?.hasMore) break;
  }
  const { items, priceUnit } = normaliseMenu(pages, venue.cuisines);
  return { status: items.some((i) => i.isMeal) ? 'real' : 'no-mains', menu: items, foodId: match.id, foodName: match.name, foodArea: match.areaName, priceUnit };
}

const km = (a, b) => {
  const R = 6371, d = (x) => (x * Math.PI) / 180;
  const h = Math.sin(d(b.latitude - a.latitude) / 2) ** 2 + Math.cos(d(a.latitude)) * Math.cos(d(b.latitude)) * Math.sin(d(b.longitude - a.longitude) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

/**
 * Pick the saved address closest to where the group is eating (menus depend on the delivery
 * address). Falls back to the default address when addresses carry no coordinates.
 */
export function nearestAddress(data, near, keywords = (process.env.CITY_KEYWORDS || 'kozhikode,calicut,nitc,nit campus,673').split(',')) {
  const list = (data?.addresses || []).map((a) => ({ id: a.id, latitude: Number(a.lat ?? a.latitude), longitude: Number(a.lng ?? a.longitude), line: String(a.addressLine || '').toLowerCase() }));
  const withCoords = list.filter((a) => a.id && Number.isFinite(a.latitude) && Number.isFinite(a.longitude));
  if (near && withCoords.length) {
    const best = withCoords.map((a) => ({ ...a, km: km(a, near) })).sort((x, y) => x.km - y.km)[0];
    return { id: best.id, km: Math.round(best.km) };
  }
  // Live addresses have no coordinates (probe, Dec 2026): look for the city in the address text instead.
  // A bare number like "673" only counts as a whole 6-digit pincode (673xxx), never part of a house number.
  const hit = (line, k) => { k = k.trim().toLowerCase(); return /^\d+$/.test(k) ? new RegExp(`\\b${k}\\d{${Math.max(0, 6 - k.length)}}\\b`).test(line) : line.includes(k); };
  for (const a of list) {
    const k = a.id && keywords.find((x) => x && hit(a.line, x));
    if (k) return { id: a.id, km: null, by: 'city', matched: /^\d+$/.test(k.trim()) ? `a ${k.trim()} pincode` : k.trim() };
  }
  const id = data?.resolution?.defaultAddressId || list[0]?.id || null;
  return id ? { id, km: null, by: 'default' } : null;
}

// ---- Shared menu cache (data/menus.json, git-ignored) -------------------------------------
// Used by both the app and `npm run probe`, so a probe run warms the app. Menus and "not on
// delivery" results are kept 24 h: they rarely change, and every miss costs Swiggy calls.
const MENU_FILE = () => path.join(process.cwd(), 'data', 'menus.json');
const MENU_TTL = 24 * 3600e3;
let menuCache = null;
const loadMenus = () => { if (!menuCache) { try { menuCache = JSON.parse(fs.readFileSync(MENU_FILE(), 'utf8')); } catch { menuCache = {}; } } return menuCache; };
const saveMenus = () => { try { fs.mkdirSync(path.dirname(MENU_FILE()), { recursive: true }); fs.writeFileSync(MENU_FILE(), JSON.stringify(menuCache)); } catch { /* best effort */ } };

/** The cached menu entry for a Dineout venue, if any (any address). */
export function cachedMenuStatus(venueId) {
  return loadMenus()[`v2:${venueId}`]?.status || null;
}

/** realMenuFor with the shared 24 h cache. Rate limits (code 429) are thrown, not cached. */
export async function cachedMenuFor(live, venue, addressId, maxPages = 2) {
  const cache = loadMenus();
  const ck = `v2:${venue.id}`;
  const hit = cache[ck];
  if (hit && hit.addressId === addressId && Date.now() - hit.at < MENU_TTL) return { ...hit, fromCache: true };
  const r = { ...(await realMenuFor(live, venue, addressId, maxPages)), at: Date.now(), addressId };
  if (r.status !== 'no-address') { cache[ck] = r; saveMenus(); }
  return r;
}
