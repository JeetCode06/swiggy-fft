// Deterministic group constraint solver.
//
// Hard constraints (never violated): each person's budget and dietary rule.
// Soft preferences (may be compromised, and are reported): cuisine, cravings, specific dishes.
//
// The solver is deliberately NOT an LLM. Prices and constraints must be exact, so the model is
// used only to parse free text into these structures and to explain the result (server/ai.js).

import { cuisineMatches, moodsFor, DISHES, CRAVINGS, DISHY_CUISINES } from './catalog.js';
import { TAX_RATE, dietAllows, mainAllows, norm, fmtRupees, DIETS } from './model.js';

const PREF_WEIGHT = { want: 4, cuisine: 2, craving: 1.5, avoid: 1.5 };
const withTax = (x) => x * (1 + TAX_RATE);

/**
 * Turn a person's soft preferences into a list the solver can score.
 * Picks within a kind are alternatives: "Mutton Biryani, Chicken Biryani" means either one makes them happy,
 * and so do two cuisines or two moods. Each kind is one wish, met by any of its picks. Avoids are the
 * opposite: every one of them must be kept, so each stays its own wish.
 */
export function prefList(person) {
  const prefs = [];
  const any = (kind, list) => { const v = [...new Set((list || []).filter(Boolean))]; if (v.length) prefs.push({ kind, label: v.join(' or '), values: v }); };
  any('cuisine', person.cuisines);
  any('craving', person.cravings);
  for (const a of person.avoid || []) prefs.push({ kind: 'avoid', label: `not ${a}`, values: [a] });
  any('want', person.wants);
  return prefs;
}

/** Which of a wish's picks this meal actually meets, so "Mutton Biryani or Chicken Biryani" shows as the one you'll get. */
function metBy(p, items, venue) {
  if (p.values.length < 2 || p.kind === 'avoid') return p;
  const real = items.filter((i) => !i.estimated);
  const hits = p.values.filter((w) =>
    p.kind === 'cuisine' ? (venue.cuisines || []).some((c) => cuisineMatches(w, c)) || real.some((i) => i.cuisine && cuisineMatches(w, i.cuisine))
      : p.kind === 'craving' ? real.some((i) => moodsOf(i).includes(w))
        : real.length ? real.some((i) => wantMatches(w, i, venue)) : wantMatches(w, null, venue));
  return hits.length ? { ...p, label: hits.join(' + ') } : p;
}

// Common Indian spelling variants, so "mutton biriyani" finds "Mutton Biryani".
const SPELLINGS = [[/\bb(i|e)?r(i|e)?y?a?n(i|y)\b/g, 'biryani'], [/\bbriyani\b/g, 'biryani'], [/\bpanner\b/g, 'paneer'], [/\bdosai\b/g, 'dosa'], [/\bchiken\b/g, 'chicken'], [/\bmughlai\b/g, 'mughlai'], [/\bshawarma|shawrma|shavarma\b/g, 'shawarma'], [/\bparotta|porotta|parota\b/g, 'parotta'], [/\bnoodle\b/g, 'noodles']];
const canonCache = new Map(); // dish names repeat across every person and venue, so each is cleaned up once
const canon = (s) => {
  let c = canonCache.get(s);
  if (c === undefined) { c = SPELLINGS.reduce((t, [re, to]) => t.replace(re, to), norm(s)); if (canonCache.size > 20000) canonCache.clear(); canonCache.set(s, c); }
  return c;
};

/** Does a menu dish name answer a wish? Same spelling-tolerant test the solver uses (shared with the choosing screen). */
export function dishNameMatches(want, name) {
  const nw = canon(want);
  if (!nw) return false;
  const hay = canon(name);
  if (hay.includes(nw)) return true;
  const tokens = nw.split(' ').filter((t) => t.length > 2);
  return tokens.length > 0 && tokens.every((t) => hay.includes(t));
}

// Words people pick as a "dish" that are really a kind of food ("desserts", "seafood"): no dish is named that,
// so they match by a dish's cuisine, section or mood instead.
const GENERIC = new Set([...DISHY_CUISINES, ...CRAVINGS.map((c) => canon(c))].filter((w) => !DISHES.some((d) => canon(d).includes(w))));

/**
 * Does a dish answer a wish? The dish's own name decides: "Butter Roti" is not a Butter Naan, and
 * "Chocolate Shake" is not an Oreo Shake just because both are chocolatey. Without an item, the
 * restaurant's name stands in (a "Biryani House" with no menu online probably has biryani).
 */
