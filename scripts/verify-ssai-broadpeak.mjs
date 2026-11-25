// Broadpeak SSAI integration (2026-09-25) — Cédric: "il faut integrer
// et industrialiser. ajouter a chaque chaine l'option (SSAI brodpeak
// avec le numero de serviceID)... on peut raffiner notre heatmap et
// redescendre à l'heure plutôt que la journée." Covers the whole
// feature end to end: the per-channel serviceId config
// (models/sources.js, routes/sources.js), the Broadpeak API client
// (lib/broadpeak.js), the day×hour grid builder (lib/ssai-heatmap.js),
// and all three read surfaces built on top of them (internal
// GET /channel-ssai-heatmap, partner GET /v1/api/channels/ssai-heatmap,
// and the get_channel_ssai_heatmap MCP tool) — each exercised through
// the same three real states: not configured, configured but Broadpeak
// unreachable, and a genuine success.
//
// Extended the same day, right after shipping the original single-
// serviceId version — Cédric: "chaque chaine avec BPK est donc
// distribuable sur plusieurs plateformes. j'ai des codes service ID
// differents dans ce cas la. voici une liste de plateforme: Rakuten TV;
// Xiaomi TV+, TCL, Plex" — a channel can now carry SEVERAL Broadpeak
// serviceIds, one per distribution platform (models/sources.js's
// broadpeakServices, replacing the old singular broadpeakServiceId).
// This file now also covers: getSourceBroadpeakServices' legacy
// fallback (a channel never touched by the new per-platform editor
// keeps working exactly as before), updateSourceBroadpeakServices'
// wholesale replace, mergeSsaiHeatmaps' combine-across-platforms math,
// and every read surface's new `platform` selection param / `platforms`
// listing / `ssai_by_platform` breakdown.

import { getSourceByChannelId, getSourceBroadpeakServices, updateSourceBroadpeakServices, upsertSource } from '../src/models/sources.js';
import { handleUpdateSource } from '../src/routes/sources.js';
import { fetchBroadpeakConsumption, sumBroadpeakTotals, fetchSsaiCrossReference } from '../src/lib/broadpeak.js';
import { buildSsaiHeatmap, mergeSsaiHeatmaps } from '../src/lib/ssai-heatmap.js';
import { handleGetSsaiHeatmap } from '../src/routes/monetization.js';
import { handleV1ChannelSsaiHeatmap } from '../src/routes/v1-api.js';
import { MCP_TOOLS } from '../src/lib/mcp-server.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv(sources) {
  const store = new Map();
  store.set('sources:index', JSON.stringify(sources.map((s) => s.id)));
  for (const s of sources) store.set(`source:${s.id}`, JSON.stringify(s));
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); },
    _dump(id) { return JSON.parse(store.get(`source:${id}`)); },
  };
}

function fakeUrl(base, params) {
  const u = new URL(base);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return u;
}

const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null };
const restrictedAuth = { authorized: true, isMaster: false, channelIds: ['chanAllowed'] };
const apiFullAuth = { authorized: true, scopes: ['monetization:read'], accessModes: ['api'], keyId: 'k1', label: 'Partner' };
const apiNoScopeAuth = { authorized: true, scopes: [], accessModes: ['api'], keyId: 'k2', label: 'Partner (no scope)' };

// A real, minimal Broadpeak-shaped response — 3 real hourly points
// covering exactly Monday 00h/01h and Tuesday 05h of a real week
// (2026-08-17 is a real Monday), everything else genuinely absent
// (so buildSsaiHeatmap must leave those cells null, not a fake 0).
function fakeBroadpeakBody() {
  return {
    adInsertionsChart: [
      { key: '2026-08-17T00:00:00.000Z', value: 12 },
      { key: '2026-08-17T01:00:00.000Z', value: 0 }, // a REAL zero — Broadpeak explicitly counted no ad event this hour
      { key: '2026-08-18T05:00:00.000Z', value: 7 },
    ],
    adImpressionsChart: [
      { key: '2026-08-17T00:00:00.000Z', value: 11 },
      { key: '2026-08-17T01:00:00.000Z', value: 0 },
      { key: '2026-08-18T05:00:00.000Z', value: 6 },
    ],
  };
}

// A second real, minimal Broadpeak-shaped response — for the second
// platform in a multi-platform channel, deliberately different numbers
// (and a different real hour, Monday 02h) so a combined/merged heatmap
// is genuinely distinguishable from just the first platform's own.
function fakeBroadpeakBody2() {
  return {
    adInsertionsChart: [
      { key: '2026-08-17T00:00:00.000Z', value: 3 },
      { key: '2026-08-17T02:00:00.000Z', value: 5 },
    ],
    adImpressionsChart: [
      { key: '2026-08-17T00:00:00.000Z', value: 2 },
      { key: '2026-08-17T02:00:00.000Z', value: 4 },
    ],
  };
}

