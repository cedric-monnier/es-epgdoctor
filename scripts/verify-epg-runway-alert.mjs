// Confirms checkEpgRunwayAndAlert()'s real behavior in isolation
// (mocked KV + D1 + a fake sendEmailFn injected directly), without
// needing a live network round trip for each case — same harness
// shape as verify-refresh-all-channels.mjs.
//
// A fake sendEmailFn is injected directly as the function's own
// second argument rather than mocking globalThis.fetch — the real
// lib/email.js (as of the SMTP rewrite, Cédric 2026-09-03: "non ca
// n'a pas de sens d'utiliser resend.com j'ai mon serveur d'emailing")
// statically imports `worker-mailer`, which needs the
// `cloudflare:sockets` runtime API that only exists in a real
// Workers runtime — not this project's own plain-Node test harness.
// checkEpgRunwayAndAlert's own dynamic import of lib/email.js only
// happens when no sendEmailFn is passed (see that function's own
// comment) — every test below always passes one, so the real
// worker-mailer/cloudflare:sockets path is never touched here at
// all. The real SMTP transport itself can only genuinely be verified
// by a real deployment, not this harness — same category of
// limitation already accepted elsewhere in this project for anything
// that needs a real browser or a real Workers runtime to behave
// correctly.
//
// Cédric, 2026-09-03: "je voudrais pouvoir etre alerté quand une EPG
// à moins d'une journée de data dans le futur." The real point being
// tested throughout: alert on STATE TRANSITIONS, not on every single
// hourly cron pass a channel happens to still be under the threshold
// — an hourly email for a channel that's been low for days would
// train Cédric to ignore the inbox, defeating the point.

import { checkEpgRunwayAndAlert, EPG_RUNWAY_ALERT_HOURS } from '../src/lib/epg-runway-alert.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv(sources, initialState, users) {
  const store = new Map();
  store.set('sources:index', JSON.stringify(sources.map((s) => s.id)));
  for (const s of sources) store.set(`source:${s.id}`, JSON.stringify(s));
  if (initialState) store.set('epg_runway_alert_state', JSON.stringify(initialState));
  if (users) {
    store.set('users:index', JSON.stringify(users.map((u) => u.id)));
    for (const u of users) store.set(`user:${u.id}`, JSON.stringify(u));
  }
  return {
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, value) {
      store.set(key, value);
    },
    async delete(key) {
      store.delete(key);
    },
    _dump: () => store,
  };
}

// Mirrors getLatestEpgDatesBatch's own real shape: { channel_id: max(end_at) | undefined }
function makeFakeD1(latestByChannelId) {
  return {
    prepare() {
      return {
        bind(...ids) {
          return {
            async all() {
              const results = ids.filter((id) => latestByChannelId[id] != null).map((id) => ({ channel_id: id, latest: latestByChannelId[id] }));
              return { results };
            },
          };
        },
      };
    },
  };
}

function makeSource(id, name, channelId) {
  return { id, name, channelId, url: 'http://fake.test/' + id + '.xml', provider: null, logoUrl: null, createdAt: '', lastCheckedAt: '' };
}

function makeUser(id, opts = {}) {
  return {
    id,
    name: opts.name || id,
    email: opts.email !== undefined ? opts.email : id + '@example.test',
    token: 'tok_' + id,
    active: opts.active !== undefined ? opts.active : true,
    createdAt: '',
    lastUsedAt: null,
    channelIds: opts.channelIds !== undefined ? opts.channelIds : null,
    canAddChannels: true,
    epgAlertChannelIds: opts.epgAlertChannelIds !== undefined ? opts.epgAlertChannelIds : [],
  };
}

function isoInHours(hours) {
  return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
}

function makeFakeSendEmail() {
  const calls = [];
  const fn = async (env, subject, html) => {
    calls.push({ env, subject, html });
    return { ok: true };
  };
  fn.calls = calls;
  return fn;
}

