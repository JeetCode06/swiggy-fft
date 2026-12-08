// Group reward logic and bill verification.
//
// PROPOSAL, NOT SOMETHING SWIGGY MCP EXPOSES: restaurant-funded group rewards credited as Dine
// Cash after everyone pays. Nothing in the Dineout tool catalogue creates wallet credit, so the
// prototype keeps its own ledger and labels it "simulated".

import { apportion } from './model.js';

export const REWARD_CAP_PER_PERSON_PAISE = 15000; // anti-abuse cap, Rs 150 (assumption)

/**
 * offer: { percent, minGuests, minSpendPaise }
 * Reward = percent of each person's OWN pre-tax food contribution, not an equal flat amount.
 */
export function computeRewards({ offer, split, guests }) {
  if (!offer) return { eligible: false, reason: 'This venue has no group offer', perPerson: [] };
  const subtotal = split.subtotalPaise;
  if (guests < offer.minGuests) {
    return { eligible: false, reason: `Needs at least ${offer.minGuests} guests (had ${guests})`, perPerson: [] };
  }
  if (subtotal < (offer.minSpendPaise || 0)) {
    return {
      eligible: false,
      reason: `Needs a minimum food spend of ₹${(offer.minSpendPaise / 100).toLocaleString('en-IN')} (bill was ₹${(subtotal / 100).toLocaleString('en-IN')})`,
      perPerson: [],
    };
  }
  const perPerson = split.perPerson.map((p) => {
    const raw = Math.floor((p.foodPaise * offer.percent) / 100);
    const capped = Math.min(raw, REWARD_CAP_PER_PERSON_PAISE);
    return { id: p.id, name: p.name, eligiblePaise: p.foodPaise, rewardPaise: capped, capped: capped < raw };
  });
  const totalPaise = perPerson.reduce((t, x) => t + x.rewardPaise, 0);
  return { eligible: true, percent: offer.percent, totalPaise, perPerson };
}

/**
 * Bill verification. In production the strong signal is paying the bill inside Dineout, or Dineout
 * sharing the bill. The prototype shows the checks a verification step would run on an uploaded
 * bill. Nothing here reads the image; `receiptHash` stands in for the image bytes.
 */
export function verifyBill({ claimedTotalPaise, itemsSubtotalPaise, taxRate = 0.05, booking, receipt, seenHashes = [], reservedAt, billedAt }) {
  const checks = [];
  const add = (id, label, pass, detail, severity = 'fail') => checks.push({ id, label, pass, detail, severity: pass ? 'ok' : severity });

  add('booking', 'Bill matches a booking made through Swiggy', !!booking?.orderId, booking?.orderId ? `Booking ${booking.orderId}` : 'No booking on record for this session');

  const expectedMax = Math.round(itemsSubtotalPaise * (1 + taxRate + 0.1)); // tax plus up to 10% service/other
  const expectedMin = Math.round(itemsSubtotalPaise * 0.8); // allow discounts
  const inRange = claimedTotalPaise >= expectedMin && claimedTotalPaise <= expectedMax;
  add('amount', 'Total is consistent with the listed items', inRange, inRange ? 'Within the expected range for items plus tax' : `Claimed ₹${claimedTotalPaise / 100} vs items ₹${itemsSubtotalPaise / 100} (expected ₹${expectedMin / 100} to ₹${expectedMax / 100})`);

  add('receipt', 'A bill image was uploaded', !!receipt?.hash, receipt?.hash ? `Image ${receipt.name || ''} received` : 'No bill image', 'fail');
  const dup = !!receipt?.hash && seenHashes.includes(receipt.hash);
  add('duplicate', 'Bill has not been used for another claim', !dup, dup ? 'This image was already submitted' : 'First time seen');

  let timingOk = true;
  let timingDetail = 'Timing not checked';
  if (reservedAt && billedAt) {
    const hours = (billedAt - reservedAt) / 3600000;
    timingOk = hours >= -1 && hours <= 6;
    timingDetail = timingOk ? 'Bill time is close to the reservation time' : `Bill is ${hours.toFixed(1)}h from the reservation`;
  }
  add('timing', 'Bill time matches the reservation', timingOk, timingDetail, 'warn');

  const fails = checks.filter((c) => c.severity === 'fail').length;
  const warns = checks.filter((c) => c.severity === 'warn').length;
  const result = fails > 0 ? 'rejected' : warns > 0 ? 'needs_review' : 'verified';
  return { result, checks, note: 'Simulated. Production should use in-app bill payment or Dineout bill data, not a user-entered total.' };
}

export { apportion };