// =======================================================================
// lib/broadpeak.js — fetchBroadpeakConsumption
// =======================================================================
{
  const r1 = await fetchBroadpeakConsumption({}, { serviceId: 75008, from: '2026-08-17T00:00:00.000Z', to: '2026-08-24T00:00:00.000Z' });
  check('no BROADPEAK_TOKEN configured -> a real error, not a throw', r1.data === null && /BROADPEAK_TOKEN/.test(r1.error));

  const r2 = await fetchBroadpeakConsumption({ BROADPEAK_TOKEN: 'tok' }, { serviceId: 'not-a-number', from: '2026-08-17T00:00:00.000Z', to: '2026-08-24T00:00:00.000Z' });
  check('a non-numeric serviceId -> a real error, not a throw', r2.data === null && /serviceId/.test(r2.error));

  const r3 = await fetchBroadpeakConsumption({ BROADPEAK_TOKEN: 'tok' }, { serviceId: 75008, from: 'not-a-date', to: '2026-08-24T00:00:00.000Z' });
  check('an unparseable from/to -> a real error, not a throw', r3.data === null && /from\/to/.test(r3.error));

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error('network down'); };
    const r4 = await fetchBroadpeakConsumption({ BROADPEAK_TOKEN: 'tok' }, { serviceId: 75008, from: '2026-08-17T00:00:00.000Z', to: '2026-08-24T00:00:00.000Z' });
    check('a real network failure -> a real error naming it, not a throw', r4.data === null && r4.error.includes('network down'));

    globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => 'invalid token' });
    const r5 = await fetchBroadpeakConsumption({ BROADPEAK_TOKEN: 'tok' }, { serviceId: 75008, from: '2026-08-17T00:00:00.000Z', to: '2026-08-24T00:00:00.000Z' });
    check('a non-200 response -> a real error carrying both the status and the body detail', r5.data === null && r5.error.includes('401') && r5.error.includes('invalid token'));

    globalThis.fetch = async () => ({ ok: true, json: async () => { throw new Error('bad json'); } });
    const r6 = await fetchBroadpeakConsumption({ BROADPEAK_TOKEN: 'tok' }, { serviceId: 75008, from: '2026-08-17T00:00:00.000Z', to: '2026-08-24T00:00:00.000Z' });
    check('an unreadable JSON body -> a real error, not a throw', r6.data === null && /JSON/.test(r6.error));

    let capturedUrl = null;
    let capturedHeaders = null;
    globalThis.fetch = async (url, opts) => {
      capturedUrl = url;
      capturedHeaders = opts.headers;
      return { ok: true, json: async () => fakeBroadpeakBody() };
    };
    const r7 = await fetchBroadpeakConsumption({ BROADPEAK_TOKEN: 'real-token-value' }, { serviceId: 75008, from: '2026-08-17T00:00:00.000Z', to: '2026-08-24T00:00:00.000Z', groupBy: 'hour' });
    check('a real success -> the raw parsed body is returned, no error', r7.error === null && Array.isArray(r7.data.adInsertionsChart));
    check('the real Broadpeak consumption endpoint is called', capturedUrl.startsWith('https://api.broadpeak.io/v1/consumption?'));
    check('serviceIds/from/to/groupBy are all genuinely passed as query params', capturedUrl.includes('serviceIds=75008') && capturedUrl.includes('groupBy=hour') && capturedUrl.includes(encodeURIComponent('2026-08-17T00:00:00.000Z')));
    check('the Bearer token is sent, never anything else, and never logged into the URL itself', capturedHeaders.Authorization === 'Bearer real-token-value' && !capturedUrl.includes('real-token-value'));
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// =======================================================================
// lib/broadpeak.js — sumBroadpeakTotals
// =======================================================================
{
  const totals = sumBroadpeakTotals(fakeBroadpeakBody());
  check('sumBroadpeakTotals sums every real point, including real zeros', totals.insertions === 19 && totals.impressions === 17);
  check('a null body sums to real zeros, never a throw', JSON.stringify(sumBroadpeakTotals(null)) === JSON.stringify({ insertions: 0, impressions: 0 }));
  check('a body with missing chart fields sums to real zeros for those fields, never a throw', JSON.stringify(sumBroadpeakTotals({})) === JSON.stringify({ insertions: 0, impressions: 0 }));
}

