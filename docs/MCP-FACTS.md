# Swiggy MCP facts used by this project (verified from Builders Club docs, Dec 2026)

- Servers (Streamable HTTP): mcp.swiggy.com/food, /im, /dineout, /scenes. We use Dineout only.
- Auth: OAuth 2.1 + PKCE, dynamic client registration (`POST /auth/register`), `/auth/authorize`, `/auth/token`, scope `mcp:tools`. `http://localhost` redirect allowed. Tokens last 5 days; refresh rotates.
- Tools used: `search_restaurants_dineout`(query, latitude, longitude, ...), `get_restaurant_details`(restaurantId, latitude, longitude), `get_available_slots`(restaurantId, date, latitude, longitude), `book_table`(restaurantId, slotId, itemId, reservationTime, guestCount 1-20, latitude, longitude).
- `book_table` is not idempotent: never retry; confirm first. Cancellation only via app or phone (080-67466729).
- Dineout gives venue-level data and menu images only. No structured dishes. The slots call has no party-size parameter.
- Rate limits: no numeric caps published. Honor Retry-After on 429; backoff 500/1000/2000/4000 ms + jitter for reads; initialize servers sequentially; peak hours IST 12-14 and 19-22.
- Responses: read `structuredContent`, fall back to JSON envelope `{success,data,error}` in `content[0].text`; check `isError`.

## Open questions (not in the docs)
- Exact shape of search results (run `npm run probe`).
- Any way for a partner to publish group-size offers or credit Dine Cash.
- Any API to read a bill or payment confirmation (needed for real bill verification).
- Real GST/service-charge structure (we assume 5%).

## Food server, used for real menus (verified Dec 2026)
- `search_restaurants`: `query` required; location via `addressId` or `latitude`+`longitude`. `data.restaurants[]` = { id, name, areaName, cuisines[], avgRating, costForTwo, availabilityStatus ('OPEN'|'CLOSED'|'UNAVAILABLE'), ... }.
- `get_restaurant_menu`: `restaurantId` required, plus `addressId` or lat/lng; `page`, `pageSize` (max 8 categories). Up to 10 dishes per category. Items { id, name, price, isVeg, inStock, ... }. Nested categories have `subcategories[]`.
- **The docs don't say whether `price` is rupees or paise.** server/menus.js infers it from the median price. Check `docs/live-samples/menu-bridge.json` after `npm run probe`.
- There is no ID link between Dineout and Food restaurants. We match by name (generic words stripped) and prefer the same area. Wrong matches are possible, so check the samples.
- Dineout search returns `cuisine` (not `cuisines`), `locality`, `area`, `rating: { value, count }`, `costForTwo` (string), `offers[]`, `availableDeals[]`.

## Found by the live probe (9 Dec 2026). These override the docs above where they differ.
- `get_restaurant_menu` **requires `addressId`** and takes no lat/lng.
- `get_available_slots` returns its slots **only in the text content**. structuredContent has just { restaurantId, date, message, latitude, longitude }. Each date has one `slotId` + `itemId` pair (e.g. slotId=1, itemId="565298-1463597") that covers every time that day; the time goes in `reservationTime` (epoch seconds). Parsed by server/slots.js.
- Dineout search near NIT Calicut works for "restaurants", "cafe", "family restaurant", "fine dining" and "Calicut", but "biryani" and "Kozhikode" return 0. In practice results look city-wide. Many listings have an empty `costForTwo` and `cuisine`, and none showed `availableDeals`, even though slots with free reservations exist.
- `get_addresses` items carry { id, addressLine, phoneNumber, addressCategory, addressTag } and **no coordinates**. We pick the address whose text mentions the city.
- The menu bridge matched 1 of 8 restaurants on the first try (cafes often aren't on delivery), and that match was a false positive, now fixed. Expect real menus for only some venues; the rest fall back to an estimate from cost for two.
- `get_restaurant_details` returns `structuredContent.data.data.restaurant` with `costForTwo`, `cuisines`, `avgRating`, `timings`, `deals`, `amenities`, plus **`menuImages[{ imageUrl, label }]` and `menuImageGroups`**. These menu photos are what the app shows when a restaurant has no dish list online. Only https URLs are used, at most 12 per restaurant.
- Menu dish lists depend on a saved delivery address in the same city. With no saved address in the chosen area (e.g. an account with no Kozhikode address), the app shows photos and estimated spend only. `npm run probe -- beckbagan` reports how many restaurants in an area have a cost for two, photos and a dish list.

## Dineout Pay (bill payment), from docs/reference/dineout/create_cart
- `create_cart` with `cartType: "DINEOUT"` and `billAmount` (rupees), plus restaurantId, latitude, longitude, is "for bill payment". The response can include `bill.billToPay`. The docs don't name a tool that completes the bill payment, so payments are simulated here.
- The app calls it only when `ALLOW_LIVE_CART=1`, and never retries.

## Rate limits (seen in practice, December 2026)
- A busy day of testing (roughly 50 to 70 calls per group load before caching) got the account HTTP 429 on everything, including the `initialize` handshake. Unauthenticated requests still got 401, so the cap is per account, not per IP. Signing in again with the same account did not clear it; a different account worked straight away.
- The 429 came from CloudFront with an empty body and no `Retry-After`. The docs say per-user caps exist but don't publish them.
- With saved data, a second probe run or a new group costs only a handful of calls.
