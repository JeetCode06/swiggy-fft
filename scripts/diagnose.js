// Why is Swiggy refusing us? Makes two single requests and prints only status codes and safe headers.
//   npm run diagnose
// Never prints your token or address. Makes no tool calls, so it can't make a rate limit worse.
import fs from 'node:fs';

const BASE = process.env.SWIGGY_MCP_BASE || 'https://mcp.swiggy.com';
const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'swiggy-group-dine-diagnose', version: '1' } } });
let token = null;
try { token = JSON.parse(fs.readFileSync('.swiggy-auth.json', 'utf8')).tokens?.access_token || null; } catch { /* not signed in */ }

const SAFE = /^(retry-after|x-ratelimit.*|ratelimit.*|server|via|cf-ray|cf-mitigated|x-cache|x-amz-cf-.*|x-request-id|content-type|www-authenticate|date|akamai.*|x-akamai.*)$/i;
async function attempt(label, auth) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/dineout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
      body,
    });
    const text = (await r.text()).replace(/\s+/g, ' ').slice(0, 300);
    console.log(`\n${label}: HTTP ${r.status} in ${Date.now() - t0} ms`);
    for (const [k, v] of r.headers) if (SAFE.test(k)) console.log(`  ${k}: ${k === 'www-authenticate' ? v.slice(0, 120) : v}`);
    console.log(`  body: ${text || '(empty)'}`);
    return r.status;
  } catch (e) {
    console.log(`\n${label}: network error: ${e.cause?.code || e.message}`);
    return null;
  }
}

console.log(`Node ${process.version}. Proxy settings: ${['HTTPS_PROXY', 'HTTP_PROXY'].filter((k) => process.env[k]).join(', ') || 'none'}`);
console.log(`Signed-in token saved: ${token ? 'yes' : 'no'}`);
const a = await attempt('1. Without sign-in (should be 401)', null);
await new Promise((r) => setTimeout(r, 1500));
const b = token ? await attempt('2. With your saved sign-in (should be 200)', token) : null;

console.log('\nWhat this means:');
if (a === 429) console.log('- Swiggy refuses even a request with no account attached, so the block is on your internet connection (IP), not your Swiggy account. Try a phone hotspot, or wait 15 to 30 minutes.');
else if (a === 401 && b === 429) console.log('- Your connection is fine, but your Swiggy sign-in is being rate-limited. Wait 15 to 30 minutes, or sign in again (delete .swiggy-auth.json, then npm run probe).');
else if (a === 401 && b === 200) console.log('- Both work right now, so the limit has cleared. Run the probe again.');
else if (a === 401 && b === 401) console.log('- Your saved sign-in has expired. Delete .swiggy-auth.json and run npm run probe to sign in again.');
else if (a === null) console.log("- Can't reach mcp.swiggy.com at all (network, firewall, VPN or proxy).");
else console.log('- Unusual result. Paste this whole output to Claude.');
