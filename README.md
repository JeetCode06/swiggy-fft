# Swiggy Group Dine

A group-dining layer on Swiggy Dineout for college students, built for Swiggy Food for Thought 2.0.

**The idea.** When 7 students eat out, one person books and pays, and the other 6 never touch Swiggy. Group Dine gets the whole table onto Swiggy:

1. **Verify.** Every member verifies a college email to join. Each occasion turns the table into verified Swiggy student users.
2. **Choose.** Everyone enters budget, diet (veg, egg, Jain, eats anything, non-veg only), cravings and dishes. A deterministic engine ranks restaurants that work for everyone and shows what each person could order. Live free tables and parking are shown for the top picks, so nobody phones around.
   Anyone can **like** a place or say **not for me** (that takes it off the list, with their name). Likes lift places up the ranking.
   When nothing fits, the app says the smallest change that would open a place ("If Bilal could go up to ₹190, Cafe Kallai works for everyone"). If someone changes their budget after the host has picked, the host is told why the pick no longer works.
   In live mode, restaurants show **Swiggy's own menu photos** (tap to page through them), so people can see what a place serves even when it has no dish list online.
3. **Book.** A Dineout reservation for the table (times already past, or under 30 minutes away, are never offered). Anyone can tap **I can't make it** until the bill is split; the host can **cancel the plan**, **nudge** someone who hasn't chosen (WhatsApp link) or **remove** them so the group isn't stuck. Opening the link on a new phone with the same college email signs you back in.
4. **Pay together.** After dinner the host enters the restaurant's bill once. Swiggy settles it in **one Dineout Pay payment**, and each verified member pays only their own share into it. Dishes set the proportions; the money is what Swiggy charges after the Dineout offer.
5. **Reward.** If someone can't pay (phone died), the host can **cover** their share. When everyone has paid, a **student group reward** (a % of what each person actually paid through Swiggy) comes back as Dine Cash. The group then moves to **history** (read-only summary, "Start a new group").
6. **Memory.** What each person ate is remembered, so the next time they verify they get "From your last dinner" suggestions, and groups that ate together before see where they went.

**Why a padded bill can't farm rewards.** The reward is a few percent of money that actually reached the restaurant through Swiggy. Inflating the bill means really paying the restaurant more, which always costs more than the extra reward. No photo checks are needed.

**What pulls users in** is the stacked discount (Dineout Pay offer plus the student group reward) and not paying for everyone. The split is the rail that gets every diner onto Swiggy, not the selling point. Re-checking when someone changes their budget is a small convenience.

## Run it (Windows, macOS or Linux; Node 20+)

```
npm install
npm start          # http://localhost:3000
npm test           # 58 tests
```

Fonts are bundled in `web/fonts`, so the demo works with no internet.

Open http://localhost:3000 on your laptop. For phones on the same Wi-Fi, open `http://<your-PC-IP>:3000` (run `ipconfig`; allow Node through the Windows firewall) and create the session from that address so the QR code carries it.

Demo script: start a group (verify with any `@nitc.ac.in` email; the demo shows the code), join from 3 or 4 phones or browser windows, set different budgets and diets, pick a place (note the live free tables), book, enter the bill total, then have everyone tap "Pay with UPI". The settlement and the student reward appear when the last person pays. Open "What this table brought Swiggy" as the host for the business view.

## What is real and what is simulated