// =======================================================================
// lib/broadpeak.js — fetchSsaiCrossReference
// Cédric, 2026-09-25, right after confirming the Broadpeak integration
// works in production: "il faut du coup revoir MCP et api pour prendre
// en compte cela et retourner des infos differentes selon les
// demandes" — get_channel_monetization and get_channel_ad_load (REST +
// MCP) now cross-reference real Broadpeak activity against their own
// period, via this one shared helper. Extended the same day for
// multi-platform channels: `totals` stays a single combined number,
// and `by_platform` is the new additive per-platform breakdown.
// =======================================================================
{
  const noKv = await fetchSsaiCrossReference({}, 'chan1', { start: '2026-08-17', end: '2026-08-18' });
  check('no EPGDOCTOR_USERS at all -> not configured, never a throw', noKv.configured === false && noKv.warning === null && noKv.totals === null && noKv.by_platform === null);

  // A single-platform channel, still on the legacy broadpeakServiceId
  // field (never touched by the newer per-platform editor) — must keep
  // working exactly as before, purely via getSourceBroadpeakServices'
  // fallback.
  const kv = makeFakeKv([{ id: 'src1', channelId: 'chan1', broadpeakServiceId: 75008 }]);
  const noPeriod = await fetchSsaiCrossReference({ EPGDOCTOR_USERS: kv }, 'chan1', null);
  check('configured (legacy field) but no period given -> configured true (a cheap KV-only check), totals/warning/by_platform all null (nothing to compare, not an error)', noPeriod.configured === true && noPeriod.totals === null && noPeriod.warning === null && noPeriod.by_platform === null);

  const notConfiguredKv = makeFakeKv([{ id: 'src2', channelId: 'chan2', broadpeakServiceId: null }]);
  const notConfigured = await fetchSsaiCrossReference({ EPGDOCTOR_USERS: notConfiguredKv }, 'chan2', { start: '2026-08-17', end: '2026-08-18' });
  check('no serviceId/broadpeakServices at all on the source -> not configured even with a real period given', notConfigured.configured === false && notConfigured.totals === null && notConfigured.by_platform === null);

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => fakeBroadpeakBody() });
    const success = await fetchSsaiCrossReference({ EPGDOCTOR_USERS: kv, BROADPEAK_TOKEN: 'tok' }, 'chan1', { start: '2026-08-17', end: '2026-08-18' });
    check('configured (legacy field) + a real period + Broadpeak answers -> real summed totals, no warning', success.configured === true && success.warning === null && success.totals.insertions === 19 && success.totals.impressions === 17);
    check('by_platform carries exactly one entry, unnamed platform (the legacy fallback), matching totals', success.by_platform.length === 1 && success.by_platform[0].platform === null && success.by_platform[0].service_id === 75008 && success.by_platform[0].warning === null && success.by_platform[0].totals.insertions === 19);
  } finally {
    globalThis.fetch = originalFetch;
  }

  const originalFetch2 = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error('network down'); };
    const unreachable = await fetchSsaiCrossReference({ EPGDOCTOR_USERS: kv, BROADPEAK_TOKEN: 'tok' }, 'chan1', { start: '2026-08-17', end: '2026-08-18' });
    check('configured + a real period but Broadpeak unreachable -> configured stays true, totals null, a real warning explains why', unreachable.configured === true && unreachable.totals === null && typeof unreachable.warning === 'string' && unreachable.warning.length > 0);
    check('by_platform still reports the one failed platform individually', unreachable.by_platform.length === 1 && unreachable.by_platform[0].totals === null && unreachable.by_platform[0].warning.includes('network down'));
  } finally {
    globalThis.fetch = originalFetch2;
  }

  // A real multi-platform channel — Rakuten TV + Xiaomi TV+, Cédric's
  // own named examples. Exercises the genuinely new part: totals summed
  // ONLY from the platform that succeeds, a warning naming just the
  // platform that failed (never sinking the whole response), and
  // by_platform reporting both individually.
  const multiKv = makeFakeKv([{ id: 'src3', channelId: 'chan3', broadpeakServices: [{ platform: 'Rakuten TV', serviceId: 111 }, { platform: 'Xiaomi TV+', serviceId: 222 }] }]);
  const originalFetch3 = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes('serviceIds=111')) return { ok: true, json: async () => fakeBroadpeakBody() };
      return { ok: false, status: 503, text: async () => 'temporarily down' };
    };
    const partial = await fetchSsaiCrossReference({ EPGDOCTOR_USERS: multiKv, BROADPEAK_TOKEN: 'tok' }, 'chan3', { start: '2026-08-17', end: '2026-08-18' });
    check('multi-platform, one succeeds/one fails -> configured true, totals summed from the succeeded platform only', partial.configured === true && partial.totals.insertions === 19 && partial.totals.impressions === 17);
    check('the top-level warning names only the FAILED platform (Xiaomi TV+), never the one that succeeded', partial.warning.includes('Xiaomi TV+') && !partial.warning.includes('Rakuten TV :'));
    check('by_platform reports both platforms individually, each with its own real state', partial.by_platform.length === 2
      && partial.by_platform.find((p) => p.platform === 'Rakuten TV').totals.insertions === 19
      && partial.by_platform.find((p) => p.platform === 'Xiaomi TV+').totals === null
      && partial.by_platform.find((p) => p.platform === 'Xiaomi TV+').warning.includes('503'));

    globalThis.fetch = async (url) => {
      if (String(url).includes('serviceIds=111')) return { ok: true, json: async () => fakeBroadpeakBody() };
      return { ok: true, json: async () => fakeBroadpeakBody2() };
    };
    const bothSucceed = await fetchSsaiCrossReference({ EPGDOCTOR_USERS: multiKv, BROADPEAK_TOKEN: 'tok' }, 'chan3', { start: '2026-08-17', end: '2026-08-18' });
    check('multi-platform, both succeed -> totals is the real combined sum across every platform, no warning', bothSucceed.configured === true && bothSucceed.warning === null && bothSucceed.totals.insertions === 19 + 8 && bothSucceed.totals.impressions === 17 + 6);
  } finally {
    globalThis.fetch = originalFetch3;
  }
}

// =======================================================================
// lib/ssai-heatmap.js — buildSsaiHeatmap
// =======================================================================
{
  const weekStartMs = Date.parse('2026-08-17T00:00:00.000Z'); // a real Monday
  const body = fakeBroadpeakBody();
  const heatmap = buildSsaiHeatmap({ insertionsChart: body.adInsertionsChart, impressionsChart: body.adImpressionsChart }, weekStartMs);

  check('7 day labels, one per row', heatmap.days.length === 7);
  check('each grid is a real 7x24', heatmap.insertions.length === 7 && heatmap.insertions.every((row) => row.length === 24) && heatmap.impressions.length === 7 && heatmap.impressions.every((row) => row.length === 24));
  check('Monday 00h genuinely placed at [0][0]', heatmap.insertions[0][0] === 12 && heatmap.impressions[0][0] === 11);
  check('a REAL zero (Broadpeak explicitly counted none) is preserved as 0, not null', heatmap.insertions[0][1] === 0);
  check('Tuesday 05h genuinely placed at [1][5]', heatmap.insertions[1][5] === 7);
  check('an hour Broadpeak never returned a point for is null, not a fake 0 — the real distinction this builder exists for', heatmap.insertions[0][2] === null && heatmap.insertions[6][23] === null);

  const outsideWeek = buildSsaiHeatmap({
    insertionsChart: [{ key: '2026-08-01T00:00:00.000Z', value: 99 }], // a real point, but from a week BEFORE the requested one
    impressionsChart: [],
  }, weekStartMs);
  check('a real point outside the requested week is genuinely ignored, not misplaced into the wrong cell', outsideWeek.insertions.flat().every((v) => v === null));
}