function wantMatches(want, item, venue) {
  const nw = canon(want);
  if (!nw) return false;
  if (!item) return canon(venue.name).includes(nw);
  const name = canon(item.name);
  if (name.includes(nw)) return true;
  const tokens = nw.split(' ').filter((t) => t.length > 2);
  if (tokens.length && tokens.every((t) => name.includes(t))) return true;
  return GENERIC.has(nw) && canon([item.cuisine, item.section, ...moodsOf(item)].filter(Boolean).join(' ')).includes(nw);
}

// Moods a dish fits: tags the menu gave it, plus what its name and section say ("Chilli Chicken" is spicy).
const moodCache = new WeakMap();
const moodsOf = (i) => { let m = moodCache.get(i); if (!m) { m = [...new Set([...(i.tags || []), ...moodsFor(i.name, i.section)])]; moodCache.set(i, m); } return m; };

function prefSatisfied(pref, items, venue, estimated) {
  if (pref.kind === 'cuisine') {
    // A cuisine belongs to the restaurant: any of its labels counts ("Cafe, Italian" satisfies Italian;
    // a "Kerala" place satisfies South Indian).
    if ((venue.cuisines || []).some((c) => pref.values.some((w) => cuisineMatches(w, c)))) return true;
    return !estimated && items.some((i) => i.cuisine && pref.values.some((w) => cuisineMatches(w, i.cuisine)));
  }
  if (pref.kind === 'craving') {
    if (estimated) return false; // cannot be known without a menu
    return items.some((i) => pref.values.some((w) => moodsOf(i).includes(w)));
  }
  if (pref.kind === 'avoid') {
    if (estimated) return false;
    return !items.some((i) => moodsOf(i).includes(pref.values[0]));
  }
  // want
  if (estimated || !(venue.menu || []).length) return pref.values.some((w) => wantMatches(w, null, venue));
  return items.some((i) => pref.values.some((w) => wantMatches(w, i, venue)));
}

function scoreMeal(prefs, items, venue, estimated) {
  let score = 0;
  const satisfied = [];
  const missed = [];
  const unknown = []; // without a menu, dishes and cravings can't be checked either way
  for (const p of prefs) {
    if (estimated && p.kind !== 'cuisine' && !prefSatisfied(p, items, venue, true)) {
      unknown.push(p);
      score += PREF_WEIGHT[p.kind] * 0.5;
      continue;
    }
    if (prefSatisfied(p, items, venue, estimated)) {
      score += PREF_WEIGHT[p.kind];
      satisfied.push(p);
    } else {
      missed.push(p);
    }
  }
  return { score, satisfied, missed, unknown };
}

// Dishes that are a meal on their own, so a side of bread only rounds them out if it answers a wish.
const COMPLETE = /pizza|burger|sandwich|roll|wrap|dosa|idli|uttapam|momo|noodle|chow mein|pasta|alfredo|lasagna|spaghetti|thali|meals|sadya|shawarma|taco|burrito|quesadilla|maggi|frankie|bhature|parotta|pav|puttu|appam|idiyappam|sizzler|steak|salad|sushi|roll|ramen|pad thai|laksa|bowl|bibimbap|hot dog|pongal|upma|poha|khichdi|kuboos|pathiri|omelette|toast|thukpa|litti|baati|vada/i;

