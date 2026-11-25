// touchLastUsed's throttle, in both models/users.js and
// models/api-keys.js — Cédric, 2026-08-25, a real Cloudflare quota
// alert he received: "Your account has used 50% of the daily
// Workers KV free tier limit." touchLastUsed fired via ctx.waitUntil
// on EVERY authenticated request (including the client's own
// /presence poll every 60s per active user, auth.js), with no
// throttle at all — a real, plausible root cause for hitting a
// small free-tier daily WRITE budget.
//
// The real fakeCtx here genuinely captures and awaits the
// waitUntil() promise (unlike a fire-and-forget stub) — otherwise
// these tests couldn't reliably observe touchLastUsed's own real
// side effect on the fake KV store before making an assertion.

import { createUser, resolveAuth } from '../src/models/users.js';
import { createApiKey, resolveApiKeyAuth } from '../src/models/api-keys.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv() {
  const store = new Map();
  return {
    _store: store,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); },
  };
}

function makeRealCtx() {
  const pending = [];
  return {
    waitUntil(p) { pending.push(p); },
    async flush() { await Promise.all(pending); pending.length = 0; },
  };
}

function makeRequest(token) {
  const headers = new Map(token ? [['Authorization', 'Bearer ' + token]] : []);
  return { headers: { get: (k) => headers.get(k) || null } };
}

// =======================================================================
// Users — models/users.js
// =======================================================================
{
  const kv = makeFakeKv();
  const ctx = makeRealCtx();
  const env = { EPGDOCTOR_USERS: kv, DOCTOR_KEY: 'master123' };
  const created = await createUser(kv, { name: 'Alice', email: null });

  await resolveAuth(makeRequest(created.token), env, ctx);
  await ctx.flush();
  const afterFirst = JSON.parse(kv._store.get('user:' + created.id)).lastUsedAt;
  check('the very first authenticated request genuinely writes a real lastUsedAt, not skipped', afterFirst != null);

  await resolveAuth(makeRequest(created.token), env, ctx);
  await ctx.flush();
  const afterSecond = JSON.parse(kv._store.get('user:' + created.id)).lastUsedAt;
  check('a second request moments later is genuinely throttled — no real KV write happens, lastUsedAt stays byte-identical', afterSecond === afterFirst);

  // Simulate real time passing beyond the throttle window, by
  // directly backdating the stored lastUsedAt — the real, simplest
  // way to exercise this without mocking Date.now() globally.
  const stale = JSON.parse(kv._store.get('user:' + created.id));
  stale.lastUsedAt = new Date(Date.now() - 6 * 60 * 1000).toISOString();
  kv._store.set('user:' + created.id, JSON.stringify(stale));

  await resolveAuth(makeRequest(created.token), env, ctx);
  await ctx.flush();
  const afterThird = JSON.parse(kv._store.get('user:' + created.id)).lastUsedAt;
  check('once the real throttle window has genuinely passed, a real new write happens again', afterThird !== stale.lastUsedAt);
}

{
  // The exact real-world scenario Cédric hit: one user polling
  // /presence every 60s for a whole real day would be 1440 real
  // requests — confirm the throttle keeps that down to a real, small
  // number of actual KV writes, not one per request.
  const kv = makeFakeKv();
  const ctx = makeRealCtx();
  const env = { EPGDOCTOR_USERS: kv, DOCTOR_KEY: 'master123' };
  const created = await createUser(kv, { name: 'Bob', email: null });

  let writeCount = 0;
  const originalPut = kv.put.bind(kv);
  kv.put = async (k, v) => { if (k === 'user:' + created.id) writeCount++; return originalPut(k, v); };

  // 20 requests in immediate succession — well within the throttle
  // window every time.
  for (let i = 0; i < 20; i++) {
    await resolveAuth(makeRequest(created.token), env, ctx);
    await ctx.flush();
  }
  check('20 rapid-fire authenticated requests (simulating a real busy polling session) produce only ONE real KV write, not 20', writeCount === 1);
}

// =======================================================================
// API keys — models/api-keys.js (the Ad Server's own real traffic)
// =======================================================================
{
  const kv = makeFakeKv();
  const ctx = makeRealCtx();
  const created = await createApiKey(kv, { label: 'Ad Server', scopes: ['channels:read'] });

  await resolveApiKeyAuth(makeRequest(created.token), { EPGDOCTOR_USERS: kv }, ctx);
  await ctx.flush();
  const afterFirst = JSON.parse(kv._store.get('apikey:' + created.id)).lastUsedAt;
  check('the Ad Server\u2019s own first authenticated call genuinely writes a real lastUsedAt', afterFirst != null);

  await resolveApiKeyAuth(makeRequest(created.token), { EPGDOCTOR_USERS: kv }, ctx);
  await ctx.flush();
  const afterSecond = JSON.parse(kv._store.get('apikey:' + created.id)).lastUsedAt;
  check('a second Ad Server call moments later is genuinely throttled — the real, plausible source of Cédric\u2019s real quota alert (frequent automated polling)', afterSecond === afterFirst);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