// =======================================================================
// lib/ssai-heatmap.js — mergeSsaiHeatmaps
// Cédric, 2026-09-25: "chaque chaine avec BPK est donc distribuable sur
// plusieurs plateformes" — this is the combine-across-platforms math
// behind the heatmap's default "toutes les plateformes" view.
// =======================================================================
{
  const weekStartMs = Date.parse('2026-08-17T00:00:00.000Z');
  const body1 = fakeBroadpeakBody();
  const body2 = fakeBroadpeakBody2();
  const hm1 = buildSsaiHeatmap({ insertionsChart: body1.adInsertionsChart, impressionsChart: body1.adImpressionsChart }, weekStartMs);
  const hm2 = buildSsaiHeatmap({ insertionsChart: body2.adInsertionsChart, impressionsChart: body2.adImpressionsChart }, weekStartMs);

  check('an empty array -> null, nothing to combine', mergeSsaiHeatmaps([]) === null);
  check('a single heatmap is returned as-is (no pointless copy/merge work)', mergeSsaiHeatmaps([hm1]) === hm1);

  const merged = mergeSsaiHeatmaps([hm1, hm2]);
  check('a cell both platforms reported (Monday 00h) sums to the real combined total, never just one platform’s own', merged.insertions[0][0] === 12 + 3 && merged.impressions[0][0] === 11 + 2);
  check('a cell only ONE platform reported (Monday 01h, a real 0 from platform 1 only) keeps that platform’s own real value, not null', merged.insertions[0][1] === 0 && merged.impressions[0][1] === 0);
  check('a cell only the OTHER platform reported (Monday 02h, platform 2 only) is genuinely picked up, not dropped', merged.insertions[0][2] === 5 && merged.impressions[0][2] === 4);
  check('Tuesday 05h (platform 1 only) still carries its own real value through the merge', merged.insertions[1][5] === 7);
  check('an hour NEITHER platform reported stays null, not a fake 0', merged.insertions[0][3] === null && merged.insertions[6][23] === null);
  check('day labels are carried through from the first heatmap', merged.days.length === 7 && merged.days[0] === hm1.days[0]);
}

// =======================================================================
// models/sources.js — getSourceBroadpeakServices / getSourceByChannelId
// =======================================================================
{
  check('no source at all -> []', JSON.stringify(getSourceBroadpeakServices(null)) === '[]');
  check('a source with neither field -> []', JSON.stringify(getSourceBroadpeakServices({ id: 'x' })) === '[]');
  check('a source with only the legacy broadpeakServiceId -> one unnamed fallback entry', JSON.stringify(getSourceBroadpeakServices({ broadpeakServiceId: 75008 })) === JSON.stringify([{ platform: null, serviceId: 75008 }]));
  check('a source with a real, non-empty broadpeakServices array -> that array wins, legacy field ignored entirely', JSON.stringify(getSourceBroadpeakServices({ broadpeakServiceId: 999, broadpeakServices: [{ platform: 'Rakuten TV', serviceId: 111 }] })) === JSON.stringify([{ platform: 'Rakuten TV', serviceId: 111 }]));
  check('an EMPTY broadpeakServices array falls back to the legacy field, not to []', JSON.stringify(getSourceBroadpeakServices({ broadpeakServiceId: 75008, broadpeakServices: [] })) === JSON.stringify([{ platform: null, serviceId: 75008 }]));
  check('a malformed entry (non-numeric serviceId) is dropped, not thrown on, without corrupting the rest', JSON.stringify(getSourceBroadpeakServices({ broadpeakServices: [{ platform: 'Rakuten TV', serviceId: 'oops' }, { platform: 'TCL', serviceId: 333 }] })) === JSON.stringify([{ platform: 'TCL', serviceId: 333 }]));
  check('a platform name is trimmed', JSON.stringify(getSourceBroadpeakServices({ broadpeakServices: [{ platform: '  Plex  ', serviceId: 444 }] })) === JSON.stringify([{ platform: 'Plex', serviceId: 444 }]));

  const kv = makeFakeKv([
    { id: 'src1', url: 'https://a.test', name: 'Adrenaline', channelId: 'ADRENALINE SPICA LIFE', lastCheckedAt: '2026-09-20T00:00:00.000Z', broadpeakServiceId: null, broadpeakServices: [] },
    { id: 'src2', url: 'https://b.test', name: 'Other', channelId: 'chanB', lastCheckedAt: '2026-09-21T00:00:00.000Z' },
  ]);

  const updated = await updateSourceBroadpeakServices(kv, 'src1', [{ platform: 'Rakuten TV', serviceId: 75008 }]);
  check('updateSourceBroadpeakServices stores the real array wholesale', JSON.stringify(updated.broadpeakServices) === JSON.stringify([{ platform: 'Rakuten TV', serviceId: 75008 }]));

  const cleared = await updateSourceBroadpeakServices(kv, 'src1', []);
  check('passing an empty array genuinely clears every configured platform back to none', JSON.stringify(cleared.broadpeakServices) === '[]');

  const missing = await updateSourceBroadpeakServices(kv, 'does-not-exist', [{ platform: 'X', serviceId: 1 }]);
  check('an unknown source id -> null, not a throw', missing === null);

  await updateSourceBroadpeakServices(kv, 'src1', [{ platform: 'Rakuten TV', serviceId: 75008 }, { platform: 'Xiaomi TV+', serviceId: 75012 }]);
  const found = await getSourceByChannelId(kv, 'ADRENALINE SPICA LIFE');
  check('getSourceByChannelId finds the real matching source by its provider channel_id, with the full broadpeakServices array intact', found && found.id === 'src1' && found.broadpeakServices.length === 2);

  const notFound = await getSourceByChannelId(kv, 'no-such-channel');
  check('an unknown channel_id -> null, not a throw', notFound === null);

  const noChannelId = await getSourceByChannelId(kv, null);
  check('a falsy channel_id -> null immediately, no KV round-trip needed', noChannelId === null);

  // Two sources sharing the same provider channel_id (a feed that
  // moved hosting URL) — most-recently-checked wins, same tie-break as
  // resolveChannelUuid's own real convention.
  await kv.put('sources:index', JSON.stringify(['src1', 'src2', 'src3']));
  await kv.put('source:src3', JSON.stringify({ id: 'src3', url: 'https://c.test', name: 'Adrenaline (new URL)', channelId: 'ADRENALINE SPICA LIFE', lastCheckedAt: '2026-09-24T00:00:00.000Z', broadpeakServices: [{ platform: 'TCL', serviceId: 999 }] }));
  const mostRecent = await getSourceByChannelId(kv, 'ADRENALINE SPICA LIFE');
  check('with two sources sharing a channel_id, the most recently checked one wins', mostRecent.id === 'src3' && JSON.stringify(getSourceBroadpeakServices(mostRecent)) === JSON.stringify([{ platform: 'TCL', serviceId: 999 }]));
}

