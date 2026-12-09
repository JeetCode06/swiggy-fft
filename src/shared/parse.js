// Offline parser for the "What are you in the mood for?" box: "veg, not too spicy, under 250, paneer".
// server/ai.js uses Claude for this when ANTHROPIC_API_KEY is set and falls back to this parser.
//
// Returns only what it is sure about, plus `notes` explaining anything it changed or ignored, so the
// UI can tell the person exactly what was understood. Nothing is ever silently dropped: text with no
// recognisable preference is treated as a dish to look for.

import { CUISINES, CRAVINGS, norm } from './model.js';
import { DISHY_CUISINES, cuisineKey } from './catalog.js';

const CUISINE_ALIASES = {
  'north indian': ['north indian', 'punjabi', 'thali', 'rajma', 'chole', 'paneer', 'naan', 'dal makhani'],
  'south indian': ['south indian', 'dosa', 'idli', 'vada', 'uttapam'],
  kerala: ['kerala', 'malabar', 'appam', 'parotta', 'sadya'],
  chinese: ['chinese', 'indo chinese', 'noodles', 'manchurian', 'fried rice', 'momos', 'hakka', 'schezwan'],
  italian: ['italian', 'pizza', 'pasta'],
  mughlai: ['mughlai', 'biryani', 'kebab', 'kabab', 'tandoori'],
  cafe: ['cafe', 'coffee', 'sandwich', 'burger'],
  arabian: ['arabian', 'mandi', 'shawarma', 'alfaham', 'kuzhimandhi'],
};
const CRAVING_ALIASES = {
  spicy: ['spicy', 'spice', 'hot', 'teekha'],
  cheesy: ['cheesy', 'cheese'],
  light: ['light', 'healthy'],
  filling: ['filling', 'heavy', 'hungry', 'full meal'],
  sweet: ['sweet', 'dessert'],
  crispy: ['crispy', 'crunchy', 'fried'],
  creamy: ['creamy', 'cream', 'rich'],
};
const NEGATORS = ['not', 'no', 'non', 'less', 'without', 'avoid', 'hate', 'dont', 'don t', 'never', 'nothing', 'too much'];
const STOP = new Set('i im am a an the too so and or but with for of to in on at is are be some something any please want wanna like love would really very maybe food dinner lunch eat eating per person head each only just also ok okay fine prefer preferably around about rs inr rupees budget max under below upto up within less than more less mood get have i d let s lets we us our me my'.split(' '));

const has = (t, phrase) => new RegExp(`(^| )${phrase.replace(/ /g, ' ')}( |$)`).test(t);
const negated = (t, phrase) => NEGATORS.some((n) => has(t, `${n} ${phrase}`) || has(t, `${n} too ${phrase}`) || has(t, `${n} very ${phrase}`));

function parseBudget(raw, notes) {
  const s = String(raw).toLowerCase().replace(/,/g, '');
  const num = (v, k) => Math.round(parseFloat(v) * (k ? 1000 : 1));
  const range = s.match(/(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)(k)?\s*(?:-|–|to)\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)(k)?/);
  let value = null;
  if (range) value = num(range[3], range[4] || range[2]);
  else {
    const m =
      s.match(/(?:under|below|max(?:imum)?|upto|up to|within|budget(?: of| is)?|less than|not more than|<|around|about)\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(k)?/) ||
      s.match(/(?:₹|rs\.?|inr)\s*(\d+(?:\.\d+)?)\s*(k)?/) ||
      s.match(/(\d+(?:\.\d+)?)\s*(k)?\s*(?:₹|rs|rupees|inr|bucks|\/-)/) ||
      s.match(/^\s*(\d+(?:\.\d+)?)\s*(k)?\s*$/);
    if (m) value = num(m[1], m[2]);
  }
  if (value == null) return undefined;
  if (value < 50 || value > 20000) {
    notes.push(`₹${value.toLocaleString('en-IN')} doesn't look like a per-person budget, so I left your budget as it was.`);
    return undefined;
  }
  return value;
}

function parseDiet(t, notes) {
  if (has(t, 'vegan')) {
    notes.push("Vegan isn't supported yet, so I set vegetarian. Check dishes for dairy.");
    return 'veg';
  }
  if (has(t, 'jain') || has(t, 'no onion no garlic') || has(t, 'no onion garlic') || has(t, 'without onion garlic')) return 'jain';
  if (/(^| )(only non ?veg|non ?veg only|non ?vegetarian only|only non ?vegetarian|anything but veg|no veg|must have (meat|chicken|fish)|meat only|only meat)( |$)/.test(t)) return 'meat';
  if (/(^| )(non ?veg|non ?vegetarian|nonveg|eat anything|eats anything|anything is fine|no restrictions?|everything)( |$)/.test(t)) return 'nonveg';
  if (/(^| )(eggetarian|egg ok|eggs ok|eggs are ok|veg eggs?|vegetarian eggs?|veg (with|and|but) eggs?|vegetarian (with|and|but) eggs?|i eat eggs?)( |$)/.test(t)) return 'egg';
  if (/(^| )(veg|vegetarian|pure veg|veggie)( |$)/.test(t)) return 'veg';
  return undefined;
}

