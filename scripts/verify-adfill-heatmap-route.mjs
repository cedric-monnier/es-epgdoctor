// GET /channel-ad-fill-heatmap — assembles scheduled SCTE breaks
// (already in D1) with real Ad Server decisions (fetched live) into
// the fill-rate heatmap. Tests the full route: auth, missing params,
// the "nothing scheduled -> skip the Ad Server call entirely" guard,
// and the best-effort degrade when the Ad Server itself is
// unreachable (a real heatmap still comes back, honestly all
// NO_REQUEST, with a warning explaining why). Decisions are injected
// via env.ADSERVING (a Worker-to-Worker service binding, see
// wrangler.toml) rather than a global fetch() override — a plain
// fetch() to another Worker on the same account/zone triggers
// Cloudflare error 1042, the real bug Cédric hit in production.

import { handleGetAdFillRateHeatmap } from '../src/routes/adload.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function fakeUrl(params) {
  const u = new URL('http://x/channel-ad-fill-heatmap');
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return u;
}

function makeFakeD1(breakRows) {
  return {
    prepare(sql) {
      const isBreaksSelect = /FROM ad_load_breaks/i.test(sql);
      const stmt = {
        async all() { return isBreaksSelect ? { results: breakRows } : { results: [] }; },
        async run() { return { meta: { changes: 0 } }; },
      };
      return { ...stmt, bind: () => stmt };
    },
  };
}

const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null };
const restrictedAuth = { authorized: true, isMaster: false, channelIds: ['chanAllowed'] };

// =======================================================================
// Validation and access control — same conventions as every other route in this file
// =======================================================================
{
  const env = { DB: makeFakeD1([]) };
  const missingParams = await handleGetAdFillRateHeatmap({}, env, fakeUrl({ channel_id: 'chanAllowed' }), unrestrictedAuth);
  check('missing week_start -> 400', missingParams.status === 400);

  const forbidden = await handleGetAdFillRateHeatmap({}, env, fakeUrl({ channel_id: 'chanForbidden', week_start: '2026-08-17' }), restrictedAuth);
  check('a channel outside the restricted auth\u2019s allowlist -> 403', forbidden.status === 403);
}

// =======================================================================
// Nothing scheduled this week -> skip the Ad Server call entirely
// =======================================================================
{
  let bindingFetchCalled = false;
  const fakeAdserving = { fetch: async () => { bindingFetchCalled = true; return { ok: true, json: async () => ({ data: { decisions: [] } }) }; } };

  const env = { DB: makeFakeD1([]), ADSERVING_API_KEY: 'test_key', ADSERVING: fakeAdserving };
  const res = await handleGetAdFillRateHeatmap({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-08-17' }), unrestrictedAuth);

  const body = await res.json();
  check('no scheduled breaks -> 200 with heatmap null', res.status === 200 && body.heatmap === null);
  check('no scheduled breaks -> the Ad Server is never even called (nothing to cross-reference)', !bindingFetchCalled);
  check('no ad_serving_warning when the Ad Server was never called', body.ad_serving_warning === null);
}

// =======================================================================
// Real breaks + a real Ad Server response -> a genuine fill-rate heatmap
// =======================================================================
{
  const breakRows = [
    { date: '2026-08-17', break_start: '2026-08-17T10:00:00.000Z', break_duration_s: 30, avails_number: 1 },
    { date: '2026-08-17', break_start: '2026-08-17T18:00:00.000Z', break_duration_s: 30, avails_number: 1 },
  ];
  const fakeAdserving = {
    fetch: async () => ({
      ok: true,
      json: async () => ({ data: { decisions: [{ id: 'adec_1', requested_at: '2026-08-17T10:00:03.000Z', response_status: 'FILLED' }] } }),
    }),
  };

  const env = { DB: makeFakeD1(breakRows), ADSERVING_API_KEY: 'test_key', ADSERVING: fakeAdserving };
  const res = await handleGetAdFillRateHeatmap({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-08-17' }), unrestrictedAuth);

  const body = await res.json();
  check('200 with a real heatmap when breaks exist and the Ad Server responds', res.status === 200 && body.heatmap !== null);
  check('the 10:00 break (matched to a FILLED decision) shows up correctly in the grid', body.heatmap.cells[0][10].filled === 1);
  check('the 18:00 break (no matching decision) shows NO_REQUEST', body.heatmap.cells[0][18].no_request === 1);
  check('no warning when the Ad Server call succeeded', body.ad_serving_warning === null);
}

// =======================================================================
// Best-effort degrade — Ad Server unreachable still returns a real
// heatmap (all NO_REQUEST), with a warning explaining why
// =======================================================================
{
  const breakRows = [{ date: '2026-08-17', break_start: '2026-08-17T10:00:00.000Z', break_duration_s: 30, avails_number: 1 }];
  const fakeAdserving = { fetch: async () => { throw new Error('network down'); } };

  const env = { DB: makeFakeD1(breakRows), ADSERVING_API_KEY: 'test_key', ADSERVING: fakeAdserving };
  const res = await handleGetAdFillRateHeatmap({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-08-17' }), unrestrictedAuth);

  const body = await res.json();
  check('Ad Server unreachable -> still 200, not a failed request', res.status === 200);
  check('the resulting heatmap is real (not null) and honestly shows NO_REQUEST throughout', body.heatmap !== null && body.heatmap.cells[0][10].no_request === 1);
  check('a warning explains WHY it\u2019s all NO_REQUEST, so this doesn\u2019t read as a real commercial finding', body.ad_serving_warning && body.ad_serving_warning.includes('network down'));
}

{
  // No ADSERVING_API_KEY configured at all — same graceful degrade.
  const breakRows = [{ date: '2026-08-17', break_start: '2026-08-17T10:00:00.000Z', break_duration_s: 30, avails_number: 1 }];
  const env = { DB: makeFakeD1(breakRows) }; // no ADSERVING_API_KEY, no ADSERVING binding either
  const res = await handleGetAdFillRateHeatmap({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-08-17' }), unrestrictedAuth);
  const body = await res.json();
  check('no API key configured -> still 200 with a real (all NO_REQUEST) heatmap', res.status === 200 && body.heatmap !== null);
  check('warning clearly names the missing configuration', body.ad_serving_warning && body.ad_serving_warning.includes('ADSERVING_API_KEY'));
}

{
  // The real bug Cédric hit: a key configured but the ADSERVING
  // service binding itself missing (stale deploy, or wrangler.toml
  // not yet applied) — same graceful degrade, with a message naming
  // the real cause rather than a generic failure.
  const breakRows = [{ date: '2026-08-17', break_start: '2026-08-17T10:00:00.000Z', break_duration_s: 30, avails_number: 1 }];
  const env = { DB: makeFakeD1(breakRows), ADSERVING_API_KEY: 'test_key' }; // key present, binding absent
  const res = await handleGetAdFillRateHeatmap({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-08-17' }), unrestrictedAuth);
  const body = await res.json();
  check('key present but ADSERVING binding missing -> still 200 with a real (all NO_REQUEST) heatmap', res.status === 200 && body.heatmap !== null);
  check('warning names the service binding as the real cause — the exact gap that produced Cédric\u2019s Cloudflare error 1042', body.ad_serving_warning && body.ad_serving_warning.includes('binding'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