// =======================================================================
// models/sources.js — upsertSource must never silently wipe a
// configured broadpeakServices/broadpeakServiceId on a routine EPG
// re-check (same regression class as logoUrl/playerUrl already guard
// against)
// =======================================================================
{
  const kv = makeFakeKv([]);
  const created = await upsertSource(kv, { url: 'https://a.test', name: 'Adrenaline', provider: 'OKAST', format: 'xmltv', channelId: 'ADRENALINE SPICA LIFE' });
  check('a brand-new source starts with broadpeakServiceId: null and broadpeakServices: []', created.broadpeakServiceId === null && JSON.stringify(created.broadpeakServices) === '[]');

  await updateSourceBroadpeakServices(kv, created.id, [{ platform: 'Rakuten TV', serviceId: 75008 }]);
  const reChecked = await upsertSource(kv, { url: 'https://a.test', name: 'Adrenaline', provider: 'OKAST', format: 'xmltv', channelId: 'ADRENALINE SPICA LIFE' });
  check('a routine re-check (upsertSource) never resets a configured broadpeakServices array', JSON.stringify(reChecked.broadpeakServices) === JSON.stringify([{ platform: 'Rakuten TV', serviceId: 75008 }]));
}

// =======================================================================
// routes/sources.js — PATCH /sources/:id accepting broadpeak_services
// =======================================================================
{
  const kv = makeFakeKv([{ id: 'src1', url: 'https://a.test', name: 'Adrenaline', channelId: 'chan1', broadpeakServiceId: null, broadpeakServices: [] }]);
  const env = { EPGDOCTOR_USERS: kv };
  const fakeRequest = (body) => ({ json: async () => body });

  const res1 = await handleUpdateSource(fakeRequest({ broadpeak_services: [{ platform: 'Rakuten TV', service_id: 75008 }] }), env, '/sources/src1');
  const body1 = await res1.json();
  check('PATCH with a real broadpeak_services array -> 200 and the stored value echoed back (camelCase serviceId)', res1.status === 200 && JSON.stringify(body1.broadpeakServices) === JSON.stringify([{ platform: 'Rakuten TV', serviceId: 75008 }]));

  const res1b = await handleUpdateSource(fakeRequest({ broadpeak_services: [{ platform: 'Rakuten TV', service_id: 75008 }, { platform: 'Xiaomi TV+', service_id: 75012 }] }), env, '/sources/src1');
  const body1b = await res1b.json();
  check('PATCH replaces the array wholesale — several platforms at once, in order', res1b.status === 200 && body1b.broadpeakServices.length === 2 && body1b.broadpeakServices[1].platform === 'Xiaomi TV+');

  const res2 = await handleUpdateSource(fakeRequest({ broadpeak_services: 'not-an-array' }), env, '/sources/src1');
  check('a non-array broadpeak_services -> a clear 400, never silently stored', res2.status === 400);

  const res3 = await handleUpdateSource(fakeRequest({ broadpeak_services: [{ platform: '', service_id: 75008 }] }), env, '/sources/src1');
  check('an entry with a blank platform name -> a clear 400 naming the problem, never silently stored', res3.status === 400);

  const res4 = await handleUpdateSource(fakeRequest({ broadpeak_services: [{ platform: 'Rakuten TV', service_id: 'not-a-number' }] }), env, '/sources/src1');
  check('an entry with a non-numeric service_id -> a clear 400 naming which platform failed', res4.status === 400 && (await res4.json()).error.includes('Rakuten TV'));

  const res5 = await handleUpdateSource(fakeRequest({ broadpeak_services: [] }), env, '/sources/src1');
  const body5 = await res5.json();
  check('PATCH with broadpeak_services: [] genuinely clears every configured platform', res5.status === 200 && JSON.stringify(body5.broadpeakServices) === '[]');

  const res6 = await handleUpdateSource(fakeRequest({}), env, '/sources/src1');
  check('an empty body (no logo_url/player_url/broadpeak_services at all) -> 400', res6.status === 400);
}