/** Best individual meal for one person at one venue, or an infeasible reason. */
export function bestMealForPerson(person, venue, { all = false } = {}) {
  const prefs = prefList(person);
  const budget = Number(person.budget);

  // Venue without structured menu data (live Dineout gives venue-level data only).
  if (!venue.menu || venue.menu.length === 0) {
    const est = venue.estimatedPerHead;
    if (!est) return { feasible: false, reason: 'No menu or price data available for this venue' };
    const cost = withTax(est);
    if (cost > budget) {
      return {
        feasible: false,
        reason: `Typical spend is about ${fmtRupees(cost)} per head (from cost for two), over ${fmtRupees(budget)}`,
      };
    }
    const items = [{ name: 'Typical meal (estimated from cost for two)', price: est, estimated: true }];
    const { satisfied, missed, unknown } = scoreMeal(prefs, items, venue, true);
    return {
      feasible: true,
      meal: { items, subtotal: est, cost, estimated: true },
      satisfied: satisfied.map((p) => metBy(p, items, venue)),
      missed,
      unknown,
      dietUnverified: !!person.diet && person.diet !== 'nonveg',
    };
  }

  const allowed = venue.menu.filter((i) => dietAllows(person.diet, i) && !i.soldOut);
  const anchors = allowed.filter((i) => i.isMeal && mainAllows(person.diet, i));
  const sides = allowed.filter((i) => ['bread', 'side', 'starter'].includes(i.category));
  const extras = allowed.filter((i) => ['drink', 'dessert'].includes(i.category));

  if (anchors.length === 0) {
    const label = person.diet === 'meat' ? 'non-veg' : (DIETS[person.diet] || 'matching').toLowerCase();
    return { feasible: false, reason: `No ${label} main course on the menu` };
  }
  const cheapest = Math.min(...anchors.map((a) => withTax(a.price)));
  if (cheapest > budget) {
    return {
      feasible: false,
      reason: `Cheapest ${person.diet === 'meat' ? 'non-veg' : person.diet === 'nonveg' ? '' : (DIETS[person.diet] || '').toLowerCase()} main is ${fmtRupees(Math.ceil(cheapest))} with tax, over ${fmtRupees(budget)}`.replace('  ', ' '),
    };
  }

  // Check each dish against each wish once (a bit per wish), then combine bits for every meal.
  // Same result as scoreMeal on each combination, without re-matching text ~20,000 times on a big menu.
  const venueHit = prefs.reduce((m, p, k) => m | ((p.kind === 'cuisine' && (venue.cuisines || []).some((c) => p.values.some((w) => cuisineMatches(w, c)))) ? 1 << k : 0), 0);
  const bits = new Map();
  for (const i of [...anchors, ...sides, ...extras]) {
    if (bits.has(i)) continue;
    let hit = 0, bad = 0;
    prefs.forEach((p, k) => {
      if (p.kind === 'cuisine') { if (i.cuisine && p.values.some((w) => cuisineMatches(w, i.cuisine))) hit |= 1 << k; }
      else if (p.kind === 'craving') { if (p.values.some((w) => moodsOf(i).includes(w))) hit |= 1 << k; }
      else if (p.kind === 'avoid') { if (moodsOf(i).includes(p.values[0])) bad |= 1 << k; }
      else if (p.values.some((w) => wantMatches(w, i, venue))) hit |= 1 << k;
    });
    bits.set(i, { hit, bad });
  }
  // Many meals share the same hit pattern, so the score and the satisfied/missed lists are worked out once per pattern.
  const byMask = new Map();
  const scoreOf = (items) => {
    let hit = venueHit, bad = 0;
    for (const i of items) { const b = bits.get(i); hit |= b.hit; bad |= b.bad; }
    const key = bad ? `${hit}:${bad}` : hit;
    let r = byMask.get(key);
    if (!r) { r = scoreMask(hit, bad); byMask.set(key, r); }
    return r;
  };
  const scoreMask = (hit, bad) => {
    let score = 0;
    const satisfied = [], missed = [];
    prefs.forEach((p, k) => {
      const ok = p.kind === 'avoid' ? !(bad & (1 << k)) : !!(hit & (1 << k));
      if (ok) { score += PREF_WEIGHT[p.kind]; satisfied.push(p); } else missed.push(p);
    });
    return { score, satisfied, missed };
  };

  // Two dishes that meet the same wishes (and play the same part in the meal) only differ in price, so the
  // cheaper one always makes the better meal. Looking at the cheapest of each kind gives the same best meal
  // with far fewer combinations. The offer nudge wants pricier upgrades too, so it asks for every meal (all).
  const kinds = (list, keyOf) => {
    if (all) return list;
    const keep = new Map();
    for (const i of list) { const k = keyOf(i), cur = keep.get(k); if (!cur || i.price < cur.price) keep.set(k, i); }
    const kept = new Set(keep.values());
    return list.filter((i) => kept.has(i));
  };
  const bitKey = (i) => { const b = bits.get(i); return `${b.hit}:${b.bad}`; };
  const anchorsK = kinds(anchors, (i) => `${bitKey(i)}:${i.category === 'main' && !COMPLETE.test(i.name)}`);
  const sidesK = kinds(sides, (i) => `${bitKey(i)}:${i.category === 'bread'}`);
  const extrasK = kinds(extras, bitKey);

  let best = null;
  const candidates = all ? [] : null;
  for (const a of anchorsK) {
    const wantsBread = a.category === 'main' && !COMPLETE.test(a.name); // naan goes with a curry, not with a pizza or a biryani
    for (const s of [null, ...sidesK]) {
      for (const e of [null, ...extrasK]) {
        const subtotal = a.price + (s ? s.price : 0) + (e ? e.price : 0);
        const cost = withTax(subtotal);
        if (cost > budget) continue;
        const items = s ? (e ? [a, s, e] : [a, s]) : e ? [a, e] : [a];
        const { score, satisfied, missed } = scoreOf(items);
        // Tie-break: prefer spending a bit less, and prefer fuller meals slightly.
        const tie = -(cost / budget) * 0.1 + (items.length - (s && s.category === 'bread' && !wantsBread ? 1 : 0)) * 0.02;
        const total = score + tie;
        if (candidates) candidates.push({ total, score, items, subtotal, cost, satisfied, missed });
        if (!best || total > best.total) best = { total, score, items, subtotal, cost, satisfied, missed };
      }
    }
  }
  // Say why a named dish isn't in the plan, e.g. "Mutton Biryani is ₹336 with tax, over your ₹300".
  const missed = best.missed.map((p) => {
    if (p.kind !== 'want') return p;
    const hits = venue.menu.filter((i) => p.values.some((w) => wantMatches(w, i, venue)));
    if (!hits.length) return { ...p, note: `No ${p.label} on the menu` };
    const fits = hits.filter((i) => dietAllows(person.diet, i)).sort((a, b) => a.price - b.price);
    if (!fits.length) return { ...p, note: `${hits[0].name} doesn't fit your diet` };
    return { ...p, note: `${fits[0].name} is ${fmtRupees(Math.ceil(withTax(fits[0].price)))} with tax, over your ${fmtRupees(budget)}` };
  });
  return {
    feasible: true,
    meal: { items: best.items, subtotal: best.subtotal, cost: best.cost, estimated: false },
    satisfied: best.satisfied.map((p) => metBy(p, best.items, venue)),
    missed,
    candidates,
  };
}

