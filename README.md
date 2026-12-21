# Swiggy Squads

A group-dining layer on Swiggy Dineout for college students, built for Swiggy Food for Thought 2.0.

**The idea.** When 7 students eat out, one person books and pays, and the other 6 never touch Swiggy. Swiggy Squads gets the whole table onto Swiggy:

**Guest:** open the link → verify college email → say what you can spend and eat → see the places that work for everyone → mark each "works for me" or "not for me" → after the meal, add the dishes you had (and who you shared them with) → see your share, worked out automatically → pay it through Swiggy.

**Host:** the same, plus: sets the **date, time and place** when creating the group, makes the **final pick** once everyone has chosen, books the table, and enters the total from the restaurant's bill to split it.

1. **Verify.** Every member verifies a college email to join. Each occasion turns the table into verified Swiggy student users. Nobody types a name: it comes from the email ("satrajit_b250485cs@nitc.ac.in" appears as Satrajit), with a Change link. Only a bare roll number asks for one. A second Anwesha gets her surname initial from her email ("Anwesha B"), or is asked for one.
2. **Plan.** The host picks a day (next 7 days), a time and where: near NIT Calicut or near where they are (browser location, rounded to ~1 km). Restaurants show whether a table is free at that time, and booking starts on the closest free time. The host can move the plan until the table is booked.
3. **Choose.** Everyone enters budget, diet (veg, egg, Jain, eats anything, non-veg only), cuisines, moods and dishes, picked from big searchable lists: about 75 Swiggy-style cuisines (choosing "South Indian" is happy at a "Kerala" place), about 30 moods (smoky, tangy, comfort, street food…) spotted from dish names, and several hundred dishes. A deterministic engine ranks restaurants that work for everyone and shows what each person could order. Budgets and diets are hard rules.
   Everyone marks places **works for me** or **not for me**. Votes are advice: they move places up or down and show who said what, but never hide a place. **The host makes the final pick** once everyone has chosen (and is asked to confirm if someone said no to it).
   When nothing fits, the app says the smallest change that would open a place ("If Bilal could go up to ₹190, Cafe Kallai works for everyone"). If someone changes their budget after the host has picked, the host is told why the pick no longer works.
   In live mode, restaurants show **Swiggy's own menu photos** (tap to page through them), so people can see what a place serves even when it has no dish list online.
4. **Book.** A Dineout reservation for the table (times already past, or under 30 minutes away, are never offered). Anyone can tap **I can't make it** until the bill is split; the host can **cancel the plan**, **nudge** someone who hasn't chosen (WhatsApp link) or **remove** them so the group isn't stuck. Opening the link on a new phone with the same college email signs you back in.
5. **After the meal, scan the bill.** The host takes a photo of the printed bill. The app reads it (offline OCR on the laptop running the server; or Claude, if `ANTHROPIC_API_KEY` is set, for crumpled or handwritten bills) and every line shows up for everyone: dishes with their quantities, and taxes, service charge and water. Swiggy's MCP has no bill-scanning tool, so this part is the app's own. The host can fix a misread line, add one the scan missed, or type the whole bill in.
   Everyone taps **Mine** on what they had. A shared dish gets several names and is split between them. Taxes, service and water are split evenly between everyone (anyone can tap "I didn't have this" on the water). Each person sees "Your part so far" update live, and taps **That's everything I had**.
6. **Pay together.** The host splits the bill (by what each had, or equally); the total defaults to the one printed on the bill. Discounts and round-offs are shared in proportion. Swiggy settles the restaurant in **one Dineout Pay payment**, and each member pays only their own share into it. Lines nobody claimed are flagged; splitting anyway shares them between everyone. Someone with nothing on the bill pays nothing (never a negative amount), and the host can **reopen** the bill until anyone pays, without losing anyone's taps.
7. **Reward.** If someone can't pay (phone died), the host can **cover** their share. Once you've paid, you see who's still due, with a **Remind** button (WhatsApp) for each. When everyone has paid, a **student group reward** (a % of what each person actually paid through Swiggy) comes back as Dine Cash.
   Each person then gets a **receipt**: what they paid, their part of the Dineout offer and the reward, what they had, and that the restaurant was paid once from everyone's own share. From there: **Plan the next one** (same group, the invite reminds you who came), **Share**, or **Your dinners**.
   **Your dinners** (`/history`) lists every dinner you were part of, with what you paid and saved, totals across all of them, and "Plan again with them". Past dinners open on any phone after verifying the same college email.
8. **Memory.** What each person ate is remembered, so the next time they verify they get "From your last dinner" suggestions, and groups that ate together before see where they went.

**Why a padded bill can't farm rewards.** The reward is a few percent of money that actually reached the restaurant through Swiggy. Inflating the bill means really paying the restaurant more, which always costs more than the extra reward. No photo checks are needed.

