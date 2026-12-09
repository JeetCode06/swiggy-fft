import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSlotsText } from '../server/slots.js';

// Trimmed from a real get_available_slots text response (restaurant 565298, Dec 2026).
const TEXT = `Found 322 slot(s) across 7 day(s). Availability per date:
  2026-12-10: Breakfast (11:30 AM–11:45 AM, 2 slots); Lunch (12:00 PM–04:45 PM, 20 slots)

Deal types: 7 date(s) with FREE reservations, 0 date(s) with PAID prebook deals (isFree=false).

Restaurant ID: 565298
Coordinates: latitude=11.3215, longitude=75.934

Booking params per date (slotId/itemId differ by date AND by deal):
  2026-12-10 [FREE]: slotId=1, itemId="565298-1463597"
  2026-12-11 [FREE]: slotId=1, itemId="565298-1463597"

Slots for 2026-12-10:
  Breakfast: 11:30 AM→1796882400, 11:45 AM→1796883300
  Dinner: 07:00 PM→1796909400, 07:15 PM→1796910300

Slots for 2026-12-11:
  Dinner: 07:00 PM→1796995800`;

test('parses times, dates and the booking ids from the text response', () => {
  const s = parseSlotsText(TEXT);
  assert.equal(s.length, 5);
  const first = s[0];
  assert.deepEqual([first.dateStr, first.displayTime, first.slotGroupName, first.reservationTime, first.slotId], ['2026-12-10', '11:30 AM', 'Breakfast', 1796882400, 1]);
  assert.equal(first.deals[0].itemId, '565298-1463597');
  assert.equal(first.deals[0].isFree, true);
  assert.equal(s.filter((x) => x.dateStr === '2026-12-11').length, 1);
  assert.equal(s[2].displayTime, '7:00 PM');
});

test('no bookable slots gives an empty list', () => {
  assert.deepEqual(parseSlotsText('No bookable slots for 2026-12-10. Do not retry this tool for the same date.'), []);
  assert.deepEqual(parseSlotsText(''), []);
});
