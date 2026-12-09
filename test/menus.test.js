import test from 'node:test';
import assert from 'node:assert/strict';
import { matchRestaurant, normaliseMenu, realMenuFor } from '../server/menus.js';
import { bestMealForPerson } from '../src/shared/solver.js';

const venue = { id: 'd1', name: 'Paragon Restaurant', area: 'Kannur Road', cuisines: ['Kerala'] };

test('matches the same restaurant on Food, preferring the same area', () => {
  const list = [
    { id: 'f9', name: 'Paragon Bakery', areaName: 'Mavoor Road' },
    { id: 'f1', name: 'Paragon', areaName: 'Kannur Road' },
    { id: 'f2', name: 'Paragon', areaName: 'Calicut Beach' },
  ];
  assert.equal(matchRestaurant(venue, list).id, 'f1');
  assert.equal(matchRestaurant(venue, [{ id: 'x', name: 'Sagar' }]), null);
  assert.equal(matchRestaurant({ name: 'The Restaurant' }, list), null, 'all-generic names never match');
});

// Shaped like get_restaurant_menu's structuredContent.data (docs/reference/food/get_restaurant_menu)
const page = (prices, extra = {}) => ({
  restaurant: { id: 'f1', name: 'Paragon' },
  categories: [
    { title: 'Biryani', items: [{ id: 1, name: 'Chicken Biryani', price: prices[0], isVeg: false, inStock: 1 }, { id: 2, name: 'Veg Biryani', price: prices[1], isVeg: true, inStock: 1 }] },
    { title: 'Breads', subcategories: [{ title: 'Kerala', items: [{ id: 3, name: 'Malabar Parotta', price: prices[2], isVeg: true }] }] },
    { title: 'Desserts', items: [{ id: 4, name: 'Elaneer Payasam', price: prices[3], isVeg: true }, { id: 5, name: 'Sold Out Pudding', price: prices[3], isVeg: true, inStock: 0 }] },
  ],
  hasMore: false,
  ...extra,
});

test('menu items get categories, diets and tags; out-of-stock is dropped', () => {
  const { items, priceUnit } = normaliseMenu([page([320, 240, 30, 110])], ['Kerala']);
  assert.equal(priceUnit, 'rupees');
  assert.deepEqual(items.map((i) => i.name), ['Chicken Biryani', 'Veg Biryani', 'Malabar Parotta', 'Elaneer Payasam']);
  const by = Object.fromEntries(items.map((i) => [i.name, i]));
  assert.equal(by['Chicken Biryani'].diet, 'nonveg');
  assert.equal(by['Chicken Biryani'].category, 'rice');
  assert.equal(by['Chicken Biryani'].isMeal, true);
  assert.equal(by['Malabar Parotta'].category, 'bread');
  assert.equal(by['Elaneer Payasam'].category, 'dessert');
  assert.ok(by['Chicken Biryani'].tags.includes('filling'));
  assert.ok(items.every((i) => i.jain === false), 'Jain is never claimed from this data');
});

test('prices in paise are detected and converted', () => {
  const { items, priceUnit } = normaliseMenu([page([32000, 24000, 3000, 11000])]);
  assert.equal(priceUnit, 'paise');
  assert.equal(items[0].price, 320);
});

test('real menus plug straight into the solver', () => {
  const { items } = normaliseMenu([page([320, 240, 30, 110])], ['Kerala']);
  const r = bestMealForPerson({ id: 'a', name: 'A', budget: 300, diet: 'veg', cuisines: [], cravings: [], wants: [] }, { ...venue, menu: items });
  assert.equal(r.feasible, true);
  assert.ok(r.meal.items.every((i) => i.diet === 'veg'));
});

test('realMenuFor calls Food search then the menu, with the documented parameters', async () => {
  const calls = [];
  const fake = { callOn: async (server, name, args) => { calls.push([server, name, args]); return name === 'search_restaurants' ? { restaurants: [{ id: 'f1', name: 'Paragon', areaName: 'Kannur Road' }] } : page([320, 240, 30, 110]); } };
  const r = await realMenuFor(fake, venue, 'addr1');
  assert.equal(r.status, 'real');
  assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['food', 'search_restaurants'], ['food', 'get_restaurant_menu']]);
  assert.equal(calls[1][2].restaurantId, 'f1');
  assert.equal(calls[1][2].addressId, 'addr1', 'live schema requires addressId for menus');
  assert.ok(calls[1][2].pageSize <= 8);
  assert.ok(!('latitude' in calls[1][2]), 'get_restaurant_menu does not take lat/lng');
  assert.equal(calls[0][2].addressId, 'addr1');
});

test('no saved address means no menu, not an error', async () => {
  const r = await realMenuFor({ callOn: async () => { throw new Error('should not be called'); } }, venue, null);
  assert.equal(r.status, 'no-address');
});