**What pulls users in** is the stacked discount (Dineout Pay offer plus the student group reward) and not paying for everyone. The split is the rail that gets every diner onto Swiggy, not the selling point. Re-checking when someone changes their budget is a small convenience.

## Run it (Windows, macOS or Linux; Node 20+)

```
npm install
npm start          # http://localhost:3000
npm test           # 108 tests
```

Fonts are bundled in `web/fonts`, so the demo works with no internet.

Open http://localhost:3000 on your laptop. For phones on the same Wi-Fi, open `http://<your-PC-IP>:3000` (run `ipconfig`; allow Node through the Windows firewall) and create the session from that address so the QR code carries it.

Demo script: start a group with a day and time (verify with any `@nitc.ac.in` email; the demo shows the code), join from 3 or 4 phones or browser windows, set different budgets and diets, have people tap "Works for me" / "Not for me", then the host picks (note "Table free at …") and books. After the meal, the host scans the bill (try `test/fixtures/bill.png`), everyone taps Mine on what they had, the host splits it, and everyone taps "Pay with UPI". The settlement and the student reward appear when the last person pays. Every receipt shows what the table brought Swiggy; the host's has **See the restaurant's side** (`/restaurant/<group id>`): the booking coming in, one payment through Swiggy, the student reward the restaurant funds, and its net payout, with no guest names or emails.

