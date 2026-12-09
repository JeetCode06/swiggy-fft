// get_available_slots puts the slot list in its TEXT content, not structuredContent (live probe,
// 9 Dec 2026). structuredContent only carries { restaurantId, date, message, latitude, longitude }.
// The text has two parts we need:
//   Booking params per date (slotId/itemId differ by date AND by deal):
//     2026-12-10 [FREE]: slotId=1, itemId="565298-1463597"
//   Slots for 2026-12-10:
//     Lunch: 12:00 PM→1796884200, 12:15 PM→1796885100, ...
// One slotId/itemId pair covers a whole date; the chosen time goes in reservationTime.

export function parseSlotsText(text) {
  const t = String(text || '');
  const deals = {}; // date -> [{ free, slotId, itemId }]
  for (const m of t.matchAll(/(\d{4}-\d{2}-\d{2})\s*\[([^\]]+)\]\s*:\s*slotId=(\d+),\s*itemId="([^"]+)"/g)) {
    (deals[m[1]] ||= []).push({ free: /FREE/i.test(m[2]), slotId: Number(m[3]), itemId: m[4], label: m[2].trim() });
  }
  const out = [];
  const sections = t.split(/Slots for (\d{4}-\d{2}-\d{2}):/);
  for (let i = 1; i < sections.length; i += 2) {
    const date = sections[i];
    const body = sections[i + 1] || '';
    const dateDeals = deals[date] || [];
    const deal = dateDeals.find((d) => d.free) || dateDeals[0] || null;
    for (const line of body.split('\n')) {
      const g = line.match(/^\s*([A-Za-z ]+):\s*(.+)$/);
      if (!g) continue;
      for (const m of g[2].matchAll(/(\d{1,2}:\d{2}\s*[AP]M)\s*(?:→|->|=>)\s*(\d{9,})/gi)) {
        const displayTime = m[1].replace(/^0/, '').replace(/\s+/, ' ').toUpperCase();
        out.push({
          slotId: deal?.slotId ?? null,
          dateStr: date,
          displayTime,
          reservationTime: Number(m[2]),
          slotGroupName: g[1].trim(),
          availableInventory: deal ? 1 : 0,
          deals: deal ? [{ itemId: deal.itemId, slotId: deal.slotId, isFree: deal.free, title: deal.label }] : [],
          key: `${date}-${m[2]}`,
        });
      }
    }
  }
  return out;
}
