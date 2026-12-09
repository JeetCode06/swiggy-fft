// In-memory sessions with write-through JSON persistence (data/sessions.json, git-ignored).
// A prototype store: single process, no locking. Production would use a real database.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const FILE = path.join(process.cwd(), 'data', 'sessions.json');
const state = { sessions: {}, seenHashes: [], students: {}, history: [] };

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

// Verified students survive restarts, so nobody re-verifies mid-demo. Keyed by an opaque token.
export const putStudent = (tok, st) => { state.students[tok] = st; save(); };
export const getStudent = (tok) => state.students[tok] || null;

// Finished or cancelled groups. Members are stored by an email hash, never the email.
export const addHistory = (entry) => { state.history = state.history.filter((h) => h.id !== entry.id); state.history.push(entry); save(); };
export const historyFor = (key) => state.history.filter((h) => h.members.some((m) => m.key === key)).sort((a, b) => b.date - a.date);
export const allHistory = () => state.history;
