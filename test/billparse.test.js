import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBillText } from '../src/shared/billparse.js';

// Text exactly as the OCR read a photographed bill.
const OCR = `MY PLACE RESTAURANT
Mavoor Road, Kozhikode
GSTIN 32ABCDE1234F1Z5
Bill No: 4521 Table: 7
Date: 11/12/2026 20:41
Item Qty Rate Amt
Chicken Biryani 2 260 520.00
paneer Butter Masala 1 240 240.00
Butter Naan       4   45 180.00
Fresh Lime Soda   3   80 240.00
Mineral water     2   30   60.00
Gulab Jamun       2   70 140.00
Sub Total             1380.00
CGST 2.5%               34.50
SGST 2.5%               34.50
Service Charge 5%       69.00
Grand Total           1518.00
Thank you! Visit again`;

test('a photographed bill becomes dishes, shared charges and a total', () => {
  const r = parseBillText(OCR);
  assert.deepEqual(r.lines.map((l) => [l.name, l.qty, l.pricePaise / 100, l.kind]), [
    ['Chicken Biryani', 2, 520, 'item'],
    ['Paneer Butter Masala', 1, 240, 'item'],
    ['Butter Naan', 4, 180, 'item'],
    ['Fresh Lime Soda', 3, 240, 'item'],
    ['Mineral water', 2, 60, 'shared'],
    ['Gulab Jamun', 2, 140, 'item'],
    ['CGST 2.5%', 1, 34.5, 'shared'],
    ['SGST 2.5%', 1, 34.5, 'shared'],
    ['Service Charge 5%', 1, 69, 'shared'],
  ]);
  assert.equal(r.printedTotalPaise, 151800);
  assert.equal(r.subtotalPaise, 138000);
  assert.deepEqual(r.warnings, [], 'lines add up to the printed total');
});

test('discounts, round off, capitals, rupee signs and serial numbers', () => {
  const r = parseBillText(`1. CHICKEN SHAWARMA ROLL  x2   ₹ 240.00\n2) Mojito 1 120 120\nDiscount 10%   -36.00\nRound Off  0.40\nNet Payable  324.40\nFSSAI 11223344556677`);
  assert.deepEqual(r.lines.map((l) => [l.name, l.qty, l.pricePaise]), [['Chicken Shawarma Roll', 2, 24000], ['Mojito', 1, 12000]]);
  assert.equal(r.adjustPaise, -3600 + 40);
  assert.equal(r.printedTotalPaise, 32440);
  assert.deepEqual(r.warnings, []);
});

test('a mismatch or an unreadable photo is reported, never guessed', () => {
  assert.match(parseBillText('Dosa 1 80 80\nTotal 500').warnings[0], /add up to ₹80.00 but the bill says ₹500.00/);
  assert.match(parseBillText('blurry nothing here').warnings[0], /Couldn't find any dishes/);
});
