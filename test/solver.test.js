import test from 'node:test';
import assert from 'node:assert/strict';
import { solve, switchReport, bestMealForPerson } from '../src/shared/solver.js';
import { VENUES } from '../src/data/fixtures.js';
import { TAX_RATE } from '../src/shared/model.js';

const P = (id, name, budget, diet, extra = {}) => ({ id, name, budget, diet, cuisines: [], cravings: [], wants: [], ...extra });

test('hard budget and diet are never violated in any recommended meal', () => {
  const people = [
    P('a', 'Asha', 180, 'veg', { cuisines: ['Italian'] }),
    P('b', 'Bilal', 250, 'nonveg', { cravings: ['spicy'] }),
    P('c', 'Chen', 160, 'veg', { wants: ['noodles'] }),
    P('d', 'Dev', 300, 'jain'),
  ];
  const r = solve(people, VENUES);
  for (const v of r.ranked) {
    for (const pp of v.perPerson) {
      const person = people.find((p) => p.id === pp.personId);
      assert.ok(pp.cost <= person.budget + 1e-9, `${person.name} over budget at ${v.venue.name}`);
      for (const item of pp.meal.items) {
        if (person.diet === 'veg') assert.equal(item.diet, 'veg');
        if (person.diet === 'jain') assert.ok(item.jain && item.diet === 'veg');
      }
    }
  }
});

test('a jain member leaves only venues with a jain meal under budget', () => {
  const people = [P('a', 'Asha', 400, 'jain'), P('b', 'Bilal', 300, 'nonveg')];
  const r = solve(people, VENUES);
  assert.deepEqual(r.ranked.map((x) => x.venue.id), ['v_thali']);
  assert.ok(r.rejected.length >= 4);
  assert.match(r.rejected.find((x) => x.venue.id === 'v_malabar').blockers[0].reason, /No jain main course/i);
});

test('infeasible venues explain who blocks them and why', () => {
  const people = [P('a', 'Asha', 100, 'veg'), P('b', 'Bilal', 300, 'nonveg')];
  const r = solve(people, VENUES);
  const dolce = r.rejected.find((x) => x.venue.id === 'v_dolce');
  assert.equal(dolce.blockers[0].name, 'Asha');
  assert.match(dolce.blockers[0].reason, /over/);
});

test('preferences are soft: unmet cuisine is reported as a compromise, not a rejection', () => {
  const people = [P('a', 'Asha', 300, 'veg', { cuisines: ['Chinese'] }), P('b', 'Bilal', 300, 'nonveg', { cuisines: ['Italian'] })];
  const r = solve(people, VENUES);
  const kallai = r.ranked.find((x) => x.venue.id === 'v_kallai');
  assert.ok(kallai, 'Cafe Kallai should still be feasible');
  assert.equal(kallai.compromises.length, 2);
});

test('specific dish search steers the pick', () => {
  const people = [P('a', 'Asha', 300, 'veg', { wants: ['paneer butter masala'] }), P('b', 'Bilal', 300, 'nonveg')];
  const r = solve(people, VENUES);
  assert.equal(r.top.venue.id, 'v_spice');
  assert.ok(r.top.perPerson[0].meal.items.some((i) => i.name === 'Paneer Butter Masala'));
});

test('group offer eligibility depends on guests and spend', () => {
  const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, k) => P(id, id.toUpperCase(), 300, 'nonveg', { wants: ['biryani'] }));
  const big = solve(six, VENUES).ranked.find((x) => x.venue.id === 'v_spice');
  assert.equal(big.offer.eligible, true);
  assert.ok(big.offer.estReward > 0);
  const two = solve(six.slice(0, 2), VENUES).ranked.find((x) => x.venue.id === 'v_spice');
  assert.equal(two.offer.eligible, false);
  assert.equal(two.offer.needGuests, 3);
});

test('switch: a budget drop keeps the venue but changes only the affected person', () => {
  const before = [P('a', 'Asha', 300, 'veg'), P('b', 'Bilal', 300, 'nonveg', { wants: ['biryani'] })];
  const after = [P('a', 'Asha', 180, 'veg'), P('b', 'Bilal', 300, 'nonveg', { wants: ['biryani'] })];
  const prev = solve(before, VENUES);
  const next = solve(after, VENUES);
  const rep = switchReport(prev, next, 'v_spice', 'Asha');
  assert.ok(['still_feasible_with_changes', 'better_alternative'].includes(rep.status), rep.headline);
  if (rep.status === 'still_feasible_with_changes') {
    assert.deepEqual(rep.changes.map((c) => c.name), ['Asha']);
  }
});

test('switch: a budget below every main makes the venue infeasible and suggests nothing impossible', () => {
  const before = [P('a', 'Asha', 300, 'veg'), P('b', 'Bilal', 300, 'nonveg')];
  const after = [P('a', 'Asha', 60, 'veg'), P('b', 'Bilal', 300, 'nonveg')];
  const rep = switchReport(solve(before, VENUES), solve(after, VENUES), 'v_spice', 'Asha');
  assert.equal(rep.status, 'infeasible');
  assert.equal(rep.blockers[0].name, 'Asha');
  assert.equal(rep.alternative, null);
});

