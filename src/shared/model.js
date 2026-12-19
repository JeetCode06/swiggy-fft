// Shared constants and helpers. Pure JS, runs in Node and in the browser.

// ASSUMPTION (not from Swiggy docs): dine-in restaurant GST of 5%, no service charge.
// Verify against a real receipt before quoting it in the deck.
export const TAX_RATE = 0.05;

// 'nonveg' means "eats anything". 'meat' means "non-veg only": their main dish must be non-veg.
export const DIETS = {
  veg: 'Vegetarian',
  egg: 'Eggetarian',
  jain: 'Jain',
  nonveg: 'Eats anything',
  meat: 'Non-veg only',
};

// Cuisines and moods live in catalog.js (big, Swiggy-style lists); re-exported here for older imports.
export { CUISINES, CRAVINGS } from './catalog.js';

export const toPaise = (rupees) => Math.round(Number(rupees) * 100);
export const toRupees = (paise) => paise / 100;

/** Lowercase, strip punctuation, collapse spaces. */
export const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * HARD dietary constraint. item.diet is 'veg' | 'egg' | 'nonveg'; item.jain is a boolean.
 * Unknown diet on a person means no restriction.
 */
export function dietAllows(diet, item) {
  switch (diet) {
    case 'veg':
      return item.diet === 'veg';
    case 'jain':
      return item.diet === 'veg' && item.jain === true;
    case 'egg':
      return item.diet === 'veg' || item.diet === 'egg';
    // 'meat' restricts only the main dish (see solver); sides and drinks can be anything.
    default:
      return true;
  }
}

/** Can this item be the person's main dish? Stricter than dietAllows for 'meat'. */
export const mainAllows = (diet, item) => (diet === 'meat' ? item.diet === 'nonveg' : dietAllows(diet, item));

const INR = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }); // built once: toLocaleString builds one per call
export const fmtRupees = (n) => '₹' + INR.format(Math.round(n * 100) / 100);

/**
 * Split `total` (integer) across `weights` so the parts are integers that sum exactly to total
 * (largest-remainder method). Works for negative totals. All-zero weights split equally.
 */
export function apportion(total, weights) {
  const n = weights.length;
  if (n === 0) return [];
  const sign = total < 0 ? -1 : 1;
  const t = Math.abs(total);
  let w = weights.map((x) => Math.max(0, Number(x) || 0));
  let sum = w.reduce((a, b) => a + b, 0);
  if (sum === 0) {
    w = w.map(() => 1);
    sum = n;
  }
  const raw = w.map((x) => (t * x) / sum);
  const floors = raw.map(Math.floor);
  let rem = t - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; rem > 0; k = (k + 1) % n) {
    floors[order[k].i] += 1;
    rem -= 1;
  }
  return floors.map((x) => x * sign);
}
