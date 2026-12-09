import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePrefsText as P } from '../src/shared/parse.js';

const D = ['Chicken Biryani', 'Paneer Butter Masala', 'Masala Dosa', 'Veg Hakka Noodles', 'Paneer Tikka', 'Veg Biryani'];

test('empty or blank text understands nothing and invents nothing', () => {
  for (const t of ['', '   ', null, undefined]) {
    const r = P(t, D);
    assert.equal(r.understood, false);
    assert.deepEqual([r.wants, r.cuisines, r.cravings], [[], [], []]);
    assert.equal(r.budget, undefined);
  }
});

test('diet phrases, including the tricky ones', () => {
  const cases = {
    'non vegetarian': 'nonveg', 'non-veg': 'nonveg', 'nonveg': 'nonveg', 'I eat anything': 'nonveg', 'no restrictions': 'nonveg',
    'only non veg': 'meat', 'non veg only': 'meat', 'anything but veg': 'meat', 'must have chicken': 'meat',
    'veg': 'veg', 'pure veg': 'veg', 'vegetarian': 'veg', 'vegan': 'veg',
    'eggs ok but veg': 'egg', 'eggetarian': 'egg', 'veg + egg': 'egg',
    'jain': 'jain', 'no onion no garlic': 'jain',
  };
  for (const [t, want] of Object.entries(cases)) assert.equal(P(t, D).diet, want, t);
  assert.match(P('vegan', D).notes[0], /Vegan isn't supported/);
});

test('budgets in every common form, and silly ones are refused with a note', () => {
  const cases = { 'under 300': 300, '400 rs': 400, '₹ 250': 250, 'rs.350': 350, 'budget 1.5k': 1500, '200-300': 300, '200 to 300': 300, '300': 300, 'max 1,200': 1200, 'around 250 bucks': 250 };
  for (const [t, want] of Object.entries(cases)) assert.equal(P(t, D).budget, want, t);
  for (const t of ['under 20', 'max 90000']) {
    const r = P(t, D);
    assert.equal(r.budget, undefined, t);
    assert.equal(r.understood, false);
    assert.match(r.notes[0], /doesn't look like a per-person budget/);
  }
});

test('negation: "not spicy" and "mild" are things to avoid, not cravings', () => {
  assert.deepEqual(P('not spicy', D).avoid, ['spicy']);
  assert.deepEqual(P('not spicy', D).cravings, []);
  assert.deepEqual(P('mild please', D).avoid, ['spicy']);
  assert.deepEqual(P('something spicy', D).cravings, ['spicy']);
});

test('dishes: full names, partial words, cuisine dish words, unknown text', () => {
  assert.deepEqual(P('chicken biryani please', D).wants, ['Chicken Biryani']);
  assert.deepEqual(P('paneer tikka', D).wants, ['Paneer Tikka']);
  assert.ok(P('biryani', D).wants.includes('biryani'));
  assert.ok(P('momos', D).wants.includes('momos'));
  const r = P('xyz special', D);
  assert.deepEqual(r.wants, ['xyz special']);
  assert.match(r.notes[0], /dish to look for/);
});

test('a whole sentence', () => {
  const r = P('Veg, not too spicy, under ₹250, maybe paneer or dosa', D);
  assert.equal(r.diet, 'veg');
  assert.equal(r.budget, 250);
  assert.deepEqual(r.avoid, ['spicy']);
  assert.ok(r.wants.includes('paneer') && r.wants.includes('dosa'));
});

test('negated dishes are reported, not added', () => {
  const r = P('something cheesy, no pizza', D);
  assert.deepEqual(r.cravings, ['cheesy']);
  assert.ok(!r.wants.includes('pizza'));
  assert.match(r.notes.join(' '), /no pizza/);
});