// --- Test 1: a channel newly crossing under the threshold triggers one email ---
{
  const sources = [makeSource('a', 'Channel A', 'chanA')];
  const kv = makeFakeKv(sources, {}); // no prior state — genuinely new
  const db = makeFakeD1({ chanA: isoInHours(5) }); // 5h of future EPG left, under the 24h threshold
  const sendEmail = makeFakeSendEmail();
  const env = { DB: db, EPGDOCTOR_USERS: kv };
  const result = await checkEpgRunwayAndAlert(env, sendEmail);

  check('the real threshold is genuinely 24h, matching the client-side isEpgRunwayLow constant', EPG_RUNWAY_ALERT_HOURS === 24);
  check('the newly-low channel is counted', result.newlyLow === 1 && result.recovered === 0);
  check('exactly one real email was sent, not one per channel', sendEmail.calls.length === 1);
  check('the email genuinely mentions the real channel name', sendEmail.calls[0].html.includes('Channel A'));

  const state = JSON.parse(kv._dump().get('epg_runway_alert_state'));
  check('the new state is genuinely persisted as low for this channel', state.chanA === 'low');
}

// --- Test 2: a channel that STAYS low across a second real pass does NOT re-alert ---
{
  const sources = [makeSource('a', 'Channel A', 'chanA')];
  const kv = makeFakeKv(sources, { chanA: 'low' }); // already known low from a previous real pass
  const db = makeFakeD1({ chanA: isoInHours(3) }); // still under threshold
  const sendEmail = makeFakeSendEmail();
  const env = { DB: db, EPGDOCTOR_USERS: kv };
  const result = await checkEpgRunwayAndAlert(env, sendEmail);

  check('a channel that was already known low is NOT counted as newly low again', result.newlyLow === 0);
  check('no email sent — this is the real anti-spam behavior the whole feature exists for', sendEmail.calls.length === 0 && result.emailSent === false);
}

// --- Test 3: a channel recovering (low -> ok) sends a real recovery email ---
{
  const sources = [makeSource('a', 'Channel A', 'chanA')];
  const kv = makeFakeKv(sources, { chanA: 'low' });
  const db = makeFakeD1({ chanA: isoInHours(72) }); // now comfortably past the threshold
  const sendEmail = makeFakeSendEmail();
  const env = { DB: db, EPGDOCTOR_USERS: kv };
  const result = await checkEpgRunwayAndAlert(env, sendEmail);

  check('the recovered channel is counted', result.recovered === 1 && result.newlyLow === 0);
  check('a real recovery email is genuinely sent', result.emailSent === true && sendEmail.calls[0].subject.includes('récupérée'));
  const state = JSON.parse(kv._dump().get('epg_runway_alert_state'));
  check('the new state genuinely flips back to ok', state.chanA === 'ok');
}

// --- Test 4: a channel with NO EPG data at all counts as low, same as under-threshold ---
{
  const sources = [makeSource('a', 'No Data Channel', 'chanA')];
  const kv = makeFakeKv(sources, {});
  const db = makeFakeD1({}); // genuinely nothing for this channel
  const sendEmail = makeFakeSendEmail();
  const env = { DB: db, EPGDOCTOR_USERS: kv };
  const result = await checkEpgRunwayAndAlert(env, sendEmail);

  check('a channel with genuinely zero EPG data counts as low, not a separate/ignored case', result.newlyLow === 1);
  check('a real email was sent for the no-data case too', sendEmail.calls.length === 1);
}

// --- Test 5: nothing to report -> genuinely no email sent at all ---
{
  const sources = [makeSource('a', 'Healthy Channel', 'chanA')];
  const kv = makeFakeKv(sources, { chanA: 'ok' });
  const db = makeFakeD1({ chanA: isoInHours(48) }); // comfortably fine, was already ok
  const sendEmail = makeFakeSendEmail();
  const env = { DB: db, EPGDOCTOR_USERS: kv };
  const result = await checkEpgRunwayAndAlert(env, sendEmail);

  check('a genuinely healthy channel that was already ok triggers nothing', result.newlyLow === 0 && result.recovered === 0 && sendEmail.calls.length === 0);
}