export function parsePrefsText(text, knownDishNames = []) {
  const notes = [];
  const t = norm(text);
  const out = { cuisines: [], cravings: [], avoid: [], wants: [], notes };
  if (!t) return { ...out, understood: false };

  const before = notes.length;
  const budget = parseBudget(text, notes);
  const budgetRejected = notes.length > before;
  if (budget) out.budget = budget;
  const diet = parseDiet(t, notes);
  if (diet) out.diet = diet;

  const dishAliases = [];
  const refused = [];
  for (const c of CUISINES) {
    if (DISHY_CUISINES.has(cuisineKey(c))) continue; // "biryani" in free text means the dish
    const aliases = CUISINE_ALIASES[norm(c)] || [norm(c)];
    for (const a of aliases) {
      if (!has(t, a)) continue;
      if (negated(t, a)) { refused.push(a); continue; }
      if (!out.cuisines.includes(c)) out.cuisines.push(c);
      if (a !== norm(c) && !['punjabi', 'malabar', 'indo chinese', 'tandoori', 'coffee'].includes(a)) dishAliases.push(a); // "momos" is also a dish
    }
  }
  if (refused.length) notes.push(`I can't rule out specific dishes yet, so I ignored "no ${refused.join('", "no ')}".`);
  for (const c of CRAVINGS) {
    const aliases = CRAVING_ALIASES[c] || [norm(c)];
    const hit = aliases.find((a) => has(t, a));
    if (!hit) continue;
    if (negated(t, hit) || (c === 'spicy' && has(t, 'mild'))) out.avoid.push(c);
    else out.cravings.push(c);
  }
  if (has(t, 'mild') && !out.avoid.includes('spicy')) out.avoid.push('spicy');

  // Dishes: full dish names first, then distinctive words that appear in some dish on the menus.
  const dishes = knownDishNames.map((d) => ({ d, n: norm(d) })).filter((x) => x.n);
  for (const { d, n } of dishes) if (has(t, n) && !out.wants.includes(d)) out.wants.push(d);
  for (const a of dishAliases) if (!out.wants.some((w) => norm(w).includes(a))) out.wants.push(a);
  const covered = new Set([...out.wants.flatMap((w) => norm(w).split(' ')), ...refused.flatMap((r) => r.split(' '))]);
  const dishWords = new Set(dishes.flatMap((x) => x.n.split(' ')).filter((w) => w.length > 2 && !['veg', 'with', 'and', 'the', 'half', 'quarter', 'mini', 'special'].includes(w)));
  const cravingWords = new Set(Object.values(CRAVING_ALIASES).flat().concat(['mild']));
  const dietWords = new Set(['veg', 'vegetarian', 'non', 'nonveg', 'egg', 'eggs', 'jain', 'vegan', 'meat', 'eggetarian', 'veggie', 'anything', 'everything', 'onion', 'garlic', 'restrictions', 'restriction', 'pure']);
  const words = t.split(' ');
  const leftovers = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (STOP.has(w) || /^\d/.test(w) || w === 'k' || cravingWords.has(w) || dietWords.has(w) || NEGATORS.includes(w) || covered.has(w)) continue;
    if (CUISINES.some((c) => norm(c).split(' ').includes(w))) continue;
    leftovers.push(w);
  }
  // Group consecutive leftover words that appear in dish names into phrases ("paneer tikka").
  let phrase = [];
  const flush = () => { if (phrase.length) { const p = phrase.join(' '); if (!out.wants.some((x) => norm(x).includes(p))) out.wants.push(p); phrase = []; } };
  const unknown = [];
  for (const w of leftovers) { if (dishWords.has(w)) phrase.push(w); else { flush(); unknown.push(w); } }
  flush();

  const understood = !!(out.budget || out.diet || out.cuisines.length || out.cravings.length || out.avoid.length || out.wants.length);
  if (!understood && (budgetRejected || refused.length)) return { ...out, understood: false };
  if (!understood) {
    // Nothing recognised: keep what they typed as a dish to look for, rather than throwing it away.
    const guess = String(text).trim().replace(/\s+/g, ' ').slice(0, 40);
    out.wants.push(guess);
    notes.push(`Added "${guess}" as a dish to look for.`);
  } else if (unknown.length && unknown.length <= 3) {
    notes.push(`Didn't use: ${unknown.join(', ')}.`);
  }
  out.wants = out.wants.slice(0, 6);
  return { ...out, understood: true };
}
