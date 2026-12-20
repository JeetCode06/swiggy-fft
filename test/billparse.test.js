import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBillText, fromStructured, billLine } from '../src/shared/billparse.js';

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
    ['CGST 2.5%', 1, 34.5, 'tax'],
    ['SGST 2.5%', 1, 34.5, 'tax'],
    ['Service Charge 5%', 1, 69, 'tax'],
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

// Real OCR output from a phone photo of a thermal bill in a black folder, half in shadow
// (stray marks from the folder edge at both ends of lines; GST printed but already in the price).
const BROAST = `4
.          ee ar WF or SS ME SALA SAG =
PO  rr.                            .
f               BROAST              |
:      Restaurant NIT, KATTANGAL, MOB: §B
N      8593836663, 8592836663, GSTIN: JE:
:             32ABRPU4549G12Z7           E
BN Name:                                           E
Bl Dote: 23/05/26 Dine In: TABLE 9 [E°
il 22:49                                   3
£4 Cashier: Sanal     Biii No.: 84033      B®
2    Assign to: Sanal                      EF
)      Item              Qty. Price Amount E
Peri Peri Mandi 1 220 220.00 f&.
(Qtr)                                   “3
. 4 Sub           E
Total Qty: 1 Total   220.00
CGCST@2.5 2.5%     5.24
SGST@2.5 2.5%     5.24
Grand Total ¥220.00
THANK, YOU VIST AGAIN`;

test('a real shadowed photo: edge marks ignored, wrapped "(Qtr)" joined, included GST not added again', () => {
  const r = parseBillText(BROAST);
  assert.deepEqual(r.lines.map((l) => [l.name, l.qty, l.pricePaise / 100, l.kind]), [['Peri Peri Mandi (Qtr)', 1, 220, 'item']]);
  assert.equal(r.printedTotalPaise, 22000);
  assert.deepEqual(r.warnings, []);
  assert.match(r.notes[0], /included/);
});

// OCR of a long bill photographed tilted on a dark folder: names wrap onto a second line.
const FOLDER = `HUG A MUG
Mavoor Road, Kozhikode
GSTIN: 32AAFCM1234K1Z9
Bill No: 2231   Table: 4
Date: 11/12/26 20:41
Item           Qty Rate    Amt
Alfaham Mandi    1 320   320.00
Chicken 65       2 180   360.00
Kerala Parotta   6   20   120.00
Mint Mojito      2 110   220.00
Mineral water    2   30    60.00
Kunafa           1 150   150.00
Sub Total                1230.00
CGST 2.5%                  30.75
SGST 2.5%                  30.75
Service Chg 5%             61.50
Grand Total           Rs. 1353.00

Thank you! Visit again`;

test('a tilted long bill: every dish, water shared, charges by what each had, adds up to the total', () => {
  const r = parseBillText(FOLDER);
  assert.deepEqual(r.lines.map((l) => [l.name, l.qty, l.pricePaise / 100, l.kind]), [
    ['Alfaham Mandi', 1, 320, 'item'], ['Chicken 65', 2, 360, 'item'], ['Kerala Parotta', 6, 120, 'item'], ['Mint Mojito', 2, 220, 'item'],
    ['Mineral water', 2, 60, 'shared'], ['Kunafa', 1, 150, 'item'], ['CGST 2.5%', 1, 30.75, 'tax'], ['SGST 2.5%', 1, 30.75, 'tax'], ['Service Chg 5%', 1, 61.5, 'tax'],
  ]);
  assert.equal(r.printedTotalPaise, 135300);
  assert.deepEqual(r.warnings, []);
});

test('edge cases: wrapped names, serial numbers, codes and stray digits', () => {
  const r = parseBillText(['1 Paneer Butter    1   240   240.00', 'Masala', '7 Up              2    20    40.00', '32ABRPU4549G1Z7', 'Name:                         4', 'Tea                2    10    20', 'Grand Total            300.00'].join('\n'));
  assert.deepEqual(r.lines.map((l) => [l.name, l.qty, l.pricePaise / 100]), [['Paneer Butter Masala', 1, 240], ['7 Up', 2, 40], ['Tea', 2, 20]]);
});

