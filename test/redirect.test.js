import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The old address keeps working after a move: every page and link goes to the same path at the new one.
const PORT = 3191, B = `http://localhost:${PORT}`;
let proc;
before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-moved-'));
  proc = spawn(process.execPath, [path.resolve('server/index.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT), SWIGGY_MODE: '', REDIRECT_TO: 'https://swiggy-squads.example/' }, stdio: 'ignore' });
  for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/config'); return; } catch { await new Promise((r) => setTimeout(r, 100)); } }
});
after(() => proc.kill());

test('a moved site sends shared links to the same place at the new address', async () => {
  for (const p of ['/', '/s/abc123?x=1', '/join/abc123', '/api/sessions']) {
    const r = await fetch(B + p, { redirect: 'manual' });
    assert.equal(r.status, 307, p);
    assert.equal(r.headers.get('location'), 'https://swiggy-squads.example' + p);
  }
  const post = await fetch(B + '/api/sessions', { method: 'POST', redirect: 'manual', body: '{}' });
  assert.equal(post.status, 307, 'a form or API call keeps its method on the way over');
  assert.equal((await fetch(B + '/api/config')).status, 200, 'the health check still answers, so the host keeps the old site up');
});
