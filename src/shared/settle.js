// One settlement through Swiggy Dineout Pay, funded by each member's share.
//
// The bill is paid ONCE, to the restaurant, through Dineout Pay. The split only decides how much each
// member pays into that settlement. Items set the proportions; the money is always the amount
// actually paid through Swiggy. That's why inflating the bill can't farm rewards: rewards are a
// small percentage of real money paid to the restaurant, so a bigger bill always costs more than
// the extra reward.
import { computeSplit } from './split.js';
import { apportion } from './model.js';

/** "Flat 10% off + 20% cashback" -> { percent: 10, cashback: 20 } */
export function parseDineoutOffer(texts = []) {
  let percent = 0, cashback = 0;
  for (const t of texts) {
    const off = String(t).match(/flat\s*(\d{1,2})\s*%\s*off/i);
    const cb = String(t).match(/(\d{1,2})\s*%\s*cashback/i);
    if (off) percent = Math.max(percent, Number(off[1]));
    if (cb) cashback = Math.max(cashback, Number(cb[1]));
  }
  return { percent, cashback };
}

/** Demo stand-in for Dineout Pay pricing: billToPay after the restaurant's Dineout Pay discount. */
export function demoBillToPay(billPaise, percent) {
  const discount = Math.round((billPaise * (percent || 0)) / 100);
  return { billToPayPaise: billPaise - discount, discountPaise: discount };
}

/**
 * @param billTotalPaise  the restaurant's bill (what Dineout Pay is asked to settle)
 * @param billToPayPaise  what Swiggy charges after Dineout Pay offers
 * @returns per person: share of the bill, their share of the discount, and what they pay
 */
export function computeSettlement({ people, items, mode = 'items', taxRate = 0, billTotalPaise, billToPayPaise, adjustments = {} }) {
  if (!(billTotalPaise > 0)) throw new Error('Add the bill amount first');
  if (!(billToPayPaise >= 0) || billToPayPaise > billTotalPaise) throw new Error('Swiggy price must be between ₹0 and the bill');
  const split = computeSplit({ people, items, mode, billTotalPaise, taxRate, adjustments });
  const discountPaise = billTotalPaise - billToPayPaise;
  const weights = split.perPerson.map((p) => Math.max(0, p.totalPaise));
  const shares = apportion(discountPaise, weights.some((w) => w > 0) ? weights : weights.map(() => 1));
  const perPerson = split.perPerson.map((p, k) => ({ ...p, discountPaise: shares[k], payPaise: p.totalPaise - shares[k] }));
  // Nobody is ever asked to pay a negative amount.
  const neg = perPerson.find((p) => p.payPaise < 0);
  if (neg) throw new Error(`${neg.name}'s share would be below zero. Check the dish prices and the bill total`);
  return {
    ...split,
    billTotalPaise,
    billToPayPaise,
    discountPaise,
    perPerson,
    payTotalPaise: perPerson.reduce((t, p) => t + p.payPaise, 0),
  };
}
