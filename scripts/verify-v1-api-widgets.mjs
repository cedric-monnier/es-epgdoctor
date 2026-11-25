// Extension of /v1/api/* to the other widgets Cédric asked for: ADN
// (quality:read), Ad Load (ad-load:read), heatmaps (quality:read),
// taux de remplissage (ad-load:read). Every handler reuses the exact
// same underlying build functions the internal routes already call
// (buildDna, buildHeatmap, buildAdLoadResponsePayload,
// buildAdFillRateHeatmap) — no duplicated business logic, only the
// public envelope/field-narrowing and scope enforcement are new.

import { handleV1ChannelQuality, handleV1ChannelHeatmap, handleV1ChannelAdLoad, handleV1ChannelAdFillRate } from '../src/routes/v1-api.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function fakeUrl(base, params) {
  const u = new URL('http://x' + base);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return u;
}

const qualityAuth = { authorized: true, scopes: ['quality:read'], accessModes: ['api'], label: 'Partner', keyId: 'k1' };
const adLoadAuth = { authorized: true, scopes: ['ad-load:read'], accessModes: ['api'], label: 'Partner', keyId: 'k2' };
const noScopesAuth = { authorized: true, scopes: [], accessModes: ['api'], label: 'Partner', keyId: 'k3' };

// =======================================================================
// GET /v1/api/channels/quality — reuses buildDna, mirrors /channel-dna
// =======================================================================
{
  const programRows = [{ title: 'Show A', start_at: '2026-08-24T10:00:00.000Z', end_at: '2026-08-24T10:30:00.000Z', category: '["Docu"]' }];
  const env = {
    DB: {
      prepare(sql) {
        const stmt = { async all() { return { results: /SELECT title, subtitle, description, category/i.test(sql) ? programRows : [] }; }, async run() { return {}; } };
        return { ...stmt, bind: () => stmt };
      },
    },
  };

  const denied = await handleV1ChannelQuality({}, env, fakeUrl('/v1/api/channels/quality', { channel_id: 'chan1', range: 'week', week_start: '2026-08-24' }), noScopesAuth);
  check('a key without quality:read is denied with a clear 403', denied.status === 403);

  const missingRange = await handleV1ChannelQuality({}, env, fakeUrl('/v1/api/channels/quality', { channel_id: 'chan1' }), qualityAuth);
  check('missing range -> 400', missingRange.status === 400);

  const badRange = await handleV1ChannelQuality({}, env, fakeUrl('/v1/api/channels/quality', { channel_id: 'chan1', range: 'bogus' }), qualityAuth);
  check('an invalid range value -> 400', badRange.status === 400);

  const missingWeekStart = await handleV1ChannelQuality({}, env, fakeUrl('/v1/api/channels/quality', { channel_id: 'chan1', range: 'week' }), qualityAuth);
  check('range=week with no week_start -> 400', missingWeekStart.status === 400);

  const weekRes = await handleV1ChannelQuality({}, env, fakeUrl('/v1/api/channels/quality', { channel_id: 'chan1', range: 'week', week_start: '2026-08-24' }), qualityAuth);
  const weekBody = await weekRes.json();
  check('range=week -> 200 with a real dna object', weekRes.status === 200 && weekBody.data.dna != null);
  check('the response echoes channel_id and a real range', weekBody.data.channel_id === 'chan1' && weekBody.data.range.since != null);

  const ninetyRes = await handleV1ChannelQuality({}, env, fakeUrl('/v1/api/channels/quality', { channel_id: 'chan1', range: '90d' }), qualityAuth);
  check('range=90d works without a week_start (never required for this range)', ninetyRes.status === 200);
}

