// Confirms the real fix for a genuine bug in worker-mailer itself:
// its own AUTH PLAIN encoding uses btoa(), which treats its input as
// Latin-1 rather than the UTF-8 that SASL PLAIN (RFC 4616) actually
// requires — a non-ASCII SMTP_USERNAME/SMTP_PASSWORD character would
// otherwise silently corrupt the auth payload and the SMTP server
// would reject it with a 535, with nothing pointing at encoding as
// the real cause.
//
// Cédric, 2026-09-03, sharing the es-click2 project as prior art
// ("on a deja fait ca sur ce projet click2") — this bug and its fix
// were already found and validated there (same worker-mailer
// dependency, same real SMTP need against Gandi), not rediscovered
// blind here.

import { toUtf8Bytes } from '../src/lib/smtp-auth-encoding.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// --- Test 1: a purely-ASCII string is genuinely unchanged (identity) ---
{
  const input = 'hello@example.com';
  check('a purely-ASCII string passes through toUtf8Bytes unchanged', toUtf8Bytes(input) === input);
}

// --- Test 2: the REAL point of this fix — btoa(toUtf8Bytes(s)) must
// genuinely match the correct UTF-8 Base64 encoding, verified against
// an independent reference (Node's own Buffer, using utf8 explicitly)
// rather than just checking the function runs without throwing ---
{
  const withAccents = 'mötdepàssé123';
  const reference = Buffer.from(withAccents, 'utf8').toString('base64');
  const actual = btoa(toUtf8Bytes(withAccents));
  check('btoa(toUtf8Bytes(s)) genuinely matches the correct real UTF-8 Base64 encoding for an accented password', actual === reference);

  // The real bug this fix prevents: btoa() applied DIRECTLY to the
  // raw string (worker-mailer's own behavior before this fix) is
  // genuinely WRONG for non-ASCII input — confirming the bug is real,
  // not just confirming the fix is a no-op that happened to match.
  let rawBtoaThrew = false;
  let rawBtoaResult = null;
  try {
    rawBtoaResult = btoa(withAccents);
  } catch {
    rawBtoaThrew = true;
  }
  check('the real underlying bug is genuinely reproduced here — plain btoa() on the raw string either throws or produces the wrong result, confirming this isn\u2019t a fix for a problem that never existed', rawBtoaThrew || rawBtoaResult !== reference);
}

// --- Test 3: a single accented character still round-trips through
// the reference comparison, not just a longer mixed string ---
{
  const single = 'é';
  const reference = Buffer.from(single, 'utf8').toString('base64');
  check('a single non-ASCII character genuinely encodes correctly too, not just longer strings', btoa(toUtf8Bytes(single)) === reference);
}

// --- Test 4: an empty string is handled without throwing ---
{
  check('an empty string genuinely doesn\u2019t throw', toUtf8Bytes('') === '');
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
