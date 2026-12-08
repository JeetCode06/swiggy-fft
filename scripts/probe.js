// Live contract check against the real Swiggy Dineout MCP server.
//   npm run probe
// Opens the sign-in URL (phone + OTP in your browser), dumps tools/list to docs/tools-live.json,
// compares it with src/mcp/contract.js, and saves one raw search response to docs/live-samples/
// so server/live.js normaliseSearch() can be tightened against the real shape.
import http from 'node:http';
import fs from 'node:fs';
import { Live, LOCATION } from '../server/live.js';
import { CONTRACT, checkTool } from '../src/mcp/contract.js';

const PORT = Number(process.env.PORT || 3000);
const live = new Live(PORT);

let r = await live.connect();
if (r.needsAuth) {
  console.log('\nOpen this URL, sign in with your Swiggy phone number and OTP:\n\n' + r.authUrl + '\n');
  const code = await new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, `http://localhost:${PORT}`);
      if (u.pathname === '/oauth/callback') {
        res.end('Signed in. You can close this tab and return to the terminal.');
        srv.close();
        resolve(u.searchParams.get('code'));
      } else res.end('waiting');
    }).listen(PORT);
  });
  r = await live.finishAuth(code);
}
console.log('Connected:', r.connected === true);

const tools = await live.listTools();
fs.mkdirSync('docs/live-samples', { recursive: true });
fs.writeFileSync('docs/tools-live.json', JSON.stringify(tools, null, 2));
console.log(`Dineout server exposes ${tools.length} tools: ${tools.map((t) => t.name).join(', ')}`);

let problems = [];
for (const name of Object.keys(CONTRACT.dineout)) problems.push(...checkTool('dineout', name, tools.find((t) => t.name === name)));
console.log(problems.length ? '\nCONTRACT MISMATCHES:\n- ' + problems.join('\n- ') : '\nContract OK: every tool and parameter this app sends exists in the live schema.');

try {
  const raw = await live.call('search_restaurants_dineout', { query: 'biryani', ...LOCATION, limit: 3 });
  fs.writeFileSync('docs/live-samples/search_restaurants_dineout.json', JSON.stringify(raw, null, 2));
  console.log('Saved a raw search response to docs/live-samples/search_restaurants_dineout.json');
} catch (e) {
  console.log('Search call failed:', e.message);
}
process.exit(problems.length ? 1 : 0);