// =======================================================================
// GET /v1/api/channels/heatmap — reuses buildHeatmap, mirrors /channel-heatmap
// =======================================================================
{
  const programRows = [{ title: 'Show A', start_at: '2026-08-24T10:00:00.000Z', end_at: '2026-08-24T10:30:00.000Z', category: '[]' }];
  const env = {
    DB: {
      prepare(sql) {
        const stmt = { async all() { return { results: /SELECT title, subtitle, description, category/i.test(sql) ? programRows : [] }; }, async run() { return {}; } };
        return { ...stmt, bind: () => stmt };
      },
    },
  };

  const denied = await handleV1ChannelHeatmap({}, env, fakeUrl('/v1/api/channels/heatmap', { channel_id: 'chan1', week_start: '2026-08-24' }), noScopesAuth);
  check('a key without quality:read is denied with a clear 403', denied.status === 403);

  const missingParams = await handleV1ChannelHeatmap({}, env, fakeUrl('/v1/api/channels/heatmap', { channel_id: 'chan1' }), qualityAuth);
  check('missing week_start -> 400', missingParams.status === 400);

  const res = await handleV1ChannelHeatmap({}, env, fakeUrl('/v1/api/channels/heatmap', { channel_id: 'chan1', week_start: '2026-08-24' }), qualityAuth);
  const body = await res.json();
  check('200 with a real heatmap grid', res.status === 200 && body.data.heatmap != null && Array.isArray(body.data.heatmap.days));
}

// =======================================================================
// GET /v1/api/channels/ad-load — reuses buildAdLoadResponsePayload
// =======================================================================
{
  const env = {
    DB: {
      prepare() {
        const stmt = { async all() { return { results: [{ date: '2026-08-24', avails_number: 100, avails_duration_s: 13000 }] }; }, async run() { return {}; } };
        return { ...stmt, bind: () => stmt };
      },
    },
  };

  const denied = await handleV1ChannelAdLoad({}, env, fakeUrl('/v1/api/channels/ad-load', { channel_id: 'chan1' }), noScopesAuth);
  check('a key without ad-load:read is denied with a clear 403', denied.status === 403);

  const missingChannelId = await handleV1ChannelAdLoad({}, env, fakeUrl('/v1/api/channels/ad-load', {}), adLoadAuth);
  check('missing channel_id -> 400', missingChannelId.status === 400);

  const res = await handleV1ChannelAdLoad({}, env, fakeUrl('/v1/api/channels/ad-load', { channel_id: 'chan1' }), adLoadAuth);
  const body = await res.json();
  check('200 with real stats', res.status === 200 && body.data.stats != null);
  check('epg_daily is deliberately omitted here — a general ad-load call, not the EPG x Ad Load cross-reference widget specifically', !('epg_daily' in body.data));
}

// =======================================================================
// ssai_totals / ssai_configured / ssai_warning on GET /v1/api/channels/ad-load
// — Cédric, 2026-09-25, right after confirming Broadpeak SSAI works in
// production: "il faut du coup revoir MCP et api pour prendre en
// compte cela et retourner des infos differentes selon les demandes."
// Real Broadpeak insertions aligned to stats.period, so a caller can
// compute a real fill ratio against the scheduled avail inventory —
// same shared fetchSsaiCrossReference (lib/broadpeak.js) and same
// three honest states as get_channel_monetization's own cross-reference.
// =======================================================================
{
  // No KV binding at all -> fetchSsaiCrossReference's own graceful
  // fallback (never crashes an ad-load call that otherwise has no
  // reason to need KV).
  const env = {
    DB: {
      prepare() {
        const stmt = { async all() { return { results: [{ date: '2026-08-24', avails_number: 100, avails_duration_s: 13000 }] }; }, async run() { return {}; } };
        return { ...stmt, bind: () => stmt };
      },
    },
  };
  const res = await handleV1ChannelAdLoad({}, env, fakeUrl('/v1/api/channels/ad-load', { channel_id: 'chan1' }), adLoadAuth);
  const body = await res.json();
  check('no KV at all -> ssai_configured false, ssai_totals null, never a crash', res.status === 200 && body.meta.ssai_configured === false && body.data.ssai_totals === null && body.meta.ssai_warning === null);
}