test('venue without menu data estimates spend and flags diet as unverified', () => {
  const live = { id: 'x', name: 'Live Place', cuisines: ['Chinese'], estimatedPerHead: 300, menu: [], source: 'live' };
  const ok = bestMealForPerson(P('a', 'Asha', 400, 'veg', { cuisines: ['Chinese'] }), live);
  assert.equal(ok.feasible, true);
  assert.equal(ok.meal.estimated, true);
  assert.equal(ok.dietUnverified, true);
  const no = bestMealForPerson(P('a', 'Asha', 250, 'veg'), live);
  assert.equal(no.feasible, false);
  assert.ok(300 * (1 + TAX_RATE) > 250);
});

test('non-veg only: main must be non-veg; pure-veg places are ruled out with a reason', () => {
  const people = [P('a', 'Arjun', 400, 'meat'), P('b', 'Bea', 300, 'veg')];
  const r = solve(people, VENUES);
  const thali = r.rejected.find((x) => x.venue.id === 'v_thali');
  assert.ok(thali, 'The Thali Co. is all-veg, so it cannot work');
  assert.match(thali.blockers[0].reason, /No non-veg main/);
  for (const v of r.ranked) {
    const main = v.perPerson.find((pp) => pp.personId === 'a').meal.items.find((i) => i.isMeal);
    assert.equal(main.diet, 'nonveg', v.venue.name);
  }
});

test('avoid: "not spicy" steers away from spicy dishes', () => {
  const p = P('a', 'Asha', 300, 'veg', { avoid: ['spicy'] });
  const r = bestMealForPerson(p, VENUES.find((v) => v.id === 'v_wok'));
  assert.ok(r.meal.items.every((i) => !(i.tags || []).includes('spicy')), r.meal.items.map((i) => i.name).join(', '));
});

test('spelling variants still match dishes ("mutton biriyani" finds "Mutton Biryani")', () => {
  const p = P('a', 'Satrajit', 400, 'nonveg', { wants: ['mutton biriyani'] });
  const r = bestMealForPerson(p, VENUES.find((v) => v.id === 'v_spice'));
  assert.ok(r.meal.items.some((i) => i.name === 'Mutton Biryani'), r.meal.items.map((i) => i.name).join(', '));
  assert.equal(r.missed.length, 0);
});

