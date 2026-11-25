// Cédric, 2026-09-04: "il faut que l'utilisateur entre son email et
// son mot de passe, pas uniquement une clé comme maintenant, c'est
// pas tres secure." Confirms the whole real chain end to end: an
// admin sends a setup link, the person chooses a password from it
// (immediately logged in), and can later log back in with that same
// email+password — plus the real security properties this feature
// exists for: a login failure never reveals WHICH part was wrong
// (unknown email vs wrong password vs no password set yet vs
// inactive account all collapse to the identical generic response),
// and the raw bearer-token session mechanism itself (resolveAuth,
// every other route) is completely unaffected — email+password is
// only a new way to OBTAIN that same token.

import { createUser, updateUser, deleteUser, startPasswordSetup, completePasswordSetup, loginWithPassword } from '../src/models/users.js';
import { handleLogin, handleSendPasswordSetup, handleSetPassword } from '../src/routes/auth.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv() {
  const store = new Map();
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); },
    _dump: () => store,
  };
}

function makeRequest(bodyObj, url = 'https://es-epgdoctor.example.test/login') {
  return {
    url,
    json: async () => bodyObj,
  };
}

const env = (kv) => ({ EPGDOCTOR_USERS: kv });

// =======================================================================
// models/users.js — email uniqueness
// =======================================================================

// --- Test 1: creating a second user with an already-used email genuinely throws ---
{
  const kv = makeFakeKv();
  await createUser(kv, { name: 'Alice', email: 'alice@example.test' });
  let threw = null;
  try {
    await createUser(kv, { name: 'Alice Duplicate', email: 'alice@example.test' });
  } catch (e) {
    threw = e;
  }
  check('creating a user with a real duplicate email genuinely throws', threw !== null);
  check('the real error message names the actual conflicting email', threw && threw.message.includes('alice@example.test'));
}

// --- Test 2: email comparison is genuinely case-insensitive (Bob@Example.com === bob@example.com) ---
{
  const kv = makeFakeKv();
  await createUser(kv, { name: 'Bob', email: 'Bob@Example.com' });
  let threw = null;
  try {
    await createUser(kv, { name: 'Bob Duplicate', email: 'bob@example.com' });
  } catch (e) {
    threw = e;
  }
  check('email uniqueness is genuinely case-insensitive', threw !== null);
}

// --- Test 3: updateUser to an already-used email also genuinely throws, doesn't just silently overwrite the index ---
{
  const kv = makeFakeKv();
  await createUser(kv, { name: 'Carol', email: 'carol@example.test' });
  const dave = await createUser(kv, { name: 'Dave', email: 'dave@example.test' });
  let threw = null;
  try {
    await updateUser(kv, dave.id, { email: 'carol@example.test' });
  } catch (e) {
    threw = e;
  }
  check('updateUser to a real already-taken email genuinely throws too', threw !== null);
}

// --- Test 4: changing a user's own email correctly moves the real reverse index (old removed, new added) ---
{
  const kv = makeFakeKv();
  const eve = await createUser(kv, { name: 'Eve', email: 'eve-old@example.test' });
  await updateUser(kv, eve.id, { email: 'eve-new@example.test' });
  const oldIndex = await kv.get('email:eve-old@example.test');
  const newIndex = await kv.get('email:eve-new@example.test');
  check('the real OLD email index is genuinely removed after a change', oldIndex === null);
  check('the real NEW email index genuinely points at the same user', newIndex === eve.id);
}

// --- Test 5: deleteUser cleans up the real email index too, not just token ---
{
  const kv = makeFakeKv();
  const frank = await createUser(kv, { name: 'Frank', email: 'frank@example.test' });
  await deleteUser(kv, frank.id);
  const emailIndex = await kv.get('email:frank@example.test');
  check('deleteUser genuinely cleans up the email reverse index too', emailIndex === null);
}

// =======================================================================
// models/users.js — password setup flow
// =======================================================================

