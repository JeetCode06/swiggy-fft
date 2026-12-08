# Swiggy Group Dine

A group-dining coordinator built on the Swiggy Dineout MCP, for Swiggy Food for Thought 2.0.

Host starts a session and shares a link/QR. Each friend enters a budget, diet (hard rules), cuisines/cravings (soft preferences) and optionally specific dishes. A deterministic solver ranks venues for the whole group, shows what each person could order and spend, and explains every compromise. If someone changes their budget, the **switch** banner says whether the chosen venue still works (and who changes dish) or a better one exists, without starting over. Then: table booking, bill split (shared dishes, weights, equal, adjustments, proportional tax), UPI pay links, bill verification, and group rewards.

## Run it (Windows, macOS or Linux; Node 20+)

```
npm install
npm start          # http://localhost:3000
npm test           # 26 tests
```

Open http://localhost:3000 on your laptop. For phones on the same Wi-Fi, open `http://<your-PC-IP>:3000` (run `ipconfig`; allow Node through the Windows firewall) and create the session from that address so the QR code carries it.

Demo script: create a session, join with 2-3 other browser windows (or phones), set different budgets/diets, pick a place, lower one budget to see the switch banner, book, enter the bill (use "Prefill" items, "Use sample bill"), pay, confirm, release rewards. "Reuse an old bill" shows duplicate-bill rejection; an inflated total is rejected too.

## What is real and what is simulated

| Part | Status |
|---|---|
| Group session, preferences, solver, switch, bill split, UPI pay link | Real logic, fully tested |
| Venue menus | **Demo data** (6 fictional venues). Dineout MCP returns venue-level data and menu images, not structured dishes |
| Live Dineout search/slots | Real MCP calls (`SWIGGY_MODE=live`), estimated spend from cost for two, diet fit unverified |
| Table booking | Simulated by default. Live `book_table` needs `ALLOW_LIVE_BOOKING=1`, explicit confirm, free deals only, never retried |
| Group offers (5% for 5+ guests etc.) | **Proposal.** Fixture data; not returned by any MCP tool |
| Bill verification | **Simulated** checks (booking, amount range, image present, duplicate, timing). Production: in-app bill payment or Dineout bill data |
| Rewards / Dine Cash | **Simulated ledger.** No Dineout tool creates wallet credit |
| Payments | Pay links only. Status is self-reported + host-confirmed. No pooled money |

## Live Swiggy mode (optional)

```
set SWIGGY_MODE=live          (PowerShell: $env:SWIGGY_MODE="live")
npm run probe                 # sign in, dump tools/list, check our contract, save a sample search response
npm start                     # then "Connect Swiggy" in the header
```
Auth is OAuth 2.1 + PKCE with dynamic client registration; tokens are stored in `.swiggy-auth.json` (git-ignored). `normaliseSearch` in `server/live.js` is defensive because the docs describe the search response loosely: run the probe and tighten it against `docs/live-samples/`.

Optional: `ANTHROPIC_API_KEY` makes the free-text box use Claude for parsing (offline parser otherwise).

## Layout
- `src/shared/` solver, split, rewards, parser (pure, shared by tests)
- `src/data/fixtures.js` demo venues, offers, slots
- `src/mcp/contract.js` the exact Swiggy tool contract we rely on
- `server/` HTTP + SSE API, store, MCP adapter, OAuth
- `web/` single-page UI
- `docs/MCP-FACTS.md` verified facts + open questions
- `AGENTS.md` project brief for AI coding agents