{
  // KV present, but this channel has no broadpeakServiceId -> not configured.
  const env = {
    EPGDOCTOR_USERS: makeFakeKv([{ id: 'src-noserv', channelId: 'chan1', broadpeakServiceId: null }]),
    DB: {
      prepare() {
        const stmt = { async all() { return { results: [{ date: '2026-08-24', avails_number: 100, avails_duration_s: 13000 }] }; }, async run() { return {}; } };
        return { ...stmt, bind: () => stmt };
      },
    },
  };
  const res = await handleV1ChannelAdLoad({}, env, fakeUrl('/v1/api/channels/ad-load', { channel_id: 'chan1' }), adLoadAuth);
  const body = await res.json();
  check('no broadpeakServiceId configured -> ssai_configured false, ssai_totals null, real avail stats unaffected', res.status === 200 && body.meta.ssai_configured === false && body.data.ssai_totals === null && body.data.stats !== null);
}

{
  // Configured, but no avail data at all for this channel -> stats is
  // null, nothing to align Broadpeak's numbers against yet. Configured
  // stays true regardless (cheap KV check, independent of period).
  const env = {
    EPGDOCTOR_USERS: makeFakeKv([{ id: 'src-serv', channelId: 'chan1', broadpeakServiceId: 75008 }]),
    DB: { prepare() { return { async all() { return { results: [] }; }, bind: () => ({ async all() { return { results: [] }; } }) }; } },
  };
  const res = await handleV1ChannelAdLoad({}, env, fakeUrl('/v1/api/channels/ad-load', { channel_id: 'chan1' }), adLoadAuth);
  const body = await res.json();
  check('configured but no period to compare -> ssai_configured true, ssai_totals still null, no warning', res.status === 200 && body.data.stats === null && body.meta.ssai_configured === true && body.data.ssai_totals === null && body.meta.ssai_warning === null);
}

{
  // Configured, a real avail period exists, Broadpeak genuinely answers.
  const env = {
    EPGDOCTOR_USERS: makeFakeKv([{ id: 'src-serv2', channelId: 'chan1', broadpeakServiceId: 75008 }]),
    DB: {
      prepare() {
        const stmt = { async all() { return { results: [{ date: '2026-08-24', avails_number: 100, avails_duration_s: 13000 }] }; }, async run() { return {}; } };
        return { ...stmt, bind: () => stmt };
      },
    },
    BROADPEAK_TOKEN: 'tok',
  };
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        adInsertionsChart: [{ key: '2026-08-24T00:00:00.000Z', value: 40 }],
        adImpressionsChart: [{ key: '2026-08-24T00:00:00.000Z', value: 38 }],
      }),
    });
    const res = await handleV1ChannelAdLoad({}, env, fakeUrl('/v1/api/channels/ad-load', { channel_id: 'chan1' }), adLoadAuth);
    const body = await res.json();
    check('configured + real avail period + Broadpeak answers -> real summed totals aligned to stats.period', res.status === 200 && body.meta.ssai_configured === true && body.meta.ssai_warning === null && body.data.ssai_totals.insertions === 40 && body.data.ssai_totals.impressions === 38);
    check('ssai_by_platform (additive, 2026-09-25) carries the single (legacy, unnamed) platform’s own matching totals', Array.isArray(body.data.ssai_by_platform) && body.data.ssai_by_platform.length === 1 && body.data.ssai_by_platform[0].platform === null && body.data.ssai_by_platform[0].totals.insertions === 40);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