Bigger run: `node scripts/e2e-group.cjs http://localhost:3000 out/e2e-group` drives a host and 8 friends through the shared link in real browsers (a stale sign-in, a roll-number email, several dishes/cuisines/moods each, a budget nothing fits, votes, someone leaving and rejoining, the host removing someone who rejoins, a moved plan, times that suit, a photo that isn't a bill, the Wasabee bill with a hand's shadow across it, hand fixes, shared and "everyone" dishes, split to the paisa, a covered share, payment and the restaurant's view).

### Bill scanning

Every reading is checked against the bill's own arithmetic: dishes, tax and round off must come to the printed total (to the paisa when a round off is printed), CGST must equal SGST, and qty × rate must make the amount. Readers, in order, until one checks out:

1. **Gemini** (`GEMINI_API_KEY`, free tier from Google AI Studio) reads the colour photo. If its reading doesn't add up, it is asked once more and told by how much. The most robust option: shadows, glare, a dim room or a crumpled bill are no problem for it.
2. **Claude** (`ANTHROPIC_API_KEY`), the same way.
3. **Offline OCR** (Tesseract, no key needed) on two black-and-white copies the phone makes: a shadow-proof one (the light is evened out, so a hand's shadow disappears; the table around the bill is blanked) and a classic one, each read in two page layouts. With no vision model on the server, the **phone** runs it (a few seconds; the reader, ~15 MB, is served from this app and cached after the first time) and sends the text; the server makes the lines by the same rules. On Render's free CPU the same read takes over a minute, so the server only does it if the phone can't.

If nothing checks out, the closest reading comes back with plain warnings ("Check this bill before anyone pays") and the host fixes lines by hand; a photo with no dishes is refused with a reason. On deliberately wrecked photos (blur, glare, a very dark room, a colour cast, low resolution) offline OCR reads about two thirds exactly and has flagged every one it got wrong; Gemini is what makes it dependable. "No bill handy? Try a sample bill" scans a real one (`web/demo/sample-bill.jpg`, the customer's number blanked).

### Sign-in

Verification tokens are signed, so a phone stays signed in after the server restarts (Render's free plan restarts often). Set `STUDENT_SECRET` in production; without it the key comes from the Render service, or a file in `data/`. A phone whose sign-in has run out is told before anyone types a name, with the email filled in, and the name it used last time is remembered.

### Swiggy attribution

The app follows Swiggy's [brand guidelines](https://mcp.swiggy.com/builders/docs/operate/brand-guidelines): the official square logo (in `web/brand/`, taken from that page and left untouched) followed by the exact phrase. "Powered by Dineout" sits above the list of places, on each Dineout restaurant card, with the table times, with a real Dineout booking and with a bill priced by Dineout Pay. "Powered by Swiggy" sits beside dishes that came from a Swiggy Food menu. Demo restaurants, demo bookings and simulated payments never carry a badge, because that content isn't Swiggy's. Swiggy Squads is a prototype for Swiggy's Food for Thought challenge, not an official Swiggy app: it keeps its own logo, and the start page says so.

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
npm run probe                           # sign in, check the tool contract, report restaurants, menu photos and dish lists near NIT Calicut
npm start                               # click "Connect Swiggy", start a group: it reuses what the probe loaded
```
Restaurants are searched around NIT Calicut and in Kozhikode. Another area can be added in `LOCATIONS` in `server/live.js` (a search point, a city point, and words that identify a saved Swiggy address there); with more than one, the host gets a choice on the start screen.
Auth is OAuth 2.1 + PKCE with dynamic client registration; tokens are stored in `.swiggy-auth.json` (git-ignored). `normaliseSearch` in `server/live.js` is defensive because the docs describe the search response loosely: run the probe and tighten it against `docs/live-samples/`.

What live mode shows:
- **Restaurants, ratings, Dineout offers and booking times** come straight from Swiggy Dineout, searched from the chosen area.
- **Menu photos** come from `get_restaurant_details` (the same photos the Dineout app shows).
- **Dish lists** are borrowed from the same restaurant's Swiggy delivery listing, as Swiggy shows it for **your saved address in that area** (matched by words like "Kozhikode", "Calicut" or "NITC" in the address). The host sees which address label is used; guests never do. If none of your saved addresses is in the area, there are no dish lists, but photos and estimated spend still work. Restaurants with no delivery menu show spend estimated from cost for two. Listings with neither are skipped.
- **Booking** is a demo unless you also set `ALLOW_LIVE_BOOKING=1`.

**Staying under Swiggy's limit.** Swiggy caps calls **per user account** (HTTP 429). The size and duration aren't published, a block lasted hours in testing, and signing in again with the same account doesn't reset it. So:
- **Saved data.** Searches are kept 6 hours, restaurant details and menu photos 24 hours (`data/live-cache.json`), dish lists 24 hours (`data/menus.json`), booking times 10 minutes. Both files are git-ignored and shared by the app and the probe, and survive restarts. Once restaurants are loaded, a new group costs almost no calls; the server log prints how many each load used.
- **Own ceiling.** At most 150 Swiggy calls an hour (`SWIGGY_HOURLY_BUDGET`). Past that, browsing uses saved restaurants only; booking times and bookings still work.
- **Cool-down.** A real 429 gets one retry, then the app stops calling Swiggy for 20 minutes (`SWIGGY_COOLDOWN_MIN`), even across restarts, instead of retrying into the limit. Signing in with a different account clears it.
- **Pacing.** Calls go one at a time, at least 350 ms apart (`SWIGGY_MIN_GAP_MS`; the probe uses 900).
- `npm run diagnose` shows whether a 429 is on your connection or your account.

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
## Deploy (public link)

The site runs at https://swiggy-squads.onrender.com. Links to its earlier address still work: that service runs this same code with `REDIRECT_TO=https://swiggy-squads.onrender.com`, which sends every link to the same page at the new address.

`render.yaml` deploys a free Render web service from this GitHub repo: Render → **New → Blueprint** → pick the repo → **Apply**. It runs on the **real Swiggy data recorded on 9 Dec 2026** (`test/fixtures/live`: real restaurants near NIT Calicut, their menu photos, dish lists and table times, moved to the days you pick), and says so in the header. Bill scanning works there too (offline OCR on the server).

The recorded data has only a few real menus, so 18 **made-up demo restaurants** (`src/data/demo-catalog.js`) sit next to the real ones: every dish, cuisine, mood and diet in the picker has somewhere to go. Each one is marked "Demo restaurant" on its card, the source line counts them, and their tables book in simulation only. `DEMO_FILL=0` turns them off; `DEMO_FILL=1` turns them on outside recorded mode.

- Free services sleep after 15 minutes idle; the first visit after that takes about a minute.
- Groups and "Your dinners" live in the server's memory and a local file, so they reset when Render restarts or redeploys.
- Live Swiggy sign-in needs the site's address registered as a redirect URI with Swiggy (email builders@swiggy.in). Until then, use live mode on a laptop (above).
- `PUBLIC_DEPLOY=1` also means only the person running the site can connect Swiggy; visitors never see a sign-in button.

### Switching the public site to live Swiggy data

Once Swiggy confirms `https://swiggy-squads.onrender.com/oauth/callback` is registered:

1. In Render → swiggy-squads → **Environment**: delete `SWIGGY_FAKE_SAMPLES`, add `PUBLIC_URL` = `https://swiggy-squads.onrender.com` and `ADMIN_KEY` = a long random secret (12+ characters). Save; Render redeploys.
2. Open `https://swiggy-squads.onrender.com/oauth/start`, enter the admin key, and sign in to Swiggy with your phone and OTP.
3. The header now says "Swiggy connected". Bookings and carts stay simulated unless you also set `ALLOW_LIVE_BOOKING=1` / `ALLOW_LIVE_CART=1`.

The sign-in is kept in a file on the server, so after Render restarts or the service wakes from sleep, repeat step 2. To go back to recorded data, add `SWIGGY_FAKE_SAMPLES` = `test/fixtures/live` again.
- `PUBLIC_DEPLOY=1` turns on per-network limits for verification codes, new groups and bill scans.

Full browser check (needs Playwright): `node scripts/e2e.cjs https://your-site.onrender.com out/e2e` runs a host and four guests through every step and screenshots each screen.