// OCR of a bill photographed on top of a printed menu, after the layout pass kept only the bill's blocks.
const ZAATAR_OCR = `Zaatar Restaurant
1414 Dinbai House
Customs Road
Kozhikode
GSTIN:32AADFZ0276A1ZN
FSSAIL:11322011000226
Name:
————
Date: 21/11/26     Dine In: 17
21:36
Cashier: kakkai    Bill No.: 24057
Assign to: kakkai
Ne.Item             Qty. Price Amount
1 Waves Of Zaatar     1 1990.00 1990.00
Platter
2 Bone Marrow        1 590.00   590.00
3 Creamy Butter Garlic 1 570.00 570.00
Prawns
4 Packaged Drinking     1   20.00    20.00
Water
5 Choco Gravity        1 160.00   160.00
6 Tender Pudding        1 120.00    120.00
.     Sub
Total Qly: 6   Total  3450.00
SGST 2.5%    85.7%
CGST 2.5%    85.7%
———————————— A
Round off          +0.50
Grand Total £3622.00
-
#We Serve Happiness..
on HEE SE
—
—`;

test('a bill on a menu: six dishes, water shared, "85.7%" read as 85.75, round-off, adds up to 3622', () => {
  const r = parseBillText(ZAATAR_OCR);
  assert.deepEqual(r.lines.map((l) => [l.name, l.pricePaise / 100, l.kind]), [
    ['Waves Of Zaatar Platter', 1990, 'item'], ['Bone Marrow', 590, 'item'], ['Creamy Butter Garlic Prawns', 570, 'item'], ['Packaged Drinking Water', 20, 'shared'],
    ['Choco Gravity', 160, 'item'], ['Tender Pudding', 120, 'item'], ['SGST 2.5%', 85.75, 'tax'], ['CGST 2.5%', 85.75, 'tax'],
  ]);
  assert.equal(r.adjustPaise, 50);
  assert.equal(r.printedTotalPaise, 362200);
  assert.deepEqual(r.warnings, []);
});

test('totals, subtotals and payments are never read as dishes, however the bill words them', () => {
  const bill = (last) => parseBillText(`Chicken Biryani  1  260.00  260.00\nButter Naan  2  40.00  80.00\n${last}`);
  for (const w of ['Total', 'Grand Tota1', 'T0TAL', 'Bill Total', 'BILL TOTAL', 'Net', 'NET :', 'Nett Amount', 'Final Amount', 'Final Total', 'Amount', 'Rounded Total', 'Gr. Total', 'G.Total', 'Order Total', 'Total (Incl. Taxes)', 'Total incl GST', 'Total Payable', 'Grand Total (INR)']) {
    const r = bill(`${w}     340.00`);
    assert.deepEqual(r.lines.map((l) => l.name), ['Chicken Biryani', 'Butter Naan'], w);
    assert.equal(r.printedTotalPaise, 34000, `${w} is the printed total`);
  }
  for (const w of ['Taxable Amount', 'Taxable Value', 'Sub Total', 'Item Total']) {
    const r = bill(`${w}     340.00`);
    assert.equal(r.lines.length, 2, w);
    assert.equal(r.subtotalPaise, 34000, `${w} is the subtotal`);
  }
  const paid = bill('CGST 2.5%  8.50\nSGST 2.5%  8.50\nGrand Total  357.00\nCash  500.00\nChange  143.00\nAmount Paid  357.00\nBalance  0.00\nUPI  357.00\nAmount in words 357');
  assert.deepEqual(paid.lines.map((l) => l.name), ['Chicken Biryani', 'Butter Naan', 'CGST 2.5%', 'SGST 2.5%']);
  assert.equal(paid.printedTotalPaise, 35700, 'cash handed over is not the total');
  assert.deepEqual(paid.warnings, []);
});