// --- Test 6: a real email-send failure genuinely propagates to the caller, not swallowed silently ---
{
  const sources = [makeSource('a', 'Channel A', 'chanA')];
  const kv = makeFakeKv(sources, {});
  const db = makeFakeD1({ chanA: isoInHours(2) });
  const failingSendEmail = async () => {
    throw new Error('Configuration SMTP incomplète — SMTP_HOST/SMTP_PORT/SMTP_USERNAME (vars) et SMTP_PASSWORD (secret) sont tous requis.');
  };
  const env = { DB: db, EPGDOCTOR_USERS: kv };
  let threw = null;
  try {
    await checkEpgRunwayAndAlert(env, failingSendEmail);
  } catch (e) {
    threw = e;
  }
  check('a real send failure genuinely throws, not silently swallowed — the caller (index.js) is what catches this, not this function itself', threw !== null);
  check('the real error message names the actual missing piece, not a generic failure', threw && threw.message.includes('SMTP'));
}

// --- Test 7: missing DB/KV bindings -> no-op, doesn't throw ---
{
  const result = await checkEpgRunwayAndAlert({}, makeFakeSendEmail());
  check('missing DB/KV bindings -> zeroed result, no throw', result.checked === 0 && result.emailSent === false);
}

// --- Test 8: no sendEmailFn injected and nothing to alert on -> the real
// dynamic import of lib/email.js (and its own worker-mailer/
// cloudflare:sockets dependency) is never even attempted — confirms
// the lazy-import path doesn't accidentally run in a harmless case
// where it never needed to.
{
  const sources = [makeSource('a', 'Healthy Channel', 'chanA')];
  const kv = makeFakeKv(sources, { chanA: 'ok' });
  const db = makeFakeD1({ chanA: isoInHours(48) });
  const env = { DB: db, EPGDOCTOR_USERS: kv };
  let threw = null;
  let result = null;
  try {
    result = await checkEpgRunwayAndAlert(env); // deliberately no second argument
  } catch (e) {
    threw = e;
  }
  check('with nothing to alert on, no sendEmailFn needed and none thrown even without one injected', threw === null && result.emailSent === false);
}

// =======================================================================
// Per-user alerts — Cédric, 2026-09-04: "cette fonction doit etre
// attachée aussi aux user, l'idée c'est d'activer par user par chaine
// accessibles pour lui, si il recoit un email ou pas." Additive on top
// of the existing global ALERT_EMAIL_TO send, not a replacement for
// it — every test below confirms both channels independently.
// =======================================================================

// --- Test 9: a user opted into a channel that just went low gets a real personalized email ---
{
  const sources = [makeSource('a', 'Channel A', 'chanA')];
  const users = [makeUser('u1', { email: 'alice@example.test', channelIds: null, epgAlertChannelIds: ['chanA'] })];
  const kv = makeFakeKv(sources, {}, users);
  const db = makeFakeD1({ chanA: isoInHours(5) });
  const sendCalls = [];
  const fakeSend = async (env, subject, html, to) => { sendCalls.push({ subject, html, to }); return { ok: true }; };
  const env = { DB: db, EPGDOCTOR_USERS: kv, ALERT_EMAIL_TO: 'cedric@example.test', ALERT_EMAIL_FROM: 'alerts@example.test' };
  const result = await checkEpgRunwayAndAlert(env, fakeSend);

  check('the global send to ALERT_EMAIL_TO still genuinely happens (additive, not replaced)', sendCalls.some((c) => c.to === undefined || c.to === 'cedric@example.test'));
  check('the opted-in user genuinely gets their own personalized email, addressed to them specifically', sendCalls.some((c) => c.to === 'alice@example.test'));
  check('exactly 2 real sends happened — one global, one per-user, not merged into one', sendCalls.length === 2);
  check('the real per-user email genuinely mentions the real channel name', sendCalls.find((c) => c.to === 'alice@example.test').html.includes('Channel A'));
  check('the real function return reports 1 real user email sent', result.userEmailsSent === 1);
}