test('branch names are stripped before matching', async () => {
  const v = { name: 'Bombay Restaurant - Silk Street', area: 'Silk Street' };
  assert.equal(matchRestaurant(v, [{ id: 'f1', name: 'Bombay Hotel' }, { id: 'f2', name: 'Bombay Restaurant' }]).id, 'f2');
  const calls = [];
  await realMenuFor({ callOn: async (s, n, a) => { calls.push(a); return { restaurants: [] }; } }, v, 'addr');
  assert.equal(calls[0].query, 'bombay', 'searches Food by the core name');
});

test('nearest saved address wins; default when there are no coordinates', async () => {
  const { nearestAddress } = await import('../server/menus.js');
  const campus = { latitude: 11.32, longitude: 75.93 };
  const data = { addresses: [{ id: 'home', lat: 22.57, lng: 88.36 }, { id: 'hostel', lat: 11.31, lng: 75.94 }], resolution: { defaultAddressId: 'home' } };
  assert.equal(nearestAddress(data, campus).id, 'hostel');
  assert.equal(nearestAddress({ addresses: [{ id: 'a' }, { id: 'b' }], resolution: { defaultAddressId: 'b' } }, campus).id, 'b');
  assert.equal(nearestAddress({ addresses: [] }, campus), null);
});

test('a Food restaurant whose name is all generic words never matches (E=Mc^2 vs "Family Restaurant")', () => {
  assert.equal(matchRestaurant({ name: 'E=Mc^2' }, [{ id: 'x', name: 'Family Restaurant' }]), null);
  assert.equal(matchRestaurant({ name: 'Dr.Cafe' }, [{ id: 'x', name: 'Dine x Divine' }]), null);
});

test('without coordinates, the address mentioning the city is chosen', async () => {
  const { nearestAddress } = await import('../server/menus.js');
  const data = { addresses: [{ id: 'home', addressLine: 'Salt Lake, Kolkata 700091' }, { id: 'hostel', addressLine: 'MBH, NIT Campus P.O., Kozhikode 673601' }], resolution: { defaultAddressId: 'home' } };
  assert.deepEqual(nearestAddress(data, { latitude: 11.3, longitude: 75.9 }), { id: 'hostel', km: null, by: 'city', matched: 'kozhikode' });
});

test('a pincode keyword only matches a whole pincode, never a house number', async () => {
  const { nearestAddress } = await import('../server/menus.js');
  const kw = ['kozhikode', '673'];
  assert.equal(nearestAddress({ addresses: [{ id: 'k', addressLine: 'Flat 673, Salt Lake, Kolkata 700091' }] }, null, kw).by, 'default');
  assert.deepEqual(nearestAddress({ addresses: [{ id: 'h', addressLine: 'MBH, Chathamangalam 673601' }] }, null, kw), { id: 'h', km: null, by: 'city', matched: 'a 673 pincode' });
});

test('drinks and desserts are never treated as someone\'s main dish', () => {
  const pageOf = (cat, names) => ({ categories: [{ title: cat, items: names.map((n, k) => ({ id: cat + k, name: n, price: 200, isVeg: true })) }] });
  const { items } = normaliseMenu([pageOf('Recommended', ['Iced matcha latte', 'Matcha latte', 'Mango Shake', 'Pistachio Kunafa', 'Margherita', 'Herb Rice And Grilled Paneer']), pageOf('Gelato', ['Hazelnut delight', 'Gianduia fantasy']), pageOf('Fresh Juices', ['Mango'])]);
  const cat = Object.fromEntries(items.map((i) => [i.name, i.category]));
  assert.equal(cat['Iced matcha latte'], 'drink');
  assert.equal(cat['Matcha latte'], 'drink');
  assert.equal(cat['Mango Shake'], 'drink');
  assert.equal(cat['Pistachio Kunafa'], 'dessert');
  assert.equal(cat['Hazelnut delight'], 'dessert');
  assert.equal(cat['Gianduia fantasy'], 'dessert');
  assert.equal(cat['Mango'], 'drink');
  assert.equal(cat['Margherita'], 'main');
  assert.equal(cat['Herb Rice And Grilled Paneer'], 'rice');
});

test('a bare fruit name on a café menu is a drink, not a meal', () => {
  const { items } = normaliseMenu([{ categories: [{ title: 'Specials', items: [{ id: 1, name: 'Mango', price: 112, isVeg: true }, { id: 2, name: 'Shawaya', price: 210, isVeg: false }] }] }]);
  assert.equal(items.find((i) => i.name === 'Mango').category, 'drink');
  assert.equal(items.find((i) => i.name === 'Shawaya').category, 'main');
});
