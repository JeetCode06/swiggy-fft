# Project brief (for AI coding agents)

Product: Swiggy Squads on Swiggy Dineout MCP. See README.md for behaviour and what is simulated.

## Rules
1. Never invent Swiggy tool names/params. Verify against https://mcp.swiggy.com/builders/docs/... (append `.md`). Contract lives in `src/mcp/contract.js`; `npm run probe` checks it against the live server.
2. Money is integer paise in split/rewards. Never float-sum rupees.
3. The solver is deterministic. LLMs may only parse free text and explain; never decide feasibility or prices.
4. `book_table` is non-idempotent: never retry, always require explicit confirmation, default off in live mode.
5. Be honest in the UI and docs about simulated parts (offers, rewards, verification, demo menus).
6. Hard constraints (budget, diet) are never traded off; soft preferences are reported as compromises.

## Workflow
Spec -> plan -> thin vertical slice -> `npm test` -> browser check -> review. Add a test with every behaviour change (`test/*.test.js`). UI flow check: see README demo script.

## Known gaps
Dineout has no structured menus: dish lists come from the Food server (address-bound), photos from get_restaurant_details; TAX_RATE 5% is an assumption; sessions are in-memory + JSON file (single process).
