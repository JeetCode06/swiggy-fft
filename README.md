# Swiggy Group Dine

A group-dining layer on Swiggy Dineout for college students, built for Swiggy Food for Thought 2.0.

**The idea.** When 7 students eat out, one person books and pays, and the other 6 never touch Swiggy. Group Dine gets the whole table onto Swiggy:

1. **Verify.** Every member verifies a college email to join. Each occasion turns the table into verified Swiggy student users.
2. **Choose.** Everyone enters budget, diet (veg, egg, Jain, eats anything, non-veg only), cravings and dishes. A deterministic engine ranks restaurants that work for everyone and shows what each person could order. Live free tables and parking are shown for the top picks, so nobody phones around.
   Anyone can **like** a place or say **not for me** (that takes it off the list, with their name). Likes lift places up the ranking.
3. **Book.** A Dineout reservation for the table. Anyone can tap **I can't make it** until the bill is split; the host can **cancel the plan**.
4. **Pay together.** After dinner the host enters the restaurant's bill once. Swiggy settles it in **one Dineout Pay payment**, and each verified member pays only their own share into it. Dishes set the proportions; the money is what Swiggy charges after the Dineout offer.
5. **Reward.** When everyone has paid, a **student group reward** (a % of what each person actually paid through Swiggy) comes back as Dine Cash. The group then moves to **history** (read-only summary, "Start a new group").
6. **Memory.** What each person ate is remembered, so the next time they verify they get "From your last dinner" suggestions, and groups that ate together before see where they went.

**Why a padded bill can't farm rewards.** The reward is a few percent of money that actually reached the restaurant through Swiggy. Inflating the bill means really paying the restaurant more, which always costs more than the extra reward. No photo checks are needed.

**What pulls users in** is the stacked discount (Dineout Pay offer plus the student group reward) and not paying for everyone. The split is the rail that gets every diner onto Swiggy, not the selling point. Re-checking when someone changes their budget is a small convenience.

## Run it (Windows, macOS or Linux; Node 20+)

```
npm install
npm start          # http://localhost:3000
npm test           # 49 tests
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
set SWIGGY_MODE=live          (PowerShell: $env:SWIGGY_MODE="live")
npm run probe                 # sign in, dump tools/list, check our contract, save a sample search response
npm start                     # click "Connect Swiggy", then start a group: real restaurants and menus load automatically
```
Auth is OAuth 2.1 + PKCE with dynamic client registration; tokens are stored in `.swiggy-auth.json` (git-ignored). `normaliseSearch` in `server/live.js` is defensive because the docs describe the search response loosely: run the probe and tighten it against `docs/live-samples/`.

What live mode shows:
- **Restaurants, ratings, Dineout offers and booking times** come straight from Swiggy Dineout, searched from NIT Calicut's location.
- **Menus** are borrowed from the same restaurant's Swiggy delivery listing, as Swiggy shows it for **your saved address that mentions Kozhikode/Calicut/NIT**. The host sees which address label is used; guests never do. Restaurants with no delivery menu show spend estimated from cost for two. Listings with neither are skipped.
- **Booking** is a demo unless you also set `ALLOW_LIVE_BOOKING=1`.

Swiggy rate-limits bursts (HTTP 429). The app spaces calls out (`SWIGGY_MIN_GAP_MS`, default 350), retries with backoff, caches menus for 12 hours and times for 10 minutes. If you still see 429, wait a minute.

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
