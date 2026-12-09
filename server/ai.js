// Optional LLM layer. The solver never depends on it: it only turns free text into the same
// structure the chips produce. Without ANTHROPIC_API_KEY (or on any error) the offline heuristic
// parser is used, so the demo works with no key and no network.
import { parsePrefsText } from '../src/shared/parse.js';
import { CUISINES, CRAVINGS } from '../src/shared/model.js';

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';

export const aiEnabled = () => !!process.env.ANTHROPIC_API_KEY;

export async function parsePrefs(text, knownDishNames = []) {
  const heuristic = parsePrefsText(text, knownDishNames);
  if (!aiEnabled() || !String(text).trim()) return { ...heuristic, via: 'heuristic' };
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 300,
        system:
          'Extract dining preferences as strict JSON only, no prose. Schema: {"budget":number|null,"diet":"veg"|"egg"|"jain"|"nonveg"|"meat"|null,"cuisines":string[],"cravings":string[],"avoid":string[],"wants":string[]}. ' +
          `cuisines must be from: ${CUISINES.join(', ')}. cravings and avoid must be from: ${CRAVINGS.join(', ')} (avoid = things they do not want, e.g. \"not spicy\" gives avoid [\"spicy\"]). diet: nonveg means eats anything; meat means only non-veg mains. wants are dishes the person names. Budget is rupees per person. Never invent facts the text does not state.`,
        messages: [{ role: 'user', content: text }],
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const raw = body.content?.find((c) => c.type === 'text')?.text || '';
    const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
    const out = {
      cuisines: (j.cuisines || []).filter((c) => CUISINES.includes(c)),
      cravings: (j.cravings || []).filter((c) => CRAVINGS.includes(c)),
      avoid: (j.avoid || []).filter((c) => CRAVINGS.includes(c)),
      wants: (j.wants || []).map(String).slice(0, 5),
    };
    if (Number.isFinite(j.budget) && j.budget > 0) out.budget = j.budget;
    if (['veg', 'nonveg', 'egg', 'jain', 'meat'].includes(j.diet)) out.diet = j.diet;
    return { ...out, notes: [], understood: true, via: 'claude' };
  } catch (e) {
    return { ...heuristic, via: 'heuristic', note: `AI unavailable (${e.message}); used offline parser` };
  }
}