test('without a menu, dishes and cravings are "unknown", not missed, and count half', () => {
  const live = { id: 'x', name: 'Live Place', cuisines: ['Kerala'], estimatedPerHead: 250, menu: [], source: 'live' };
  const r = solve([P('a', 'Satrajit', 400, 'nonveg', { wants: ['mutton biryani'], cravings: ['spicy'] })], [live]);
  const pp = r.ranked[0].perPerson[0];
  assert.equal(pp.missed.length, 0);
  assert.deepEqual(pp.unknown.map((u) => u.kind).sort(), ['craving', 'want']);
  assert.equal(r.ranked[0].compromises.length, 0);
  assert.ok(pp.sat > 0 && pp.sat < 1);
  assert.ok(r.ranked[0].why.some((w) => /menu isn't online/.test(w)));
});

test('a named dish you can\'t afford is explained, not silently swapped', () => {
  const p = P('a', 'Satrajit', 300, 'nonveg', { wants: ['mutton biriyani'] });
  const r = bestMealForPerson(p, VENUES.find((v) => v.id === 'v_spice'));
  assert.ok(!r.meal.items.some((i) => i.name === 'Mutton Biryani'));
  assert.match(r.missed[0].note, /Mutton Biryani is ₹3\d\d(\.\d+)? with tax, over your ₹300/);
});

test('the least-happy person counts: a place that gives everyone something beats one that leaves someone out', () => {
  const item = (id, name, price) => ({ id, name, price, diet: 'nonveg', category: 'main', isMeal: true, cuisine: 'Asian', tags: [], jain: false });
  const venue = (id, name, menu) => ({ id, name, cuisines: ['Asian'], area: 'Test', rating: 4, costForTwo: 600, source: 'fixture', offers: [], groupOffer: null, menu });
  // Four friends want biryani and noodles; Meera only wants sushi.
  const people = ['Asha', 'Bilal', 'Chen', 'Dev'].map((n, k) => P(`p${k}`, n, 600, 'nonveg', { wants: ['biryani', 'noodles'] })).concat(P('m', 'Meera', 600, 'nonveg', { wants: ['sushi'] }));
  const leavesMeeraOut = venue('x', 'Biryani and Noodles', [item('x1', 'Chicken Biryani', 250), item('x2', 'Hakka Noodles', 200)]); // average 80%, Meera 0%
  const everyoneGetsSome = venue('y', 'Noodles and Sushi', [item('y1', 'Hakka Noodles', 200), item('y2', 'Salmon Sushi', 250)]); // average 60%, nobody below 50%
  const r = solve(people, [leavesMeeraOut, everyoneGetsSome]);
  assert.deepEqual(r.ranked.map((x) => x.venue.id), ['y', 'x']);
  assert.ok(r.ranked[0].compat > r.ranked[1].compat);
});

test('on a tie, a dish the menu confirms ranks above a "maybe" at a place with no menu', () => {
  const item = (id, name, price) => ({ id, name, price, diet: 'nonveg', category: 'main', isMeal: true, cuisine: 'Mughlai', tags: [], jain: false });
  const withMenu = { id: 'm', name: 'Cafe With Menu', cuisines: ['Cafe'], rating: 4, costForTwo: 600, source: 'fixture', offers: [], groupOffer: null, menu: [item('m1', 'Tandoori Chicken', 260), item('m2', 'Club Sandwich', 180)] };
  const noMenu = { id: 'n', name: 'No Menu Online', cuisines: ['Kerala'], rating: 4, costForTwo: 600, source: 'live', menuSource: 'estimated', offers: [], groupOffer: null, menu: [] };
  const people = [P('a', 'Asha', 900, 'nonveg', { wants: ['Tandoori Chicken', 'Chicken Biryani'] })];
  const r = solve(people, [noMenu, withMenu]);
  assert.equal(r.ranked[0].venue.id, 'm', `got ${r.ranked.map((x) => `${x.venue.id}:${x.compat}`).join(' ')}`);
});

test('dishNameMatches: spelling-tolerant, used by the choosing screen', async () => {
  const { dishNameMatches } = await import('../src/shared/solver.js');
  assert.ok(dishNameMatches('Chicken Biriyani', 'Chicken Biryani (Full)'));
  assert.ok(dishNameMatches('tandoori chicken', 'Tandoori Chicken'));
  assert.ok(!dishNameMatches('Chicken Biryani', 'Chicken Club Sandwich'));
});

test('several picks of one kind are alternatives: any one dish, mood or cuisine makes the person happy', () => {
  const spice = VENUES.find((v) => v.id === 'v_spice'); // Chicken Biryani, no Tandoori Chicken, no sushi
  const dish = bestMealForPerson(P('a', 'Asha', 400, 'nonveg', { wants: ['Tandoori Chicken', 'Chicken Biryani', 'Sushi'] }), spice);
  assert.equal(dish.missed.length, 0);
  assert.equal(dish.satisfied.length, 1);
  assert.equal(dish.satisfied[0].label, 'Chicken Biryani', 'shows the pick they will actually get');
  assert.ok(dish.meal.items.some((i) => i.name === 'Chicken Biryani'));
  const mood = bestMealForPerson(P('b', 'Bilal', 400, 'veg', { cravings: ['sizzling', 'sweet'] }), spice);
  assert.equal(mood.missed.length, 0, 'sweet is enough even with nothing sizzling');
  const none = bestMealForPerson(P('c', 'Chen', 400, 'nonveg', { wants: ['Sushi', 'Ramen'] }), spice);
  assert.equal(none.missed.length, 1);
  assert.match(none.missed[0].note, /No Sushi or Ramen on the menu/);
  const r = solve([P('d', 'Dev', 400, 'nonveg', { wants: ['Mutton Biryani', 'Chicken Biryani', 'Tandoori Chicken'] })], VENUES);
  assert.equal(r.ranked[0].perPerson[0].sat, 1, 'one of three is a full match, not a third');
});

test('avoids still all count: "not spicy" and "not sweet" both have to hold', () => {
  const spice = VENUES.find((v) => v.id === 'v_spice');
  const b = bestMealForPerson(P('a', 'Asha', 400, 'nonveg', { avoid: ['spicy', 'sweet'] }), spice);
  assert.equal(b.satisfied.length + b.missed.length, 2);
  assert.ok(b.meal.items.every((i) => !/biryani|65|tikka|jamun/i.test(i.name)) || b.missed.length > 0);
});

test('a wish is met by the dish itself, not by a lookalike, a mood word or the restaurant name', () => {
  const it = (name, price, category, extra = {}) => ({ id: name, name, price, diet: 'veg', category, isMeal: ['main', 'rice'].includes(category), cuisine: 'North Indian', tags: [], jain: false, ...extra });
  const venue = { id: 'x', name: 'Roti & Shake House', cuisines: ['North Indian'], source: 'fixture', menu: [it('Dal Fry', 150, 'main'), it('Butter Naan', 40, 'bread'), it('Oreo Shake', 120, 'drink'), it('Veg Pulao', 160, 'rice', { cuisine: 'Biryani' })] };
  const miss = (want) => bestMealForPerson(P('a', 'Asha', 500, 'veg', { wants: [want] }), venue).missed.length === 1;
  assert.ok(miss('Butter Roti'), 'a Butter Naan is not a Butter Roti');
  assert.ok(miss('Chocolate Shake'), 'an Oreo Shake is not a Chocolate Shake');
  assert.ok(miss('Veg Biryani'), 'a pulao filed under Biryani is not a biryani');
  assert.ok(miss('Roti'), 'the restaurant name does not count when its menu is known');
  assert.ok(!miss('Naan'));
  const meal = bestMealForPerson(P('b', 'Bilal', 500, 'veg', { wants: ['Dal Fry'] }), venue).meal.items.map((i) => i.name);
  assert.ok(meal.includes('Butter Naan'), 'a curry comes with bread');
});