// --- Test 10: a user with no epgAlertChannelIds at all (the real default) gets nothing ---
{
  const sources = [makeSource('a', 'Channel A', 'chanA')];
  const users = [makeUser('u1', { email: 'alice@example.test' })]; // epgAlertChannelIds defaults to [] via makeUser
  const kv = makeFakeKv(sources, {}, users);
  const db = makeFakeD1({ chanA: isoInHours(5) });
  const sendCalls = [];
  const fakeSend = async (env, subject, html, to) => { sendCalls.push({ to }); return { ok: true }; };
  const env = { DB: db, EPGDOCTOR_USERS: kv, ALERT_EMAIL_TO: 'cedric@example.test', ALERT_EMAIL_FROM: 'alerts@example.test' };
  const result = await checkEpgRunwayAndAlert(env, fakeSend);

  check('a real user genuinely opted into nothing (the real default) receives no personal email at all', !sendCalls.some((c) => c.to === 'alice@example.test'));
  check('only the 1 real global send happened, not 2', sendCalls.length === 1);
  check('the real function return reports 0 real user emails sent', result.userEmailsSent === 0);
}

// --- Test 11: THE REAL SECURITY CASE — a user opted into a channel
// that is NOT in their own real channelIds access list must never be
// notified about it. epgAlertChannelIds alone can never surface a
// channel this user isn't otherwise allowed to see.
{
  const sources = [makeSource('a', 'Channel A', 'chanA'), makeSource('b', 'Channel B', 'chanB')];
  // Restricted to chanB only, but somehow opted into chanA too (e.g.
  // an admin narrowed channelIds AFTER the opt-in was originally set,
  // without also cleaning up epgAlertChannelIds — a real, plausible
  // sequence of events this test exists specifically to guard against).
  const users = [makeUser('u1', { email: 'alice@example.test', channelIds: ['chanB'], epgAlertChannelIds: ['chanA', 'chanB'] })];
  const kv = makeFakeKv(sources, {}, users);
  const db = makeFakeD1({ chanA: isoInHours(5), chanB: isoInHours(48) }); // chanA goes low, chanB stays fine
  const sendCalls = [];
  const fakeSend = async (env, subject, html, to) => { sendCalls.push({ html, to }); return { ok: true }; };
  const env = { DB: db, EPGDOCTOR_USERS: kv, ALERT_EMAIL_TO: 'cedric@example.test', ALERT_EMAIL_FROM: 'alerts@example.test' };
  const result = await checkEpgRunwayAndAlert(env, fakeSend);

  check('a user opted into a channel outside their own real access is genuinely NOT notified about it — no personal email sent at all, since the only transitioning channel (chanA) is outside their access', !sendCalls.some((c) => c.to === 'alice@example.test'));
  check('the real function return confirms 0 real user emails sent for this genuinely-blocked case', result.userEmailsSent === 0);
}

// --- Test 12: channelIds:null (sees every channel) + opted in genuinely still works ---
{
  const sources = [makeSource('a', 'Channel A', 'chanA')];
  const users = [makeUser('u1', { email: 'alice@example.test', channelIds: null, epgAlertChannelIds: ['chanA'] })];
  const kv = makeFakeKv(sources, {}, users);
  const db = makeFakeD1({ chanA: isoInHours(5) });
  const sendCalls = [];
  const fakeSend = async (env, subject, html, to) => { sendCalls.push({ to }); return { ok: true }; };
  const env = { DB: db, EPGDOCTOR_USERS: kv, ALERT_EMAIL_TO: 'cedric@example.test', ALERT_EMAIL_FROM: 'alerts@example.test' };
  const result = await checkEpgRunwayAndAlert(env, fakeSend);
  check('an unrestricted user (channelIds:null) who genuinely opted in still gets their real email', sendCalls.some((c) => c.to === 'alice@example.test') && result.userEmailsSent === 1);
}

// --- Test 13: an inactive user is never notified, even if fully opted in ---
{
  const sources = [makeSource('a', 'Channel A', 'chanA')];
  const users = [makeUser('u1', { email: 'alice@example.test', channelIds: null, epgAlertChannelIds: ['chanA'], active: false })];
  const kv = makeFakeKv(sources, {}, users);
  const db = makeFakeD1({ chanA: isoInHours(5) });
  const sendCalls = [];
  const fakeSend = async (env, subject, html, to) => { sendCalls.push({ to }); return { ok: true }; };
  const env = { DB: db, EPGDOCTOR_USERS: kv, ALERT_EMAIL_TO: 'cedric@example.test', ALERT_EMAIL_FROM: 'alerts@example.test' };
  const result = await checkEpgRunwayAndAlert(env, fakeSend);
  check('a real inactive user, even fully opted in, is genuinely never notified', !sendCalls.some((c) => c.to === 'alice@example.test') && result.userEmailsSent === 0);
}