/**
 * Offer nudge: if the group has enough guests but the estimated spend is just under the offer's
 * minimum, look for upgrades that (a) stay inside each person's own budget, (b) lose no stated
 * preference, and (c) together reach the minimum. Applied only if the threshold is reached.
 */
function nudgeToOffer(people, perPerson, offer, venue) {
  if (!offer || people.length < offer.minGuests) return { applied: false };
  const current = perPerson.reduce((t, x) => t + x.meal.subtotal, 0);
  if (current >= (offer.minSpend || 0)) return { applied: false };
  const plan = [];
  let total = current;
  const order = [...perPerson].sort((a, b) => b.headroom - a.headroom);
  for (const pp of order) {
    const person = people.find((p) => p.id === pp.personId);
    const list = (person && bestMealForPerson(person, venue, { all: true }).candidates) || [];
    const base = pp.satisfied.length;
    const upgrades = list
      .filter((c) => c.satisfied.length >= base && c.subtotal > pp.meal.subtotal)
      .sort((a, b) => b.subtotal - a.subtotal);
    if (!upgrades.length) continue;
    plan.push({ pp, to: upgrades[0] });
    total += upgrades[0].subtotal - pp.meal.subtotal;
    if (total >= offer.minSpend) break;
  }
  if (total < offer.minSpend) return { applied: false };
  const added = [];
  for (const { pp, to } of plan) {
    const before = pp.meal.items.map((i) => i.name);
    pp.meal = { items: to.items, subtotal: to.subtotal, cost: to.cost, estimated: false };
    pp.cost = to.cost;
    pp.headroom = pp.budget - to.cost;
    pp.satisfied = to.satisfied.map((p) => metBy(p, to.items, venue));
    pp.missed = to.missed;
    const extra = to.items.map((i) => i.name).filter((n) => !before.includes(n));
    added.push({ name: pp.name, added: extra });
  }
  return { applied: true, added, total };
}

/** Evaluate the venue's group offer against this group. */
export function evaluateOffer(offer, guests, estSubtotal) {
  if (!offer) return null;
  const needGuests = Math.max(0, offer.minGuests - guests);
  const needSpend = Math.max(0, (offer.minSpend || 0) - estSubtotal);
  const eligible = needGuests === 0 && needSpend === 0;
  return {
    label: offer.label,
    percent: offer.percent,
    minGuests: offer.minGuests,
    minSpend: offer.minSpend || 0,
    eligible,
    needGuests,
    needSpend: Math.round(needSpend),
    estReward: eligible ? Math.round((estSubtotal * offer.percent) / 100) : 0,
  };
}

