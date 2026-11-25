// Confirms lib/password-hashing.js's real behavior directly — no
// mocking needed here, unlike lib/email.js's own worker-mailer
// dependency, since crypto.subtle (Web Crypto API) is genuinely
// available both in the real Workers runtime and in plain Node
// (confirmed directly, `typeof globalThis.crypto.subtle`, before
// relying on it — see this module's own top comment).
//
// Cédric, 2026-09-04: "il faut que l'utilisateur entre son email et
// son mot de passe, pas uniquement une clé comme maintenant, c'est
// pas tres secure."

import { hashPassword, verifyPassword, PBKDF2_ITERATIONS } from '../src/lib/password-hashing.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// --- Test 1: real shape of the output ---
{
  const { salt, hash } = await hashPassword('correct horse battery staple');
  check('salt is genuinely hex (32 chars = 16 real bytes)', /^[0-9a-f]{32}$/.test(salt));
  check('hash is genuinely hex (64 chars = 256 real bits)', /^[0-9a-f]{64}$/.test(hash));
}

// --- Test 2: the real point — round-trips correctly ---
{
  const { salt, hash } = await hashPassword('correct horse battery staple');
  check('the real correct password verifies true', await verifyPassword('correct horse battery staple', salt, hash));
  check('a genuinely wrong password verifies false', !(await verifyPassword('wrong password', salt, hash)));
}

// --- Test 3: two real hashes of the SAME password get DIFFERENT salts
// (and therefore different hashes) — confirms a real random salt is
// genuinely generated each time, not a fixed/reused one, which would
// make identical passwords produce identical hashes (a real, classic
// password-storage weakness a random salt exists specifically to
// prevent — two users choosing the same password should never be
// visible as such just by comparing stored hashes). ---
{
  const a = await hashPassword('same password');
  const b = await hashPassword('same password');
  check('two real hashes of the identical password get genuinely different salts', a.salt !== b.salt);
  check('and therefore genuinely different hashes too, even for the identical password', a.hash !== b.hash);
  // Both must still independently verify correctly despite differing —
  // confirms the difference is real random salting, not a genuine bug.
  check('both still verify correctly against their own real salt', await verifyPassword('same password', a.salt, a.hash) && await verifyPassword('same password', b.salt, b.hash));
}

// --- Test 4: case sensitivity — a real password is case-sensitive, no silent normalization ---
{
  const { salt, hash } = await hashPassword('CaseSensitive123');
  check('a genuinely different case of the same real password fails verification', !(await verifyPassword('casesensitive123', salt, hash)));
}

// --- Test 5: missing salt/hash handled gracefully, never throws ---
{
  let threw = false;
  let result = true;
  try {
    result = await verifyPassword('anything', null, null);
  } catch {
    threw = true;
  }
  check('missing salt/hash genuinely returns false, does not throw', !threw && result === false);
}

// --- Test 6: an empty password is still hashed/verified consistently
// (route-level validation, routes/auth.js's own MIN_PASSWORD_LENGTH,
// is what actually rejects a too-short password before it ever
// reaches this module — this module itself has no opinion on password
// strength, only on hashing whatever string it's given correctly). ---
{
  const { salt, hash } = await hashPassword('');
  check('an empty-string password is still genuinely hashed without throwing', typeof hash === 'string' && hash.length === 64);
  check('and verifies correctly against its own real hash', await verifyPassword('', salt, hash));
}

// --- Test 7: 2026-09-04, real production evidence — /set-password
// genuinely threw a bare, unexplained 500 the first time anyone
// tried it. Cloudflare Workers' own crypto.subtle implementation
// caps PBKDF2 at 100,000 iterations and throws past that (confirmed
// against real, current evidence — github.com/cloudflare/workerd#1346
// and Cloudflare's own forum — rather than assumed), while Node's own
// crypto.subtle has no such limit at all, so every check above this
// one passed cleanly here without ever catching it. This can't
// exercise the real Workers-only throw itself (this project's own
// plain-Node harness genuinely cannot reproduce it, same limitation
// already true of worker-mailer/cloudflare:sockets elsewhere in this
// project) — but it CAN guard against the exact regression that
// caused the real incident: someone raising this constant back
// toward OWASP's own recommended 600,000 without knowing why it's
// capped, shipping the identical failure a second time. ---
{
  check('PBKDF2_ITERATIONS genuinely stays at or under the real Cloudflare Workers ceiling (100,000) — raising this without knowing why reproduces a real production 500', PBKDF2_ITERATIONS <= 100000);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