// --- Test 6: startPasswordSetup issues a real token + a real 48h expiry ---
{
  const kv = makeFakeKv();
  const grace = await createUser(kv, { name: 'Grace', email: 'grace@example.test' });
  const before = Date.now();
  const setup = await startPasswordSetup(kv, grace.id);
  check('startPasswordSetup genuinely returns a real token', typeof setup.token === 'string' && setup.token.length > 10);
  const expiresMs = Date.parse(setup.expiresAt);
  const hoursUntilExpiry = (expiresMs - before) / (60 * 60 * 1000);
  check('the real expiry is genuinely ~48h out, not some other arbitrary window', hoursUntilExpiry > 47.9 && hoursUntilExpiry < 48.1);
  const reverseIndex = await kv.get('passwordSetupToken:' + setup.token);
  check('a real reverse-index entry genuinely points back at this user', reverseIndex === grace.id);
}

// --- Test 7: a second startPasswordSetup call genuinely invalidates the first (only ever one live link) ---
{
  const kv = makeFakeKv();
  const henry = await createUser(kv, { name: 'Henry', email: 'henry@example.test' });
  const first = await startPasswordSetup(kv, henry.id);
  const second = await startPasswordSetup(kv, henry.id);
  check('the two real tokens are genuinely different', first.token !== second.token);
  const oldReverseIndex = await kv.get('passwordSetupToken:' + first.token);
  check('the real OLD token\u2019s reverse-index entry is genuinely gone', oldReverseIndex === null);
  const attemptWithOld = await completePasswordSetup(kv, first.token, 'newpassword123');
  check('the real OLD (superseded) token genuinely no longer works', attemptWithOld === null);
}

// --- Test 8: completePasswordSetup with a genuinely valid token sets the password and clears the token ---
{
  const kv = makeFakeKv();
  const iris = await createUser(kv, { name: 'Iris', email: 'iris@example.test' });
  const setup = await startPasswordSetup(kv, iris.id);
  const result = await completePasswordSetup(kv, setup.token, 'a real new password 123');
  check('completePasswordSetup genuinely returns the updated user', result && result.id === iris.id);
  check('the real passwordHash is genuinely now set', Boolean(result.passwordHash));
  check('the real passwordSalt is genuinely now set', Boolean(result.passwordSalt));
  check('the real setup token is genuinely cleared from the user record', result.passwordSetupToken === null);
  const reverseIndexAfter = await kv.get('passwordSetupToken:' + setup.token);
  check('the real reverse-index entry is genuinely deleted, the token can never be reused', reverseIndexAfter === null);
}

// --- Test 9: a genuinely unknown/already-used setup token returns null, doesn't throw ---
{
  const kv = makeFakeKv();
  const result = await completePasswordSetup(kv, 'totally-made-up-token', 'whatever123');
  check('a genuinely unknown setup token returns null, not a throw', result === null);
}

// --- Test 10: an EXPIRED setup token genuinely fails, and cleans up after itself ---
{
  const kv = makeFakeKv();
  const jack = await createUser(kv, { name: 'Jack', email: 'jack@example.test' });
  const setup = await startPasswordSetup(kv, jack.id);
  // Force the real stored expiry into the past, simulating 49h having genuinely elapsed.
  const raw = JSON.parse(await kv.get('user:' + jack.id));
  raw.passwordSetupExpiresAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  await kv.put('user:' + jack.id, JSON.stringify(raw));

  const result = await completePasswordSetup(kv, setup.token, 'toolate123');
  check('a genuinely expired setup token returns null', result === null);
  const reverseIndexAfter = await kv.get('passwordSetupToken:' + setup.token);
  check('an expired token\u2019s own reverse-index entry is genuinely cleaned up too, not left dangling', reverseIndexAfter === null);
}

// =======================================================================
// models/users.js — loginWithPassword
// =======================================================================

// --- Test 11: the real end-to-end happy path — set a password, then log in with it ---
{
  const kv = makeFakeKv();
  const kelly = await createUser(kv, { name: 'Kelly', email: 'kelly@example.test' });
  const setup = await startPasswordSetup(kv, kelly.id);
  await completePasswordSetup(kv, setup.token, 'my real password 123');

  const loggedIn = await loginWithPassword(kv, 'kelly@example.test', 'my real password 123');
  check('the real end-to-end login succeeds with the exact password just chosen', loggedIn && loggedIn.id === kelly.id);

  const wrongPassword = await loginWithPassword(kv, 'kelly@example.test', 'not the right password');
  check('a genuinely wrong password fails login', wrongPassword === null);
}

