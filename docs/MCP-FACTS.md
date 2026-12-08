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
