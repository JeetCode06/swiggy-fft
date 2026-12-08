// Offline heuristic parser for free-text preferences ("veg, spicy, under 250, biryani").
// server/ai.js uses Claude for this when ANTHROPIC_API_KEY is set and falls back to this.

import { CUISINES, CRAVINGS, norm } from './model.js';

const CUISINE_ALIASES = {
  'north indian': ['north indian', 'punjabi', 'north-indian'],
  'south indian': ['south indian', 'dosa', 'idli', 'south-indian'],
  kerala: ['kerala', 'malabar'],
  chinese: ['chinese', 'indo chinese', 'noodles', 'manchurian'],
  italian: ['italian', 'pizza', 'pasta'],
  mughlai: ['mughlai', 'biryani', 'kebab'],
  cafe: ['cafe', 'coffee', 'sandwich'],
};

export function parsePrefsText(text, knownDishNames = []) {
  const t = norm(text);
  const out = { cuisines: [], cravings: [], wants: [] };

  const m =
    String(text).match(/(?:under|below|max|upto|up to|within|budget(?: of)?|<)\s*(?:rs\.?|inr|₹)?\s*(\d{2,5})/i) ||
    String(text).match(/(?:rs\.?|inr|₹)\s*(\d{2,5})/i);
  if (m) out.budget = Number(m[1]);

  if (/\bjain\b/.test(t)) out.diet = 'jain';
  else if (/\bnon ?veg\b/.test(t)) out.diet = 'nonveg';
  else if (/\b(eggetarian|egg)\b/.test(t) && /\bveg/.test(t)) out.diet = 'egg';
  else if (/\b(veg|vegetarian|pure veg)\b/.test(t)) out.diet = 'veg';

  for (const c of CUISINES) {
    const key = norm(c);
    const aliases = CUISINE_ALIASES[key] || [key];
    if (aliases.some((a) => t.includes(norm(a)))) out.cuisines.push(c);
  }
  for (const c of CRAVINGS) if (t.includes(c)) out.cravings.push(c);
  for (const d of knownDishNames) {
    const nd = norm(d);
    if (nd && t.includes(nd) && !out.wants.includes(d)) out.wants.push(d);
  }
  return out;
}
