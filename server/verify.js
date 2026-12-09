// Student verification (SIMULATED). Every member verifies a college email before joining, which is
// what turns a table of off-platform diners into verified Swiggy student users.
//
// Production would use Swiggy's own student verification. No Swiggy MCP tool offers it, so this
// prototype runs the same shape locally: college email -> one-time code -> verified. The code isn't
// emailed in the demo; it's returned to the screen and labelled as a demo code.
import crypto from 'node:crypto';

const DOMAINS = (process.env.STUDENT_DOMAINS || 'nitc.ac.in,ac.in,edu,edu.in').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
const NAMES = { 'nitc.ac.in': 'NIT Calicut', 'iitm.ac.in': 'IIT Madras', 'iiitk.ac.in': 'IIIT Kottayam', 'cusat.ac.in': 'CUSAT' };
const CODE_TTL = 10 * 60e3;
const challenges = new Map(); // id -> { emailHash, domain, code, exp, tries }
const tokens = new Map(); // studentToken -> { emailHash, domain, institution, masked, at }

const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 24);
const mask = (email) => { const [u, d] = email.split('@'); return `${u.slice(0, 2)}${'•'.repeat(Math.max(1, u.length - 2))}@${d}`; };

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
  challenges.set(id, { emailHash: hash(email.trim().toLowerCase()), masked: mask(email.trim().toLowerCase()), domain, code, exp: Date.now() + CODE_TTL, tries: 0 });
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
  const studentToken = crypto.randomBytes(18).toString('base64url');
  tokens.set(studentToken, { emailHash: c.emailHash, domain: c.domain, institution: institutionFor(c.domain), masked: c.masked, at: Date.now() });
  return { studentToken, institution: institutionFor(c.domain), masked: c.masked };
}

/** The verified student behind a token, or null. Tokens live for the server's lifetime (demo). */
export function studentFor(token) {
  return tokens.get(String(token || '')) || null;
}