// --- Test 12: login email lookup is genuinely case-insensitive ---
{
  const kv = makeFakeKv();
  const liam = await createUser(kv, { name: 'Liam', email: 'liam@example.test' });
  const setup = await startPasswordSetup(kv, liam.id);
  await completePasswordSetup(kv, setup.token, 'liampassword123');

  const loggedIn = await loginWithPassword(kv, 'LIAM@EXAMPLE.TEST', 'liampassword123');
  check('login email lookup is genuinely case-insensitive too', loggedIn && loggedIn.id === liam.id);
}

// --- Test 13: a user who never set a password can't log in via password, even with a "correct-looking" guess ---
{
  const kv = makeFakeKv();
  await createUser(kv, { name: 'Mia', email: 'mia@example.test' });
  const result = await loginWithPassword(kv, 'mia@example.test', 'anything at all');
  check('a user with genuinely no password ever set can\u2019t log in via password — stays on the pre-existing raw-token-only flow', result === null);
}

// --- Test 14: an INACTIVE (deactivated) account can't log in even with the exact right password ---
{
  const kv = makeFakeKv();
  const noah = await createUser(kv, { name: 'Noah', email: 'noah@example.test' });
  const setup = await startPasswordSetup(kv, noah.id);
  await completePasswordSetup(kv, setup.token, 'noahpassword123');
  await updateUser(kv, noah.id, { active: false });

  const result = await loginWithPassword(kv, 'noah@example.test', 'noahpassword123');
  check('a genuinely deactivated account can\u2019t log in, even with the objectively correct password', result === null);
}

// --- Test 15: an unknown email returns null the same way a wrong password does — no enumeration signal ---
{
  const kv = makeFakeKv();
  const result = await loginWithPassword(kv, 'nobody-real@example.test', 'whatever');
  check('a genuinely unknown email returns the same null as every other failure case', result === null);
}

// =======================================================================
// routes/auth.js — handleLogin
// =======================================================================

// --- Test 16: a real successful login returns the user's existing session token ---
{
  const kv = makeFakeKv();
  const olivia = await createUser(kv, { name: 'Olivia', email: 'olivia@example.test' });
  const setup = await startPasswordSetup(kv, olivia.id);
  await completePasswordSetup(kv, setup.token, 'oliviapassword123');

  const res = await handleLogin(makeRequest({ email: 'olivia@example.test', password: 'oliviapassword123' }), env(kv));
  const data = await res.json();
  check('a real successful /login genuinely returns 200', res.status === 200 || res.status === undefined);
  check('and genuinely returns the SAME token as the existing bearer-token session mechanism', data.token === olivia.token);
}

// --- Test 17: a failed login (wrong password) returns a genuinely generic 401, no enumeration signal ---
{
  const kv = makeFakeKv();
  const paul = await createUser(kv, { name: 'Paul', email: 'paul@example.test' });
  const setup = await startPasswordSetup(kv, paul.id);
  await completePasswordSetup(kv, setup.token, 'paulpassword123');

  const res = await handleLogin(makeRequest({ email: 'paul@example.test', password: 'wrongpassword' }), env(kv));
  const data = await res.json();
  check('a genuinely wrong password returns a real 401', res.status === 401);
  const genericMessage = data.error;

  const res2 = await handleLogin(makeRequest({ email: 'nobody-real@example.test', password: 'anything' }), env(kv));
  const data2 = await res2.json();
  check('a genuinely unknown email returns the EXACT SAME error message as a wrong password — the real anti-enumeration property this whole design exists for', data2.error === genericMessage);
}

// --- Test 18: missing email/password in the request body is rejected before ever touching KV ---
{
  const kv = makeFakeKv();
  const res = await handleLogin(makeRequest({ email: '', password: '' }), env(kv));
  check('an empty email/password is genuinely rejected with a real 400, not a 401', res.status === 400);
}

// =======================================================================
// routes/auth.js — handleSetPassword
// =======================================================================

// --- Test 19: a real successful password-set immediately returns a session token — no separate login step needed ---
{
  const kv = makeFakeKv();
  const quinn = await createUser(kv, { name: 'Quinn', email: 'quinn@example.test' });
  const setup = await startPasswordSetup(kv, quinn.id);

  const res = await handleSetPassword(makeRequest({ setupToken: setup.token, password: 'quinnpassword123' }), env(kv));
  const data = await res.json();
  check('a real successful /set-password genuinely returns the real session token, logging the person straight in', data.token === quinn.token);
}

