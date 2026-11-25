// lib/password-hashing.js — Cédric, 2026-09-04: "il faut que
// l'utilisateur entre son email et son mot de passe, pas uniquement
// une clé comme maintenant, c'est pas tres secure." A password is
// never stored as-is, only a salted PBKDF2-HMAC-SHA256 derivation of
// it — genuinely available via the standard Web Crypto API
// (`crypto.subtle`), which unlike `cloudflare:sockets` (see
// lib/email.js/lib/smtp-auth-encoding.js) is a real, portable Web
// Platform API present in the Workers runtime AND in plain Node —
// confirmed directly (`typeof globalThis.crypto.subtle`) before
// relying on it, rather than assumed. No injectable-function
// workaround needed here; this whole module is directly unit testable
// (scripts/verify-password-hashing.mjs).
//
// 2026-09-04, real production evidence: /set-password (and, by the
// same code path, /login) genuinely returned a real 500 the first
// time anyone actually tried to use it. Node's own crypto.subtle has
// no PBKDF2 iteration limit at all, so every test here passed cleanly
// in this project's own plain-Node harness — the failure only ever
// showed up in the real Workers runtime, verified against real
// evidence (github.com/cloudflare/workerd#1346, and Cloudflare's own
// forum confirming the same thing directly: "100,000 is the maximum
// number of supported iterations for PBKDF2... When the iterations
// are > 100,000, it throws a DOMException") rather than guessed at.
// 600,000 (OWASP's own current recommendation, what this constant
// used to be) genuinely exceeds that hard platform ceiling — this
// silently threw inside crypto.subtle.deriveBits() every single time,
// with nothing about the symptom (a bare 500) pointing at PBKDF2
// iterations as the real cause. 100,000 is therefore the real
// technical ceiling on this platform, not a security choice made
// freely — chaining multiple 100k-iteration stages to reach a higher
// effective work factor is possible (see e.g. the "titen-memory"
// project's own real approach: six serial 100k stages for 600k
// effective) but adds real complexity or a real bug surface for a
// marginal gain over a single 100k-iteration hash, which several
// other real Workers projects already treat as their own genuine
// ceiling too.

export const PBKDF2_ITERATIONS = 100000;
const SALT_BYTES = 16;
const DERIVED_KEY_BITS = 256;

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  return bytes;
}

async function deriveHex(password, saltBytes) {
  const passwordBytes = new TextEncoder().encode(password);
  const key = await crypto.subtle.importKey('raw', passwordBytes, 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    key,
    DERIVED_KEY_BITS
  );
  return bytesToHex(new Uint8Array(derived));
}

/**
 * Hashes a new password, generating a fresh random salt.
 * @param {string} password
 * @returns {Promise<{salt: string, hash: string}>} both hex-encoded, both meant to be stored on the user record
 */
export async function hashPassword(password) {
  const saltBytes = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const salt = bytesToHex(saltBytes);
  const hash = await deriveHex(password, saltBytes);
  return { salt, hash };
}

/**
 * Re-derives a hash from a candidate password against a stored salt,
 * and compares it to the stored hash in constant time — a plain `===`
 * on the two hex strings would short-circuit on the first differing
 * character, theoretically leaking timing information about how much
 * of a guessed password/hash was correct so far. Genuinely cheap to
 * do properly (both strings are always the same fixed length here —
 * 64 hex chars for a 256-bit digest — so there's no length-based
 * shortcut to guard against either).
 * @param {string} password - the candidate password to check
 * @param {string} storedSalt - hex, from hashPassword's own output
 * @param {string} storedHash - hex, from hashPassword's own output
 * @returns {Promise<boolean>}
 */
export async function verifyPassword(password, storedSalt, storedHash) {
  if (!storedSalt || !storedHash) return false;
  const candidateHash = await deriveHex(password, hexToBytes(storedSalt));
  if (candidateHash.length !== storedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < candidateHash.length; i++) {
    diff |= candidateHash.charCodeAt(i) ^ storedHash.charCodeAt(i);
  }
  return diff === 0;
}
