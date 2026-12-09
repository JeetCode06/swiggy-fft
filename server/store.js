// In-memory sessions with write-through JSON persistence (data/sessions.json, git-ignored).
// A prototype store: single process, no locking. Production would use a real database.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const FILE = path.join(process.cwd(), 'data', 'sessions.json');
const state = { sessions: {}, seenHashes: [] };

try {
  Object.assign(state, JSON.parse(fs.readFileSync(FILE, 'utf8')));
} catch {
  /* first run */
}

let timer = null;
export function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      fs.writeFileSync(FILE, JSON.stringify(state));
    } catch (e) {
      console.warn('could not persist sessions:', e.message);
    }
  }, 150);
}

export const rid = (n = 4) => crypto.randomBytes(n).toString('hex');
export const token = () => crypto.randomBytes(18).toString('base64url');

export const getSession = (id) => state.sessions[id] || null;
export const putSession = (s) => {
  state.sessions[s.id] = s;
  save();
  return s;
};
export const seenHashes = () => state.seenHashes;
export const rememberHash = (h) => {
  if (h && !state.seenHashes.includes(h)) state.seenHashes.push(h);
  save();
};
export const allSessions = () => Object.values(state.sessions);