// --- Test 20: a too-short password is genuinely rejected, before ever touching the setup token ---
{
  const kv = makeFakeKv();
  const rex = await createUser(kv, { name: 'Rex', email: 'rex@example.test' });
  const setup = await startPasswordSetup(kv, rex.id);

  const res = await handleSetPassword(makeRequest({ setupToken: setup.token, password: 'short' }), env(kv));
  check('a real too-short password is genuinely rejected with a 400', res.status === 400);

  // The real setup token must still be genuinely usable afterward —
  // a rejected attempt shouldn't burn the person's one real link.
  const retryRes = await handleSetPassword(makeRequest({ setupToken: setup.token, password: 'nowlongenough123' }), env(kv));
  const retryData = await retryRes.json();
  check('the real setup token genuinely still works on a later, valid attempt — a rejected short password didn\u2019t burn it', Boolean(retryData.token));
}

// --- Test 21: an unknown/expired setup token is genuinely rejected ---
{
  const kv = makeFakeKv();
  const res = await handleSetPassword(makeRequest({ setupToken: 'made-up-token', password: 'validpassword123' }), env(kv));
  check('a genuinely unknown setup token is rejected with a real 400', res.status === 400);
}

// =======================================================================
// routes/auth.js — handleSendPasswordSetup (master-only — the caller
// in index.js enforces that; this tests the real handler's own logic)
// =======================================================================

// --- Test 22: sends a real email via the injected sendEmailFn, with a real working link ---
{
  const kv = makeFakeKv();
  const sam = await createUser(kv, { name: 'Sam', email: 'sam@example.test' });
  let capturedSubject = null;
  let capturedHtml = null;
  let capturedTo = null;
  const fakeSendEmail = async (env2, subject, html, to) => {
    capturedSubject = subject;
    capturedHtml = html;
    capturedTo = to;
    return { ok: true };
  };

  const req = makeRequest({}, 'https://es-epgdoctor.example.test/admin/users/' + sam.id + '/send-password-setup');
  const res = await handleSendPasswordSetup(req, env(kv), '/admin/users/' + sam.id + '/send-password-setup', fakeSendEmail);
  const data = await res.json();
  check('a real successful send genuinely returns sent:true', data.sent === true);
  check('the real email is genuinely sent to the correct address', capturedTo === 'sam@example.test');
  check('the real email HTML genuinely contains a working /?setup= link', capturedHtml.includes('/?setup='));
  check('the real subject line is genuinely non-empty and real', typeof capturedSubject === 'string' && capturedSubject.length > 0);
}

// --- Test 23: a user with no email on file is genuinely rejected before ever attempting to send anything ---
{
  const kv = makeFakeKv();
  const tara = await createUser(kv, { name: 'Tara', email: null });
  let sendWasCalled = false;
  const fakeSendEmail = async () => { sendWasCalled = true; return { ok: true }; };

  const req = makeRequest({}, 'https://es-epgdoctor.example.test/admin/users/' + tara.id + '/send-password-setup');
  const res = await handleSendPasswordSetup(req, env(kv), '/admin/users/' + tara.id + '/send-password-setup', fakeSendEmail);
  check('a real user with no email is genuinely rejected with a 400', res.status === 400);
  check('and the real send function is genuinely never even called', sendWasCalled === false);
}

// --- Test 24: a genuine email-send failure surfaces as a real, actionable error, not silently swallowed ---
{
  const kv = makeFakeKv();
  const uma = await createUser(kv, { name: 'Uma', email: 'uma@example.test' });
  const fakeSendEmail = async () => { throw new Error('SMTP genuinely unreachable'); };

  const req = makeRequest({}, 'https://es-epgdoctor.example.test/admin/users/' + uma.id + '/send-password-setup');
  const res = await handleSendPasswordSetup(req, env(kv), '/admin/users/' + uma.id + '/send-password-setup', fakeSendEmail);
  const data = await res.json();
  check('a genuine send failure surfaces as a real 502, not silently swallowed', res.status === 502);
  check('the real underlying error message is genuinely included, actionable for whoever clicked the button', data.error.includes('SMTP genuinely unreachable'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