/** Score one venue for the whole group. */
export function evaluateVenue(people, venue) {
  const perPerson = [];
  const blockers = [];
  for (const p of people) {
    const r = bestMealForPerson(p, venue);
    if (!r.feasible) {
      blockers.push({ personId: p.id, name: p.name, reason: r.reason });
      continue;
    }
    const unknown = r.unknown || [];
    const total = r.satisfied.length + r.missed.length + unknown.length;
    const sat = total === 0 ? 1 : (r.satisfied.length + unknown.length * 0.5) / total; // unknowns count half
    perPerson.push({
      personId: p.id,
      name: p.name,
      budget: Number(p.budget),
      meal: r.meal,
      cost: r.meal.cost,
      headroom: Number(p.budget) - r.meal.cost,
      satisfied: r.satisfied,
      missed: r.missed,
      unknown,
      sat,
      dietUnverified: !!r.dietUnverified,
    });
  }

  const feasible = blockers.length === 0 && perPerson.length > 0;
  const info = {
    id: venue.id,
    name: venue.name,
    cuisines: venue.cuisines,
    area: venue.area,
    rating: venue.rating,
    costForTwo: venue.costForTwo,
    distance: venue.distance,
    source: venue.source,
    demo: !!venue.demo,
    menuSource: venue.menu && venue.menu.length ? 'structured' : 'estimated',
    menuStatus: venue.menuStatus,
    offers: venue.offers || [],
    menuImages: venue.menuImages || [],
    timings: venue.timings || null,
    groupOffer: venue.groupOffer || null,
  };
  if (!feasible) return { venue: info, feasible: false, compat: 0, perPerson, blockers, offer: null, compromises: [], why: [] };

  const nudge = nudgeToOffer(people, perPerson, venue.groupOffer, venue);
  for (const x of perPerson) {
    const u = (x.unknown || []).length;
    const t = x.satisfied.length + x.missed.length + u;
    x.sat = t === 0 ? 1 : (x.satisfied.length + u * 0.5) / t;
  }
  const mean = (a) => a.reduce((t, x) => t + x, 0) / a.length;
  const meanSat = mean(perPerson.map((x) => x.sat));
  const minSat = Math.min(...perPerson.map((x) => x.sat));
  const comfort = mean(perPerson.map((x) => Math.max(0, Math.min(1, x.headroom / x.budget))));
  // The least-happy person counts as much as the average: a place that delights four and leaves one
  // with nothing they wanted loses to one where everyone gets something.
  const compat = Math.round(100 * (0.45 * meanSat + 0.45 * minSat + 0.1 * Math.min(1, comfort * 3)));

  const estSubtotal = perPerson.reduce((t, x) => t + x.meal.subtotal, 0);
  const offer = evaluateOffer(venue.groupOffer, people.length, estSubtotal);

  const compromises = [];
  for (const x of perPerson) for (const m of x.missed) compromises.push({ personId: x.personId, name: x.name, pref: m });

  const why = [];
  const strict = people.filter((p) => p.diet && p.diet !== 'nonveg');
  const dietWord = (d) => (d === 'meat' ? 'non-veg only' : DIETS[d].toLowerCase());
  if (strict.length) {
    why.push(
      `Everyone stays within budget, and ` +
        strict.map((p) => `${p.name} (${dietWord(p.diet)})`).join(', ') +
        (strict.length > 1 ? ' each get' : ' gets') + ' a proper meal.',
    );
  } else {
    why.push(`All ${people.length} meals stay within each person's budget.`);
  }
  const prefTotals = perPerson.reduce((t, x) => t + x.satisfied.length + x.missed.length, 0);
  const prefHit = perPerson.reduce((t, x) => t + x.satisfied.length, 0);
  const unknowns = perPerson.reduce((t, x) => t + (x.unknown || []).length, 0);
  if (prefTotals) why.push(`${prefHit} of ${prefTotals} wishes met${prefHit === prefTotals && !unknowns ? ', nobody compromises' : ''}.`);
  if (info.menuSource === 'estimated' || unknowns) {
    why.push(`This restaurant's menu isn't online, so spend is estimated from its cost for two and ${unknowns ? 'specific dishes, cravings and ' : ''}diet can't be checked. ${(info.menuImages || []).length ? 'Check the menu photos.' : 'Ask the restaurant about veg options.'}`);
  }
  const tight = [...perPerson].sort((a, b) => a.budget - b.budget)[0];
  why.push(`Tightest budget is ${tight.name}'s ${fmtRupees(tight.budget)}. Their meal comes to about ${fmtRupees(Math.round(tight.cost))}.`);
  if (nudge.applied) {
    why.push(
      'To unlock the student group reward, ' +
        nudge.added.map((a) => `${a.name} adds ${a.added.join(' + ')}`).join('; ') +
        ', still within their own budgets and without losing any wish.',
    );
  }
  if (offer) {
    why.push(
      offer.eligible
        ? `Student group reward applies: ${offer.percent}% back, about ${fmtRupees(offer.estReward)} for the group.`
        : `The student group reward unlocks with ${[offer.needGuests ? `${offer.needGuests} more verified student${offer.needGuests > 1 ? 's' : ''}` : '', offer.needSpend ? `${fmtRupees(offer.needSpend)} more spend` : ''].filter(Boolean).join(' and ')}.`,
    );
  }

  return { venue: info, feasible: true, compat, perPerson, blockers: [], offer, offerNudged: nudge.applied, compromises, why, estSubtotal };
}

