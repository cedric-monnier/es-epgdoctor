// lib/smtp-auth-encoding.js — a one-function module, deliberately
// separated out from lib/email.js so it can be unit tested directly
// (scripts/verify-smtp-auth-encoding.mjs) without ever needing to
// resolve the real `worker-mailer` package, which itself statically
// imports `cloudflare:sockets` — an API that only exists inside the
// real Workers runtime, never in the plain Node.js process this
// project's test suite runs under (`node scripts/verify-*.mjs`).
//
// Cédric, 2026-09-03, sharing the es-click2 project's own
// CONTEXT.md/src/index.ts as prior art ("on a deja fait ca sur ce
// projet click2"): worker-mailer encodes SMTP AUTH PLAIN with
// `btoa()`, which interprets its input string as Latin-1 (one JS
// UTF-16 code unit -> one byte), while SASL PLAIN (RFC 4616) requires
// UTF-8. A non-ASCII character in SMTP_USERNAME or SMTP_PASSWORD
// therefore gets encoded as one byte instead of the two-or-more real
// UTF-8 bytes it should be, producing a corrupted AUTH PLAIN payload
// — the SMTP server (Gandi, in es-click2's own case) responds 535
// (authentication failed), with nothing in the error message pointing
// at encoding as the real cause. This bug lives inside worker-mailer
// itself, not in either project's own code, so it would have hit
// epg-doctor's own alert email identically the first time
// SMTP_USERNAME or SMTP_PASSWORD ever contained an accented character
// — found and fixed here from that shared prior art, not
// rediscovered blind.

/**
 * Re-encodes a JS string into a "byte string" — one JS character per
 * real UTF-8 byte of the original — so that a subsequent `btoa()`
 * call (as worker-mailer's own AUTH PLAIN encoding does internally)
 * produces the correct Base64 encoding of the string's real UTF-8
 * bytes, rather than of its raw UTF-16 code units. Identity for a
 * purely-ASCII input (every ASCII character is already exactly one
 * UTF-8 byte); only genuinely changes anything for non-ASCII input.
 *
 * @param {string} s
 * @returns {string}
 */
export function toUtf8Bytes(s) {
  return String.fromCharCode(...new TextEncoder().encode(s));
}