test('dishes that share a word with bill words stay dishes', () => {
  for (const d of ['Curd Rice', 'Grand Thali', 'Total Veg Pizza', 'Value Meal', 'Sub Sandwich', 'Food Platter', 'Pav Bhaji', 'Change Masala']) assert.equal(billLine(d), null, d);
  const r = parseBillText('Curd Rice  1  90.00  90.00\nSub Sandwich  1  150.00  150.00\nGrand Thali  1  240.00  240.00\nTotal  480.00');
  assert.equal(r.lines.length, 3);
});

test('"Total Tax" counts once: as the tax when it is the only tax line, ignored next to CGST and SGST', () => {
  const only = parseBillText('Chicken Biryani  1  260.00  260.00\nButter Naan  2  40.00  80.00\nTotal Tax  17.00\nGrand Total  357.00');
  assert.deepEqual(only.lines.map((l) => [l.name, l.kind, l.pricePaise]).slice(2), [['Tax', 'tax', 1700]]);
  assert.deepEqual(only.warnings, []);
  const both = parseBillText('Chicken Biryani  1  260.00  260.00\nButter Naan  2  40.00  80.00\nCGST 2.5%  8.50\nSGST 2.5%  8.50\nTotal Tax  17.00\nGrand Total  357.00');
  assert.equal(both.lines.length, 4);
  assert.deepEqual(both.warnings, []);
});

test('a total or subtotal under a label OCR mangled is left out when the sums prove it', () => {
  const sub = parseBillText('Chicken Biryani  1  260.00  260.00\nButter Naan  2  40.00  80.00\nXyzzq  340.00\nCGST 2.5%  8.50\nSGST 2.5%  8.50\nGrand Total  357.00');
  assert.deepEqual(sub.lines.map((l) => l.name), ['Chicken Biryani', 'Butter Naan', 'CGST 2.5%', 'SGST 2.5%']);
  assert.equal(sub.subtotalPaise, 34000);
  const tot = parseBillText('Chicken Biryani  1  260.00  260.00\nButter Naan  2  40.00  80.00\nCGST 2.5%  8.50\nSGST 2.5%  8.50\nGrnd Tl  357.00');
  assert.equal(tot.lines.length, 4);
  assert.equal(tot.printedTotalPaise, 35700);
  assert.match(tot.notes.join(' '), /Grnd Tl" is the bill's total/);
  // A platter that happens to cost what two other dishes do is still a dish.
  assert.equal(parseBillText('Chicken Biryani  1  260.00  260.00\nButter Naan  2  40.00  80.00\nFamily Platter  1  340.00  340.00').lines.length, 3);
  assert.equal(parseBillText('Chicken Biryani  1  260.00  260.00\nButter Naan  2  40.00  80.00\nFamily Platter  1  340.00  340.00\nGrand Total  680.00').lines.length, 3);
});

test('a vision model that lists totals as items or charges is corrected', () => {
  const r = fromStructured({ items: [{ name: 'Chicken Biryani', qty: 1, amount: 260 }, { name: 'Butter Naan', qty: 2, amount: 80 }, { name: 'Sub Total', amount: 340 }, { name: 'Tolal', amount: 357 }], charges: [{ name: 'CGST 2.5%', amount: 8.5 }, { name: 'SGST 2.5%', amount: 8.5 }, { name: 'Total Tax', amount: 17 }, { name: 'Net Amount', amount: 357 }, { name: 'Cash', amount: 500 }], total: 0 });
  assert.deepEqual(r.lines.map((l) => l.name), ['Chicken Biryani', 'Butter Naan', 'CGST 2.5%', 'SGST 2.5%']);
  assert.equal(r.printedTotalPaise, 35700);
  assert.equal(r.subtotalPaise, 34000);
  assert.deepEqual(r.warnings, []);
});