// =======================================================================
// routes/monetization.js — GET /channel-ssai-heatmap
// =======================================================================
{
  // Not configured — the overwhelmingly common real case.
  const kv = makeFakeKv([{ id: 'src1', url: 'https://a.test', name: 'Other Channel', channelId: 'chanAllowed', broadpeakServices: [] }]);
  const env = { EPGDOCTOR_USERS: kv };
  const res = await handleGetSsaiHeatmap({}, env, fakeUrl('http://x/channel-ssai-heatmap', { channel_id: 'chanAllowed', week_start: '2026-08-17' }), unrestrictedAuth);
  const body = await res.json();
  check('no platforms configured -> 200, heatmap null, ssai_configured false (not an error), platforms empty', res.status === 200 && body.heatmap === null && body.ssai_configured === false && JSON.stringify(body.platforms) === '[]');
}
{
  const missing = await handleGetSsaiHeatmap({}, { EPGDOCTOR_USERS: makeFakeKv([]) }, fakeUrl('http://x/channel-ssai-heatmap', { channel_id: 'chanAllowed' }), unrestrictedAuth);
  check('missing week_start -> 400', missing.status === 400);

  const forbidden = await handleGetSsaiHeatmap({}, { EPGDOCTOR_USERS: makeFakeKv([]) }, fakeUrl('http://x/channel-ssai-heatmap', { channel_id: 'chanForbidden', week_start: '2026-08-17' }), restrictedAuth);
  check('a channel outside the restricted auth’s allowlist -> 403', forbidden.status === 403);
}
{
  // Configured (single, legacy-field platform), but Broadpeak itself is unreachable right now.
  const kv = makeFakeKv([{ id: 'src1', url: 'https://a.test', name: 'Adrenaline', channelId: 'chanAllowed', broadpeakServiceId: 75008 }]);
  const env = { EPGDOCTOR_USERS: kv, BROADPEAK_TOKEN: 'tok' };
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error('broadpeak down'); };
    const res = await handleGetSsaiHeatmap({}, env, fakeUrl('http://x/channel-ssai-heatmap', { channel_id: 'chanAllowed', week_start: '2026-08-17' }), unrestrictedAuth);
    const body = await res.json();
    check('configured but Broadpeak unreachable -> still 200, heatmap null, ssai_configured TRUE (distinct from not-configured), warning explains why', res.status === 200 && body.heatmap === null && body.ssai_configured === true && body.ssai_warning.includes('broadpeak down'));
  } finally {
    globalThis.fetch = originalFetch;
  }
}
{
  // Configured (single, legacy-field platform), real success.
  const kv = makeFakeKv([{ id: 'src1', url: 'https://a.test', name: 'Adrenaline', channelId: 'chanAllowed', broadpeakServiceId: 75008 }]);
  const env = { EPGDOCTOR_USERS: kv, BROADPEAK_TOKEN: 'tok' };
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => fakeBroadpeakBody() });
    const res = await handleGetSsaiHeatmap({}, env, fakeUrl('http://x/channel-ssai-heatmap', { channel_id: 'chanAllowed', week_start: '2026-08-17' }), unrestrictedAuth);
    const body = await res.json();
    check('a real success -> 200, a real heatmap, no service_id field anymore, platforms/platform describe the single unnamed legacy platform', res.status === 200 && body.heatmap !== null && body.service_id === undefined && JSON.stringify(body.platforms) === JSON.stringify([null]) && body.platform === 'all');
    check('the real heatmap reflects the real Broadpeak points', body.heatmap.insertions[0][0] === 12);
  } finally {
    globalThis.fetch = originalFetch;
  }
}
{
  // A real multi-platform channel — combined ('all') vs one named
  // platform vs an unknown platform name.
  const kv = makeFakeKv([{ id: 'src1', url: 'https://a.test', name: 'Adrenaline', channelId: 'chanAllowed', broadpeakServices: [{ platform: 'Rakuten TV', serviceId: 111 }, { platform: 'Xiaomi TV+', serviceId: 222 }] }]);
  const env = { EPGDOCTOR_USERS: kv, BROADPEAK_TOKEN: 'tok' };
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes('serviceIds=111')) return { ok: true, json: async () => fakeBroadpeakBody() };
      return { ok: true, json: async () => fakeBroadpeakBody2() };
    };
    const combined = await handleGetSsaiHeatmap({}, env, fakeUrl('http://x/channel-ssai-heatmap', { channel_id: 'chanAllowed', week_start: '2026-08-17' }), unrestrictedAuth);
    const combinedBody = await combined.json();
    check('no platform param (defaults to combining every configured platform) -> platform:"all", platforms lists both, heatmap is the real merged total', combined.status === 200 && combinedBody.platform === 'all' && JSON.stringify(combinedBody.platforms) === JSON.stringify(['Rakuten TV', 'Xiaomi TV+']) && combinedBody.heatmap.insertions[0][0] === 12 + 3);

    const single = await handleGetSsaiHeatmap({}, env, fakeUrl('http://x/channel-ssai-heatmap', { channel_id: 'chanAllowed', week_start: '2026-08-17', platform: 'Xiaomi TV+' }), unrestrictedAuth);
    const singleBody = await single.json();
    check('platform=Xiaomi TV+ -> platform echoed back, heatmap reflects ONLY that platform’s own real numbers, never the combined total', single.status === 200 && singleBody.platform === 'Xiaomi TV+' && singleBody.heatmap.insertions[0][0] === 3);

    const invalid = await handleGetSsaiHeatmap({}, env, fakeUrl('http://x/channel-ssai-heatmap', { channel_id: 'chanAllowed', week_start: '2026-08-17', platform: 'Not A Real Platform' }), unrestrictedAuth);
    const invalidBody = await invalid.json();
    check('an unknown platform name -> a clear 400 naming the configured platforms, never a silent empty heatmap', invalid.status === 400 && invalidBody.error.includes('Rakuten TV') && invalidBody.error.includes('Xiaomi TV+'));
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// =======================================================================
// routes/v1-api.js — GET /v1/api/channels/ssai-heatmap
// =======================================================================
{
  const kv = makeFakeKv([{ id: 'src1', url: 'https://a.test', name: 'Adrenaline', channelId: 'chan1', broadpeakServices: [{ platform: 'Rakuten TV', serviceId: 75008 }] }]);

  const denied = await handleV1ChannelSsaiHeatmap({}, { EPGDOCTOR_USERS: kv }, fakeUrl('http://x/v1/api/channels/ssai-heatmap', { channel_id: 'chan1', week_start: '2026-08-17' }), apiNoScopeAuth);
  check('a key without monetization:read is denied with a clear 403', denied.status === 403);

  const missingWeek = await handleV1ChannelSsaiHeatmap({}, { EPGDOCTOR_USERS: kv }, fakeUrl('http://x/v1/api/channels/ssai-heatmap', { channel_id: 'chan1' }), apiFullAuth);
  check('missing week_start -> 400', missingWeek.status === 400);

  // A bare channel_id is passed straight through unvalidated — same
  // convention as handleV1ChannelAdFillRate/resolveChannelId (models/sources.js):
  // it's not required to already be a memorized source, so an unknown
  // one still resolves, just ends up not-configured (200), not a 400.
  const unknownChannelId = await handleV1ChannelSsaiHeatmap({}, { EPGDOCTOR_USERS: kv }, fakeUrl('http://x/v1/api/channels/ssai-heatmap', { channel_id: 'no-such-channel', week_start: '2026-08-17' }), apiFullAuth);
  check('an unknown (but syntactically valid) channel_id is never rejected — it just resolves to not-configured', unknownChannelId.status === 200);

  // channel_uuid IS resolved against KV (getSourceById), so an unknown
  // one is a real, clear 400 — mirrors verify-v1-api-routes.mjs's own
  // "unknown channel_uuid" check for handleV1ChannelPrograms.
  const unknownUuid = await handleV1ChannelSsaiHeatmap({}, { EPGDOCTOR_USERS: kv }, fakeUrl('http://x/v1/api/channels/ssai-heatmap', { channel_uuid: 'totally-unknown-uuid', week_start: '2026-08-17' }), apiFullAuth);
  check('an unresolvable channel_uuid -> a clear 400', unknownUuid.status === 400);

  const notConfiguredKv = makeFakeKv([{ id: 'src2', url: 'https://b.test', name: 'Other', channelId: 'chan2', broadpeakServices: [] }]);
  const notConfigured = await handleV1ChannelSsaiHeatmap({}, { EPGDOCTOR_USERS: notConfiguredKv }, fakeUrl('http://x/v1/api/channels/ssai-heatmap', { channel_id: 'chan2', week_start: '2026-08-17' }), apiFullAuth);
  const notConfiguredBody = await notConfigured.json();
  check('not configured -> 200, data.heatmap null, meta.ssai_configured false', notConfigured.status === 200 && notConfiguredBody.data.heatmap === null && notConfiguredBody.meta.ssai_configured === false);

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => fakeBroadpeakBody() });
    const env = { EPGDOCTOR_USERS: kv, BROADPEAK_TOKEN: 'tok' };
    const res = await handleV1ChannelSsaiHeatmap({}, env, fakeUrl('http://x/v1/api/channels/ssai-heatmap', { channel_id: 'chan1', week_start: '2026-08-17' }), apiFullAuth);
    const body = await res.json();
    check('a real success -> 200, envelope shaped like every other v1 endpoint (data/meta), no data.service_id anymore, platforms/platform instead', res.status === 200 && body.data.heatmap !== null && body.meta.ssai_configured === true && body.data.service_id === undefined && JSON.stringify(body.data.platforms) === JSON.stringify(['Rakuten TV']) && body.data.platform === 'all');
  } finally {
    globalThis.fetch = originalFetch;
  }

  const url2 = fakeUrl('http://x/v1/api/channels/ssai-heatmap', { channel_uuid: 'src1', week_start: '2026-08-17' });
  const originalFetch2 = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => fakeBroadpeakBody() });
    const res = await handleV1ChannelSsaiHeatmap({}, { EPGDOCTOR_USERS: kv, BROADPEAK_TOKEN: 'tok' }, url2, apiFullAuth);
    check('channel_uuid also works, resolved to the real underlying channel_id before the platform lookup', res.status === 200);
  } finally {
    globalThis.fetch = originalFetch2;
  }

  // A real multi-platform channel through the REST surface too — the
  // ?platform= selector and the invalid-platform 400.
  const multiKv = makeFakeKv([{ id: 'src3', url: 'https://c.test', name: 'Multi', channelId: 'chan3', broadpeakServices: [{ platform: 'Rakuten TV', serviceId: 111 }, { platform: 'Xiaomi TV+', serviceId: 222 }] }]);
  const originalFetch3 = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes('serviceIds=111')) return { ok: true, json: async () => fakeBroadpeakBody() };
      return { ok: true, json: async () => fakeBroadpeakBody2() };
    };
    const env3 = { EPGDOCTOR_USERS: multiKv, BROADPEAK_TOKEN: 'tok' };
    const single = await handleV1ChannelSsaiHeatmap({}, env3, fakeUrl('http://x/v1/api/channels/ssai-heatmap', { channel_id: 'chan3', week_start: '2026-08-17', platform: 'Xiaomi TV+' }), apiFullAuth);
    const singleBody = await single.json();
    check('?platform=Xiaomi TV+ -> that platform’s own heatmap only, never the combined total', single.status === 200 && singleBody.data.platform === 'Xiaomi TV+' && singleBody.data.heatmap.insertions[0][0] === 3);

    const invalid = await handleV1ChannelSsaiHeatmap({}, env3, fakeUrl('http://x/v1/api/channels/ssai-heatmap', { channel_id: 'chan3', week_start: '2026-08-17', platform: 'Nope' }), apiFullAuth);
    const invalidBody = await invalid.json();
    check('?platform=<unknown> -> a clear 400 naming the configured platforms', invalid.status === 400 && invalidBody.error.includes('Rakuten TV'));
  } finally {
    globalThis.fetch = originalFetch3;
  }
}