{
  // Cédric, 2026-09-25, right after shipping the single-serviceId
  // version: "chaque chaine avec BPK est donc distribuable sur
  // plusieurs plateformes. j'ai des codes service ID differents dans ce
  // cas la" — a real multi-platform channel (broadpeakServices, not the
  // legacy singular field) exercised through this same REST endpoint:
  // ssai_totals stays the one real combined number, ssai_by_platform is
  // the new additive per-platform breakdown.
  const env = {
    EPGDOCTOR_USERS: makeFakeKv([{ id: 'src-multi', channelId: 'chan1', broadpeakServices: [{ platform: 'Rakuten TV', serviceId: 111 }, { platform: 'Xiaomi TV+', serviceId: 222 }] }]),
    DB: {
      prepare() {
        const stmt = { async all() { return { results: [{ date: '2026-08-24', avails_number: 100, avails_duration_s: 13000 }] }; }, async run() { return {}; } };
        return { ...stmt, bind: () => stmt };
      },
    },
    BROADPEAK_TOKEN: 'tok',
  };
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes('serviceIds=111')) {
        return { ok: true, json: async () => ({ adInsertionsChart: [{ key: '2026-08-24T00:00:00.000Z', value: 40 }], adImpressionsChart: [{ key: '2026-08-24T00:00:00.000Z', value: 38 }] }) };
      }
      return { ok: false, status: 503, text: async () => 'down' };
    };
    const res = await handleV1ChannelAdLoad({}, env, fakeUrl('/v1/api/channels/ad-load', { channel_id: 'chan1' }), adLoadAuth);
    const body = await res.json();
    check('multi-platform: ssai_totals sums only the platform that succeeded, warning names only the failed one', res.status === 200 && body.data.ssai_totals.insertions === 40 && body.meta.ssai_warning.includes('Xiaomi TV+'));
    check('multi-platform: ssai_by_platform reports both platforms individually', body.data.ssai_by_platform.length === 2 && body.data.ssai_by_platform.find((p) => p.platform === 'Rakuten TV').totals.insertions === 40 && body.data.ssai_by_platform.find((p) => p.platform === 'Xiaomi TV+').totals === null);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// =======================================================================
// GET /v1/api/channels/ad-fill-rate — reuses buildAdFillRateHeatmap
// =======================================================================
{
  const breakRows = [{ date: '2026-08-24', break_start: '2026-08-24T10:00:00.000Z', break_duration_s: 30, avails_number: 1 }];
  const env = {
    DB: {
      prepare(sql) {
        const stmt = { async all() { return { results: /FROM ad_load_breaks/i.test(sql) ? breakRows : [] }; }, async run() { return {}; } };
        return { ...stmt, bind: () => stmt };
      },
    },
    // no ADSERVING_API_KEY / ADSERVING binding — exercises the best-effort degrade path
  };

  const denied = await handleV1ChannelAdFillRate({}, env, fakeUrl('/v1/api/channels/ad-fill-rate', { channel_id: 'chan1', week_start: '2026-08-24' }), noScopesAuth);
  check('a key without ad-load:read is denied with a clear 403', denied.status === 403);

  const missingParams = await handleV1ChannelAdFillRate({}, env, fakeUrl('/v1/api/channels/ad-fill-rate', { channel_id: 'chan1' }), adLoadAuth);
  check('missing week_start -> 400', missingParams.status === 400);

  const res = await handleV1ChannelAdFillRate({}, env, fakeUrl('/v1/api/channels/ad-fill-rate', { channel_id: 'chan1', week_start: '2026-08-24' }), adLoadAuth);
  const body = await res.json();
  check('200 with a real (best-effort NO_REQUEST) heatmap when the Ad Server itself isn\u2019t reachable/configured', res.status === 200 && body.data.heatmap != null);
  check('a warning explains the degrade rather than silently showing an empty heatmap', body.meta.ad_serving_warning != null);
}

{
  // No scheduled breaks that week -> skip the Ad Server call entirely, same as the internal route.
  const env = {
    DB: {
      prepare() {
        const stmt = { async all() { return { results: [] }; }, async run() { return {}; } };
        return { ...stmt, bind: () => stmt };
      },
    },
  };
  const res = await handleV1ChannelAdFillRate({}, env, fakeUrl('/v1/api/channels/ad-fill-rate', { channel_id: 'chan1', week_start: '2026-08-24' }), adLoadAuth);
  const body = await res.json();
  check('no scheduled breaks -> heatmap null, no warning (nothing to cross-reference)', res.status === 200 && body.data.heatmap === null && body.meta.ad_serving_warning === null);
}