| Part | Status |
|---|---|
| Group session, preferences, ranking engine, share calculation | Real logic, fully tested |
| Student verification | **Simulated.** College email + one-time code (shown on screen in the demo). Production would use Swiggy's own student verification; no MCP tool offers it |
| Dineout Pay settlement | **Simulated payments.** Pricing uses the restaurant's real listed Dineout offer ("Flat 10% off"). With `ALLOW_LIVE_CART=1`, the app asks Swiggy to price the bill via `create_cart(cartType: "DINEOUT", billAmount)`, which creates a cart only. No MCP tool completes a bill payment, so members' UPI payments are simulated |
| Free tables and parking | Real in live mode (`get_available_slots`, and `get_restaurant_details` amenities). Dineout doesn't publish wait times |
| Restaurants and menus (demo mode) | **Demo data**: 6 made-up restaurants with full menus |
| Restaurants and menus (live mode) | **Real.** The app finds Dineout restaurants near campus (`search_restaurants_dineout`), then looks each one up on Swiggy's Food server and uses its delivery menu (`search_restaurants` → `get_restaurant_menu`) for dish names, prices and veg flags. Caveats shown in the app: delivery prices can differ from dine-in, egg dishes count as non-veg, and Jain can't be checked. Restaurants with no delivery menu fall back to spend estimated from cost for two |
| Time slots (live mode) | Real (`get_available_slots`) |
| Table booking | Simulated by default. Live `book_table` needs `ALLOW_LIVE_BOOKING=1`, explicit confirm, free deals only, never retried |
| Student group reward / Dine Cash | **Proposal, simulated ledger.** No Dineout tool creates wallet credit. Real restaurants get a proposed 5% for 4+ verified students |

## Live Swiggy mode: real restaurants and menus

Why demo mode exists: real data needs a signed-in Swiggy account (phone + OTP). Only you can do that, on your machine. Demo mode also makes the video repeatable.


```
$env:SWIGGY_MODE="live"                 (cmd: set SWIGGY_MODE=live)
npm run probe -- beckbagan              # sign in, check the tool contract, and report restaurants, menu photos and dish lists for that area
npm start                               # click "Connect Swiggy", choose the area, start a group
```
Areas: `campus` (NIT Calicut, the default) and `beckbagan` (Beckbagan, Kolkata). The host picks one on the start screen in live mode; `$env:LIVE_LOCATION="beckbagan"` changes the default. Add more in `LOCATIONS` in `server/live.js` (a search point, a city point, and words that identify your saved Swiggy address there).
Auth is OAuth 2.1 + PKCE with dynamic client registration; tokens are stored in `.swiggy-auth.json` (git-ignored). `normaliseSearch` in `server/live.js` is defensive because the docs describe the search response loosely: run the probe and tighten it against `docs/live-samples/`.

What live mode shows:
- **Restaurants, ratings, Dineout offers and booking times** come straight from Swiggy Dineout, searched from the chosen area.
- **Menu photos** come from `get_restaurant_details` (the same photos the Dineout app shows).
- **Dish lists** are borrowed from the same restaurant's Swiggy delivery listing, as Swiggy shows it for **your saved address in that area** (matched by words like "Beckbagan", "Ballygunge" or "Kolkata" in the address). The host sees which address label is used; guests never do. If none of your saved addresses is in the area, there are no dish lists, but photos and estimated spend still work. Restaurants with no delivery menu show spend estimated from cost for two. Listings with neither are skipped.
- **Booking** is a demo unless you also set `ALLOW_LIVE_BOOKING=1`.

Swiggy caps calls **per user account** (HTTP 429; the size and duration aren't published, and signing in again doesn't reset it). The app spaces calls out (`SWIGGY_MIN_GAP_MS`, default 350), caches restaurant searches for 6 hours and details and menu photos for 24 hours on disk (`data/live-cache.json`, so restarts and test groups don't spend quota again), menus for 12 hours and times for 10 minutes. `npm run diagnose` shows whether a 429 is on your connection or your account. If Swiggy rate-limits part-way through, the app keeps the restaurants it already has and says the list is shorter than usual. If you still see 429, wait a minute.

To exercise live mode without signing in (replays responses recorded from the real servers):
```
$env:SWIGGY_MODE="live"; $env:SWIGGY_FAKE_SAMPLES="test/fixtures/live"; npm start
```

Optional: `ANTHROPIC_API_KEY` makes the free-text box use Claude for parsing (offline parser otherwise).

## Layout
- `src/shared/` solver, split, rewards, parser (pure, shared by tests)
- `src/data/fixtures.js` demo venues, offers, slots
- `src/mcp/contract.js` the exact Swiggy tool contract we rely on
- `server/` HTTP + SSE API, store, MCP adapter, OAuth
- `web/` single-page UI
- `docs/MCP-FACTS.md` verified facts + open questions
- `AGENTS.md` project brief for AI coding agents