// --- Test 14: a user with no email on file is never notified, even if fully opted in ---
{
  const sources = [makeSource('a', 'Channel A', 'chanA')];
  const users = [makeUser('u1', { email: null, channelIds: null, epgAlertChannelIds: ['chanA'] })];
  const kv = makeFakeKv(sources, {}, users);
  const db = makeFakeD1({ chanA: isoInHours(5) });
  const sendCalls = [];
  const fakeSend = async (env, subject, html, to) => { sendCalls.push({ to }); return { ok: true }; };
  const env = { DB: db, EPGDOCTOR_USERS: kv, ALERT_EMAIL_TO: 'cedric@example.test', ALERT_EMAIL_FROM: 'alerts@example.test' };
  const result = await checkEpgRunwayAndAlert(env, fakeSend);
  check('a real user with no email on file, even fully opted in, is genuinely never notified (nothing to send to)', result.userEmailsSent === 0);
}

// --- Test 15: two real users both opted into the same channel each get their OWN separate email ---
{
  const sources = [makeSource('a', 'Channel A', 'chanA')];
  const users = [
    makeUser('u1', { email: 'alice@example.test', channelIds: null, epgAlertChannelIds: ['chanA'] }),
    makeUser('u2', { email: 'bob@example.test', channelIds: null, epgAlertChannelIds: ['chanA'] }),
  ];
  const kv = makeFakeKv(sources, {}, users);
  const db = makeFakeD1({ chanA: isoInHours(5) });
  const sendCalls = [];
  const fakeSend = async (env, subject, html, to) => { sendCalls.push({ to }); return { ok: true }; };
  const env = { DB: db, EPGDOCTOR_USERS: kv, ALERT_EMAIL_TO: 'cedric@example.test', ALERT_EMAIL_FROM: 'alerts@example.test' };
  const result = await checkEpgRunwayAndAlert(env, fakeSend);
  check('both real opted-in users each genuinely get their own separate email, not one shared send', sendCalls.some((c) => c.to === 'alice@example.test') && sendCalls.some((c) => c.to === 'bob@example.test'));
  check('the real function return reports 2 real user emails sent, matching the 2 real users', result.userEmailsSent === 2);
}

// --- Test 16: a user's own personal email only mentions THEIR channel, not one they aren't opted into ---
{
  const sources = [makeSource('a', 'Channel A', 'chanA'), makeSource('b', 'Channel B', 'chanB')];
  const users = [makeUser('u1', { email: 'alice@example.test', channelIds: null, epgAlertChannelIds: ['chanA'] })]; // NOT opted into chanB
  const kv = makeFakeKv(sources, {}, users);
  const db = makeFakeD1({ chanA: isoInHours(5), chanB: isoInHours(3) }); // both go low this run
  const sendCalls = [];
  const fakeSend = async (env, subject, html, to) => { sendCalls.push({ html, to }); return { ok: true }; };
  const env = { DB: db, EPGDOCTOR_USERS: kv, ALERT_EMAIL_TO: 'cedric@example.test', ALERT_EMAIL_FROM: 'alerts@example.test' };
  await checkEpgRunwayAndAlert(env, fakeSend);
  const aliceEmail = sendCalls.find((c) => c.to === 'alice@example.test');
  check('the real global email mentions both real channels that transitioned', sendCalls.find((c) => c.to === undefined || c.to === 'cedric@example.test').html.includes('Channel A') && sendCalls.find((c) => c.to === undefined || c.to === 'cedric@example.test').html.includes('Channel B'));
  check('alice\u2019s own real personal email mentions ONLY her opted-in channel, not the one she never opted into', aliceEmail.html.includes('Channel A') && !aliceEmail.html.includes('Channel B'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