// =======================================================================
// lib/mcp-server.js — get_channel_ssai_heatmap tool
// =======================================================================
{
  const tool = MCP_TOOLS.find((t) => t.name === 'get_channel_ssai_heatmap');
  check('the tool is registered in MCP_TOOLS', Boolean(tool));
  check('it requires the monetization:read scope, same as get_channel_monetization — this is still "ad activity", just from a different real source', tool.scope === 'monetization:read');
  check('week_start is required (no default range like get_channel_ad_load — this always needs one specific week)', tool.inputSchema.required.includes('week_start'));
  check('platform is an accepted optional input, for a channel distributed on several platforms', 'platform' in tool.inputSchema.properties);

  const kv = makeFakeKv([{ id: 'src1', url: 'https://a.test', name: 'Adrenaline', channelId: 'chan1', broadpeakServices: [{ platform: 'Rakuten TV', serviceId: 111 }, { platform: 'Xiaomi TV+', serviceId: 222 }] }]);

  const notConfiguredKv = makeFakeKv([{ id: 'src2', url: 'https://b.test', name: 'Other', channelId: 'chan2', broadpeakServices: [] }]);
  const r1 = await tool.handler({ EPGDOCTOR_USERS: notConfiguredKv }, { channel_id: 'chan2', week_start: '2026-08-17' });
  check('not configured -> a real result, not an isError — this is a normal state, not a tool failure', r1.ssai_configured === false && r1.heatmap === null);

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes('serviceIds=111')) return { ok: true, json: async () => fakeBroadpeakBody() };
      return { ok: true, json: async () => fakeBroadpeakBody2() };
    };
    const r2 = await tool.handler({ EPGDOCTOR_USERS: kv, BROADPEAK_TOKEN: 'tok' }, { channel_id: 'chan1', week_start: '2026-08-17' });
    check('a real success through the MCP tool, no platform arg -> the combined heatmap across both platforms, platforms lists both, no service_id field anymore', r2.heatmap !== null && r2.service_id === undefined && JSON.stringify(r2.platforms) === JSON.stringify(['Rakuten TV', 'Xiaomi TV+']) && r2.platform === 'all' && r2.ssai_configured === true && r2.heatmap.insertions[0][0] === 12 + 3);

    const r3 = await tool.handler({ EPGDOCTOR_USERS: kv, BROADPEAK_TOKEN: 'tok' }, { channel_id: 'chan1', week_start: '2026-08-17', platform: 'Rakuten TV' });
    check('a platform arg selects exactly that platform’s own numbers', r3.platform === 'Rakuten TV' && r3.heatmap.insertions[0][0] === 12);

    let threw = null;
    try {
      await tool.handler({ EPGDOCTOR_USERS: kv, BROADPEAK_TOKEN: 'tok' }, { channel_id: 'chan1', week_start: '2026-08-17', platform: 'Not Configured' });
    } catch (e) {
      threw = e;
    }
    check('an unknown platform name throws a real McpToolError naming the configured platforms, not a silent empty result', threw && /Rakuten TV/.test(threw.message) && /Xiaomi TV\+/.test(threw.message));
  } finally {
    globalThis.fetch = originalFetch;
  }
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