// =======================================================================
// channel_uuid as an alternative to channel_id, on all four widget
// routes — Cédric's explicit direction (2026-08-25): "je veux
// modifier l'api pour que cela soit basé sur l'uuid, sa persistance
// est garantie." Same resolveChannelId (models/sources.js) every
// other /v1/api/* route now shares.
// =======================================================================
function makeFakeKv(sources) {
  const store = new Map();
  store.set('sources:index', JSON.stringify(sources.map((s) => s.id)));
  for (const s of sources) store.set(`source:${s.id}`, JSON.stringify(s));
  return { async get(k) { return store.has(k) ? store.get(k) : null; } };
}

const testSource = { id: 'internal-kv-id-widgets', channelId: 'chan1', name: 'Test', provider: 'OKAST' };

{
  const env = {
    EPGDOCTOR_USERS: makeFakeKv([testSource]),
    DB: {
      prepare(sql) {
        const stmt = { async all() { return { results: /SELECT title, subtitle, description, category/i.test(sql) ? [{ title: 'Show A', start_at: '2026-08-24T10:00:00.000Z', end_at: '2026-08-24T10:30:00.000Z', category: '["Docu"]' }] : [] }; }, async run() { return {}; } };
        return { ...stmt, bind: () => stmt };
      },
    },
  };
  const res = await handleV1ChannelQuality({}, env, fakeUrl('/v1/api/channels/quality', { channel_uuid: testSource.id, range: 'week', week_start: '2026-08-24' }), qualityAuth);
  check('GET quality works with channel_uuid instead of channel_id', res.status === 200);
}

{
  const env = {
    EPGDOCTOR_USERS: makeFakeKv([testSource]),
    DB: {
      prepare(sql) {
        const stmt = { async all() { return { results: /SELECT title, subtitle, description, category/i.test(sql) ? [{ title: 'Show A', start_at: '2026-08-24T10:00:00.000Z', end_at: '2026-08-24T10:30:00.000Z', category: '["Docu"]' }] : [] }; }, async run() { return {}; } };
        return { ...stmt, bind: () => stmt };
      },
    },
  };
  const res = await handleV1ChannelHeatmap({}, env, fakeUrl('/v1/api/channels/heatmap', { channel_uuid: testSource.id, week_start: '2026-08-24' }), qualityAuth);
  check('GET heatmap works with channel_uuid instead of channel_id', res.status === 200);
}

{
  const env = {
    EPGDOCTOR_USERS: makeFakeKv([testSource]),
    DB: {
      prepare() {
        const stmt = { async all() { return { results: [{ date: '2026-08-24', avails_number: 100, avails_duration_s: 13000 }] }; }, async run() { return {}; } };
        return { ...stmt, bind: () => stmt };
      },
    },
  };
  const res = await handleV1ChannelAdLoad({}, env, fakeUrl('/v1/api/channels/ad-load', { channel_uuid: testSource.id }), adLoadAuth);
  check('GET ad-load works with channel_uuid instead of channel_id', res.status === 200);
}

{
  const env = {
    EPGDOCTOR_USERS: makeFakeKv([testSource]),
    DB: {
      prepare() {
        const stmt = { async all() { return { results: [] }; }, async run() { return {}; } };
        return { ...stmt, bind: () => stmt };
      },
    },
  };
  const res = await handleV1ChannelAdFillRate({}, env, fakeUrl('/v1/api/channels/ad-fill-rate', { channel_uuid: testSource.id, week_start: '2026-08-24' }), adLoadAuth);
  check('GET ad-fill-rate works with channel_uuid instead of channel_id', res.status === 200);
}

{
  const env = { EPGDOCTOR_USERS: makeFakeKv([testSource]), DB: { prepare() { return { async all() { return { results: [] }; }, bind: () => ({ async all() { return { results: [] }; } }) }; } } };
  const res = await handleV1ChannelQuality({}, env, fakeUrl('/v1/api/channels/quality', { channel_uuid: 'totally-unknown-uuid', range: 'week', week_start: '2026-08-24' }), qualityAuth);
  check('an unknown channel_uuid on any of these routes is rejected with a clear 400, not a silent empty result', res.status === 400);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