/** Rank all venues for the group. Venues that break a hard constraint go to `rejected`. */
export function solve(people, venues) {
  const ready = people.filter((p) => p && Number.isFinite(Number(p.budget)));
  if (ready.length === 0) return { ranked: [], rejected: [], top: null, people: [] };
  const results = venues.map((v) => evaluateVenue(ready, v));
  const ranked = results
    .filter((r) => r.feasible)
    // Ties: a wish the menu confirms beats a "maybe" at a place with no menu online; then the cheaper table.
    .sort((a, b) => b.compat - a.compat || confirmed(b) - confirmed(a) || a.perPerson.reduce((t, x) => t + x.cost, 0) - b.perPerson.reduce((t, x) => t + x.cost, 0));
  const rejected = results.filter((r) => !r.feasible);
  return { ranked, rejected, top: ranked[0] || null, people: ready.map((p) => p.id) };
}

const confirmed = (r) => r.perPerson.reduce((t, x) => t + x.satisfied.length, 0);

const mealKey = (pp) => (pp ? pp.meal.items.map((i) => i.name).join(' + ') : '');

/**
 * The "switch" feature: someone changed a hard constraint (e.g. budget). Compare the solution
 * before and after for the venue the group had chosen, without restarting the process.
 */
export function switchReport(prev, next, selectedVenueId, changedName) {
  const sel = selectedVenueId || prev.top?.venue.id || null;
  const was = prev.ranked.find((r) => r.venue.id === sel) || null;
  const now = next.ranked.find((r) => r.venue.id === sel) || null;
  const nowRejected = next.rejected.find((r) => r.venue.id === sel) || null;
  const topNow = next.top;

  const out = { venueId: sel, venueName: was?.venue.name || now?.venue.name || nowRejected?.venue.name || null, changedBy: changedName || null };

  if (now) {
    const changes = [];
    for (const pp of now.perPerson) {
      const before = was?.perPerson.find((x) => x.personId === pp.personId);
      if (before && mealKey(before) !== mealKey(pp)) {
        changes.push({ name: pp.name, from: mealKey(before), to: mealKey(pp), costFrom: before.cost, costTo: pp.cost });
      }
    }
    const better = topNow && topNow.venue.id !== sel && topNow.compat - now.compat >= 8 ? topNow : null;
    out.status = better ? 'better_alternative' : changes.length ? 'still_feasible_with_changes' : 'still_feasible';
    out.changes = changes;
    out.alternative = better ? { id: better.venue.id, name: better.venue.name, compat: better.compat } : null;
    out.headline = better
      ? `${out.venueName} still works, but ${better.venue.name} now fits the group better (${better.compat}% vs ${now.compat}%).`
      : changes.length
        ? `${out.venueName} still works. ${changes.map((c) => c.name).join(', ')} switch${changes.length === 1 ? 'es' : ''} dishes; nobody else changes.`
        : `${out.venueName} still works with no changes to anyone's meal.`;
    return out;
  }

  out.status = 'infeasible';
  out.blockers = nowRejected?.blockers || [];
  out.alternative = topNow ? { id: topNow.venue.id, name: topNow.venue.name, compat: topNow.compat } : null;
  out.changes = [];
  out.headline = topNow
    ? `${out.venueName || 'The chosen venue'} no longer works for everyone. Best fit now: ${topNow.venue.name} (${topNow.compat}%).`
    : `${out.venueName || 'The chosen venue'} no longer works, and no other venue satisfies every hard constraint.`;
  return out;
}
