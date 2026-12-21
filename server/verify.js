// Student verification (SIMULATED). Every member verifies a college email before joining, which is
// what turns a table of off-platform diners into verified Swiggy student users.
//
// Production would use Swiggy's own student verification. No Swiggy MCP tool offers it, so this
// prototype runs the same shape locally: college email -> one-time code -> verified. The code isn't
// emailed in the demo; it's returned to the screen and labelled as a demo code.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getStudent } from './store.js';

// A verified student's token carries its own proof (signed), so it keeps working after the server restarts or
// Render's free plan wipes its disk. Set STUDENT_SECRET in production. Without it the demo derives a stable key
// from the service, or keeps a random one in data/ (fine locally, where data/ persists).
const SECRET = (() => {
  const env = process.env.STUDENT_SECRET || process.env.ADMIN_KEY || (process.env.RENDER_SERVICE_ID && `render:${process.env.RENDER_SERVICE_ID}`);
  if (env) return crypto.createHash('sha256').update('group-dine-student:' + env) // old name kept on purpose: changing it signs every phone out.digest();
  const file = path.join(process.cwd(), 'data', 'student-secret');
  try { return Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex'); } catch { /* first run */ }
  const k = crypto.randomBytes(32);
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, k.toString('hex')); } catch { /* read-only disk: tokens last until restart */ }
  return k;
})();
const TOKEN_DAYS = 180;
const sign = (body) => crypto.createHmac('sha256', SECRET).update(body).digest('base64url').slice(0, 32);
const issue = (st) => { const body = Buffer.from(JSON.stringify(st)).toString('base64url'); return `${body}.${sign(body)}`; };
function read(tok) {
  const [body, mac] = String(tok).split('.');
  if (!body || !mac || mac.length !== 32) return null;
  const want = sign(body);
  if (!crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(want))) return null;
  try {
    const st = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return st && st.emailHash && Date.now() - st.at < TOKEN_DAYS * 864e5 ? st : null;
  } catch { return null; }
}

const DOMAINS = (process.env.STUDENT_DOMAINS || 'nitc.ac.in,ac.in,edu,edu.in').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
const NAMES = { 'nitc.ac.in': 'NIT Calicut', 'iitm.ac.in': 'IIT Madras', 'iiitk.ac.in': 'IIIT Kottayam', 'cusat.ac.in': 'CUSAT' };
const CODE_TTL = 10 * 60e3;
const challenges = new Map(); // id -> { emailHash, domain, code, exp, tries }

const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 24);
const mask = (email) => { const [u, d] = email.split('@'); return `${u.slice(0, 2)}${'•'.repeat(Math.max(1, u.length - 2))}@${d}`; };

/**
 * A display name from the email's first part, so people don't have to type one.
 * NIT Calicut emails look like "satrajit_b250485cs@nitc.ac.in": the name, then the roll number.
 * "anwesha.dutta@x.edu" -> { first: "Anwesha", initial: "D" }. A bare roll number gives null.
 */
export function nameFromEmail(email) {
  const local = String(email || '').trim().toLowerCase().split('@')[0] || '';
  const words = local.split(/[._+\-]+/).filter((w) => /^[a-z]+$/.test(w)); // drop roll numbers and anything with digits
  const at = words.findIndex((w) => w.length >= 2);
  if (at < 0) return null;
  const cap = (w) => w[0].toUpperCase() + w.slice(1);
  return { first: cap(words[at]).slice(0, 24), initial: words[at + 1] ? words[at + 1][0].toUpperCase() : null };
}

export function institutionFor(domain) {
  return NAMES[domain] || domain;
}

/** Returns the matching student domain, or null. "b250485cs@nitc.ac.in" -> "nitc.ac.in". */
export function studentDomain(email) {
  const m = String(email || '').trim().toLowerCase().match(/^[a-z0-9._%+-]+@([a-z0-9.-]+\.[a-z]{2,})$/);
  if (!m) return null;
  const host = m[1];
  return DOMAINS.some((d) => host === d || host.endsWith('.' + d)) ? host : null;
}

export function startVerification(email) {
  const domain = studentDomain(email);
  if (!domain) {
    const e = new Error(/@/.test(String(email)) ? 'Use your college email (ending in .ac.in or .edu).' : 'Enter a valid college email.');
    e.status = 400;
    throw e;
  }
  const id = crypto.randomBytes(9).toString('base64url');
  const code = String(crypto.randomInt(100000, 1000000));
  challenges.set(id, { emailHash: hash(email.trim().toLowerCase()), masked: mask(email.trim().toLowerCase()), name: nameFromEmail(email), domain, code, exp: Date.now() + CODE_TTL, tries: 0 });
  return { challengeId: id, domain, institution: institutionFor(domain), demoCode: code };
}

export function confirmVerification(challengeId, code) {
  const c = challenges.get(String(challengeId || ''));
  const fail = (msg, status = 400) => { const e = new Error(msg); e.status = status; throw e; };
  if (!c) fail('That code has expired. Ask for a new one.');
  if (Date.now() > c.exp) { challenges.delete(challengeId); fail('That code has expired. Ask for a new one.'); }
  if (++c.tries > 5) { challenges.delete(challengeId); fail('Too many wrong codes. Ask for a new one.', 429); }
  if (String(code || '').trim() !== c.code) fail('That code is not right. Check it and try again.');
  challenges.delete(challengeId);
  const st = { emailHash: c.emailHash, domain: c.domain, institution: institutionFor(c.domain), masked: c.masked, name: c.name, at: Date.now() };
  const studentToken = issue(st);
  return { studentToken, institution: institutionFor(c.domain), masked: c.masked, name: c.name?.first || null };
}

/** The verified student behind a token, or null. Signed tokens check themselves; older ones live in data/sessions.json. */
export function studentFor(token) {
  const t = String(token || '');
  return (t.includes('.') && read(t)) || getStudent(t);
}
