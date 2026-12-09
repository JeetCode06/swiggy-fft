// What this prototype calls on Swiggy MCP, as verified against the Builders Club docs
// (docs/MCP-FACTS.md). `scripts/probe.js` compares this against the live tools/list so a docs
// vs server mismatch is caught by the server, not discovered mid-demo.
//
// Only Dineout read tools are used by default. book_table is mutating and is gated (server/live.js).

export const SERVERS = { dineout: '/dineout', food: '/food', instamart: '/im', scenes: '/scenes' };

export const CONTRACT = {
  dineout: {
    search_restaurants_dineout: { behaviour: 'read-only', required: ['query', 'latitude', 'longitude'], optional: ['entityType', 'limit', 'filters', 'sortKey', 'offset'] },
    get_restaurant_details: { behaviour: 'read-only', required: ['restaurantId', 'latitude', 'longitude'], optional: [] },
    get_available_slots: { behaviour: 'read-only', required: ['restaurantId', 'date', 'latitude', 'longitude'], optional: [] },
    book_table: {
      behaviour: 'mutating',
      required: ['restaurantId', 'slotId', 'itemId', 'reservationTime', 'guestCount', 'latitude', 'longitude'],
      optional: ['paymentMethod', 'cartKey', 'intentApp', 'generateUPIQR'],
    },
    get_booking_status: { behaviour: 'read-only', required: null, optional: null }, // schema not yet read
  },
  // Food server: used only to borrow structured menus for Dineout venues (server/menus.js).
  food: {
    // Live schema (probe, 9 Dec 2026): get_restaurant_menu REQUIRES addressId; lat/lng is not accepted.
    search_restaurants: { behaviour: 'read-only', required: ['query'], optional: ['addressId', 'latitude', 'longitude', 'offset'] },
    get_restaurant_menu: { behaviour: 'read-only', required: ['restaurantId', 'addressId'], optional: ['page', 'pageSize'] },
    get_addresses: { behaviour: 'read-only', required: [], optional: ['page', 'pageSize', 'explicitAddressId', 'selectedAddressId', 'latitude', 'longitude'] },
    get_food_orders: { behaviour: 'read-only', required: ['addressId'], optional: ['activeOnly', 'orderCount'] },
  },
};

/** Argument builders. Pure, so they can be unit-tested against CONTRACT without a network. */
export const args = {
  searchDineout: ({ query, latitude, longitude, limit = 10 }) => ({ query, latitude, longitude, limit }),
  restaurantDetails: ({ restaurantId, latitude, longitude }) => ({ restaurantId, latitude, longitude }),
  availableSlots: ({ restaurantId, date, latitude, longitude }) => ({ restaurantId, date, latitude, longitude }),
  // guestCount is 1-20 per the book_table schema. Numbers must be numbers, not strings.
  bookTable: ({ restaurantId, slot, deal, guestCount, latitude, longitude }) => ({
    restaurantId,
    slotId: Number(deal.slotId ?? slot.slotId),
    itemId: String(deal.itemId),
    reservationTime: Number(slot.reservationTime),
    guestCount: Number(guestCount),
    latitude,
    longitude,
  }),
};

/** Compare a live inputSchema with the contract. Returns a list of problems (empty = ok). */
export function checkTool(server, name, liveTool) {
  const want = CONTRACT[server]?.[name];
  if (!want) return [`${name}: not in contract`];
  if (!liveTool) return [`${name}: missing from live tools/list`];
  const problems = [];
  const props = Object.keys(liveTool.inputSchema?.properties || {});
  const req = liveTool.inputSchema?.required || [];
  if (want.required) {
    for (const k of want.required) if (!props.includes(k)) problems.push(`${name}: live schema has no parameter "${k}"`);
    for (const k of req) if (!want.required.includes(k)) problems.push(`${name}: live schema now REQUIRES "${k}", which the contract does not send`);
  }
  return problems;
}
