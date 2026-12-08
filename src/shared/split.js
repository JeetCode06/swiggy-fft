// Bill splitting. All money is integer paise so totals always add up exactly.
//
// Two modes:
//   'items' : everyone pays for what they consumed. Shared dishes are divided between the
//             people who shared them (equally, or by weight). Taxes/charges are split in
//             proportion to each person's food.
//   'equal' : the whole bill is divided equally.
// Optional manual adjustments (paise deltas per person, must sum to zero) sit on top.

import { apportion } from './model.js';

/** consumers: ['a','b'] (equal) or [{id:'a', w:2}, {id:'b', w:1}] (weighted). */
function normaliseConsumers(consumers) {
  return (consumers || []).map((c) => (typeof c === 'string' ? { id: c, w: 1 } : { id: c.id, w: Number(c.w) || 1 }));
}

/**
 * @param {object} args
 * @param {{id:string,name:string}[]} args.people
 * @param {{id:string,name:string,pricePaise:number,consumers:(string|{id:string,w:number})[]}[]} args.items
 * @param {'items'|'equal'} [args.mode]
 * @param {number} [args.billTotalPaise]  Total printed on the bill. Extras (tax, charges, discounts) = bill - items.
 * @param {number} [args.taxRate]         Used only if billTotalPaise is not given.
 * @param {Record<string, number>} [args.adjustments] paise delta per person; must sum to 0.
 */
export function computeSplit({ people, items, mode = 'items', billTotalPaise, taxRate = 0, adjustments = {} }) {
  const ids = people.map((p) => p.id);
  const subtotalPaise = items.reduce((t, i) => t + i.pricePaise, 0);
  const extrasPaise =
    billTotalPaise != null ? billTotalPaise - subtotalPaise : Math.round(subtotalPaise * taxRate);
  const totalPaise = subtotalPaise + extrasPaise;

  const adjSum = Object.values(adjustments).reduce((t, x) => t + (x || 0), 0);
  if (adjSum !== 0) throw new Error(`Manual adjustments must sum to zero (they sum to ${adjSum / 100} rupees)`);
  for (const id of Object.keys(adjustments)) if (!ids.includes(id)) throw new Error(`Adjustment for unknown person ${id}`);

  const warnings = [];
  const lines = Object.fromEntries(ids.map((id) => [id, []]));
  let food = Object.fromEntries(ids.map((id) => [id, 0]));
  let extras = Object.fromEntries(ids.map((id) => [id, 0]));

  if (mode === 'equal') {
    const parts = apportion(totalPaise, ids.map(() => 1));
    ids.forEach((id, k) => {
      food[id] = 0;
      extras[id] = parts[k];
    });
  } else {
    for (const item of items) {
      const cons = normaliseConsumers(item.consumers).filter((c) => ids.includes(c.id));
      if (cons.length === 0) {
        throw new Error(`"${item.name}" has nobody assigned. Pick who shared it, or remove it.`);
      }
      const parts = apportion(item.pricePaise, cons.map((c) => c.w));
      cons.forEach((c, k) => {
        food[c.id] += parts[k];
        lines[c.id].push({ itemId: item.id, name: item.name, sharePaise: parts[k], sharedWith: cons.length - 1 });
      });
    }
    const extraParts = apportion(extrasPaise, ids.map((id) => food[id]));
    ids.forEach((id, k) => (extras[id] = extraParts[k]));
    if (extrasPaise < 0) warnings.push('Bill total is lower than the items add up to (a discount?).');
  }

  const perPerson = people.map((p) => {
    const adj = adjustments[p.id] || 0;
    return {
      id: p.id,
      name: p.name,
      foodPaise: food[p.id],
      extrasPaise: extras[p.id],
      adjustmentPaise: adj,
      totalPaise: food[p.id] + extras[p.id] + adj,
      lines: lines[p.id],
    };
  });

  const sum = perPerson.reduce((t, x) => t + x.totalPaise, 0);
  return { mode, subtotalPaise, extrasPaise, totalPaise, perPerson, warnings, sumMatches: sum === totalPaise };
}

/** A UPI pay link the MEMBER opens to pay the host. This is a pay link, not a collect request. */
export function upiPayLink({ vpa, payeeName, amountPaise, note }) {
  const q = new URLSearchParams({
    pa: vpa,
    pn: payeeName || '',
    am: (amountPaise / 100).toFixed(2),
    cu: 'INR',
    tn: note || 'Group dinner split',
  });
  return `upi://pay?${q.toString()}`;
}
