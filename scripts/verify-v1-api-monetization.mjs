// GET /v1/api/channels/monetization — Cédric, 2026-09-25: "il faut
// mettre a jour nos apis web et le MCP afin de pouvoir exposer (en
// lecture) les nouvelles données de monetisation et els outils."
// Real revenue data (imported partner reports — Rakuten today), never
// to be confused with get_channel_ad_load's scheduled/structural avail
// inventory. Mirrors verify-v1-api-channel-context.mjs's own fake
// KV/D1 harness pattern.

import { handleV1ChannelMonetization } from '../src/routes/v1-api.js';
import { PLATFORM_LABELS } from '../src/lib/monetization.js';

function makeFakeKv(sources) {
  const ids = sources.map((s, i) => s.id || 'src-' + i);
  return {
    async get(key) {
      if (key === 'sources:index') return JSON.stringify(ids);
      const m = /^source:(.+)$/.exec(key);
      if (m) {
        const idx = ids.indexOf(m[1]);
        return idx !== -1 ? JSON.stringify(sources[idx]) : null;
      }
      return null;
    },
  };
}

function makeFakeD1({ rows = [] } = {}) {
  return {
    prepare(sql) {
      const isDaily = /FROM monetization_daily WHERE channel_id = \?/.test(sql) && !/SELECT DISTINCT/.test(sql);
      const isPlatforms = /SELECT DISTINCT platform FROM monetization_daily/.test(sql);
      const hasPlatformFilter = /AND platform = \?/.test(sql);
      return {
        bind(...args) {
          return {
            async all() {
              if (isDaily) {
                const [channelId, platform] = args;
                let results = rows.filter((r) => r.channel_id === channelId);
                if (hasPlatformFilter && platform) results = results.filter((r) => r.platform === platform);
                return { results };
              }
              if (isPlatforms) {
                const [channelId] = args;
                const platforms = [...new Set(rows.filter((r) => r.channel_id === channelId).map((r) => r.platform))].sort();
                return { results: platforms.map((platform) => ({ platform })) };
              }
              return { results: [] };
            },
          };
        },
      };
    },
  };
}

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const auth = { authorized: true, accessModes: ['api'], scopes: ['monetization:read'], keyId: 'k1', label: 'test' };
function fakeRequest() {
  return { headers: { get: () => null } };
}

// =======================================================================
// Missing scope -> 403, never leaks data
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]), DB: makeFakeD1({}) };
  const noScopeAuth = { authorized: true, accessModes: ['api'], scopes: [], keyId: 'k1', label: 'test' };
  const url = new URL('http://x/v1/api/channels/monetization?channel_id=chan1');
  const res = await handleV1ChannelMonetization(fakeRequest(), env, url, noScopeAuth);
  check('missing monetization:read scope -> 403', res.status === 403);
}

// =======================================================================
// Unknown channel_id (as opposed to channel_uuid) -> a real 200 with
// stats:null, never an error — resolveChannelIdOrError only rejects a
// channel_id that resolves to nothing at all (i.e. neither channel_id
// nor channel_uuid supplied), it does no existence check against real
// stored sources when channel_id itself is given directly. This
// mirrors the SAME established convention as its sibling endpoints
// (handleV1ChannelQuality, handleV1ChannelHeatmap, handleV1ChannelAdLoad
// — none of which do a stricter existence check either); only
// handleV1ChannelContext deliberately layers its own extra
// CHANNEL_NOT_FOUND check on top, a documented exception for that one
// endpoint's own stricter Ad Server contract, not the general rule.
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'other_chan' }]), DB: makeFakeD1({}) };
  const url = new URL('http://x/v1/api/channels/monetization?channel_id=unknown_chan');
  const res = await handleV1ChannelMonetization(fakeRequest(), env, url, auth);
  const body = await res.json();
  check('an unrecognized channel_id still succeeds, matching the sibling quality/heatmap/ad-load endpoints’ own convention', res.status === 200);
  check('stats is honestly null for a channel_id with no real imported rows', body.data.stats === null);
}

// =======================================================================
// No D1 configured -> the shared requireD1 500, not a crash
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]) };
  const url = new URL('http://x/v1/api/channels/monetization?channel_id=chan1');
  const res = await handleV1ChannelMonetization(fakeRequest(), env, url, auth);
  check('no D1 binding -> a real 500, not a throw', res.status === 500);
}

// =======================================================================
// A channel with genuinely no imported rows -> stats: null, not a 404 or crash — "no revenue yet" is a valid, common state
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]), DB: makeFakeD1({ rows: [] }) };
  const url = new URL('http://x/v1/api/channels/monetization?channel_id=chan1');
  const res = await handleV1ChannelMonetization(fakeRequest(), env, url, auth);
  const body = await res.json();
  check('a channel with no imported monetization rows still succeeds', res.status === 200);
  check('stats is honestly null, never a fabricated empty-looking object', body.data.stats === null);
  check('platforms is a real empty array, not null/undefined', Array.isArray(body.data.platforms) && body.data.platforms.length === 0);
  check('platform_labels matches the real shared PLATFORM_LABELS map value-for-value (a fresh object post-JSON-round-trip, so compared by content not reference)', JSON.stringify(body.data.platform_labels) === JSON.stringify(PLATFORM_LABELS));
  check('meta.platform defaults to "all" when not supplied', body.meta.platform === 'all');
}

// =======================================================================
// Real rows -> real computed stats, correctly shaped, platform defaulting to "all"
// =======================================================================
{
  const rows = [
    { channel_id: 'chan1', platform: 'rakuten', provider_name: 'Rakuten', report_date: '2026-09-01', market: 'FR', device_type: 'CTV', currency: 'EUR', plays: 100, impressions: 90, gross_revenue: 12.5, operating_cost: 2.5, net_revenue: 10, revenue_share: null, source_content_id: null, source_content_title: null },
    { channel_id: 'chan1', platform: 'rakuten', provider_name: 'Rakuten', report_date: '2026-09-02', market: 'FR', device_type: 'Mobile', currency: 'EUR', plays: 50, impressions: 45, gross_revenue: 6, operating_cost: 1, net_revenue: 5, revenue_share: null, source_content_id: null, source_content_title: null },
    { channel_id: 'chan9', platform: 'pluto_tv', provider_name: 'Pluto TV', report_date: '2026-09-01', market: 'US', device_type: 'CTV', currency: 'USD', plays: 999, impressions: 999, gross_revenue: 999, operating_cost: 0, net_revenue: 999, revenue_share: null, source_content_id: null, source_content_title: null }, // a different channel — must never leak into chan1's results
  ];
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]), DB: makeFakeD1({ rows }) };
  const url = new URL('http://x/v1/api/channels/monetization?channel_id=chan1');
  const res = await handleV1ChannelMonetization(fakeRequest(), env, url, auth);
  const body = await res.json();

  check('the request succeeds', res.status === 200);
  check('stats is real, not null, once rows exist', body.data.stats !== null);
  check('totals.net_revenue is the real sum, correctly scoped to chan1 only (never chan9’s 999)', body.data.stats.totals.net_revenue === 15);
  check('period covers the real real date span', body.data.stats.period.start === '2026-09-01' && body.data.stats.period.end === '2026-09-02');
  check('daily_series has one entry per real distinct date', body.data.stats.daily_series.length === 2);
  check('by_device breaks down by the real device_type values', body.data.stats.by_device.some((d) => d.device_type === 'CTV') && body.data.stats.by_device.some((d) => d.device_type === 'Mobile'));
  check('currency reflects the real imported currency', body.data.stats.currency === 'EUR');
  check('platforms lists only chan1’s real distinct platforms, not chan9’s', JSON.stringify(body.data.platforms) === JSON.stringify(['rakuten']));
  check('channel_id echoes the real resolved channel', body.data.channel_id === 'chan1');
  check('meta.platform defaults to "all"', body.meta.platform === 'all');
}

// =======================================================================
// platform query param filters the underlying rows AND is echoed in meta
// =======================================================================
{
  const rows = [
    { channel_id: 'chan1', platform: 'rakuten', report_date: '2026-09-01', currency: 'EUR', plays: 10, impressions: 10, gross_revenue: 1, operating_cost: 0, net_revenue: 1 },
    { channel_id: 'chan1', platform: 'samsung_tv_plus', report_date: '2026-09-01', currency: 'EUR', plays: 20, impressions: 20, gross_revenue: 2, operating_cost: 0, net_revenue: 2 },
  ];
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]), DB: makeFakeD1({ rows }) };
  const url = new URL('http://x/v1/api/channels/monetization?channel_id=chan1&platform=samsung_tv_plus');
  const res = await handleV1ChannelMonetization(fakeRequest(), env, url, auth);
  const body = await res.json();
  check('the platform filter genuinely narrows the underlying rows', res.status === 200 && body.data.stats.totals.net_revenue === 2);
  check('meta.platform echoes the real requested platform, not "all"', body.meta.platform === 'samsung_tv_plus');
  check('platforms still lists every real platform actually imported for the channel, unaffected by the requested filter (the client’s selector needs the full real list)', JSON.stringify(body.data.platforms) === JSON.stringify(['rakuten', 'samsung_tv_plus']));
}

// =======================================================================
// channel_uuid as an alternative to channel_id — Cédric, 2026-08-25:
// "je veux modifier l'api pour que cela soit basé sur l'uuid" — this
// new endpoint must honor the same convention as every other one.
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ id: 'real-uuid-123', channelId: 'chan1' }]), DB: makeFakeD1({ rows: [] }) };
  const url = new URL('http://x/v1/api/channels/monetization?channel_uuid=real-uuid-123');
  const res = await handleV1ChannelMonetization(fakeRequest(), env, url, auth);
  const body = await res.json();
  check('channel_uuid resolves correctly and the call succeeds', res.status === 200);
  check('the resolved real channel_id (not the uuid) is what’s echoed back', body.data.channel_id === 'chan1');
}

{
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ id: 'real-uuid-123', channelId: 'chan1' }]), DB: makeFakeD1({}) };
  const url = new URL('http://x/v1/api/channels/monetization?channel_uuid=totally-unknown-uuid');
  const res = await handleV1ChannelMonetization(fakeRequest(), env, url, auth);
  check('an unknown channel_uuid is a real error, not a 200', res.status >= 400);
}

// =======================================================================
// ssai_totals / ssai_configured / ssai_warning — Cédric, 2026-09-25,
// right after confirming the Broadpeak SSAI integration works in
// production: "il faut du coup revoir MCP et api pour prendre en
// compte cela et retourner des infos differentes selon les demandes."
// Cross-references real Broadpeak ad activity against the imported
// revenue period, via the shared fetchSsaiCrossReference
// (lib/broadpeak.js) — three honest states, same discipline as
// get_channel_ssai_heatmap itself.
// =======================================================================
{
  // No broadpeakServiceId at all on the source -> not configured,
  // regardless of whether there's real revenue data. The existing
  // revenue stats are completely unaffected by this addition.
  const rows = [
    { channel_id: 'chan1', platform: 'rakuten', report_date: '2026-09-01', currency: 'EUR', plays: 10, impressions: 10, gross_revenue: 1, operating_cost: 0, net_revenue: 1 },
  ];
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1', broadpeakServiceId: null }]), DB: makeFakeD1({ rows }) };
  const url = new URL('http://x/v1/api/channels/monetization?channel_id=chan1');
  const res = await handleV1ChannelMonetization(fakeRequest(), env, url, auth);
  const body = await res.json();
  check('no broadpeakServiceId -> meta.ssai_configured false, data.ssai_totals null, not an error', res.status === 200 && body.meta.ssai_configured === false && body.data.ssai_totals === null && body.meta.ssai_warning === null);
  check('the real revenue stats are completely unaffected by the SSAI addition', body.data.stats.totals.net_revenue === 1);
}

{
  // Configured (has a serviceId) but no revenue rows imported at all —
  // stats is null, so there's genuinely no period to align Broadpeak's
  // real numbers against. Configured must still read true (a cheap
  // KV-only check, independent of whether there's a period) — this is
  // NOT the same real state as "no Broadpeak access at all" above.
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1', broadpeakServiceId: 75008 }]), DB: makeFakeD1({ rows: [] }) };
  const url = new URL('http://x/v1/api/channels/monetization?channel_id=chan1');
  const res = await handleV1ChannelMonetization(fakeRequest(), env, url, auth);
  const body = await res.json();
  check('configured but no revenue period to compare against -> ssai_configured true, ssai_totals still null, no warning (nothing went wrong)', res.status === 200 && body.data.stats === null && body.meta.ssai_configured === true && body.data.ssai_totals === null && body.meta.ssai_warning === null);
}

{
  // Configured, a real revenue period exists, and Broadpeak genuinely
  // answers -> real totals, summed from the *Chart arrays, aligned to
  // stats.period.
  const rows = [
    { channel_id: 'chan1', platform: 'rakuten', report_date: '2026-09-01', currency: 'EUR', plays: 10, impressions: 10, gross_revenue: 1, operating_cost: 0, net_revenue: 1 },
    { channel_id: 'chan1', platform: 'rakuten', report_date: '2026-09-02', currency: 'EUR', plays: 20, impressions: 18, gross_revenue: 2, operating_cost: 0, net_revenue: 2 },
  ];
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1', broadpeakServiceId: 75008 }]), DB: makeFakeD1({ rows }), BROADPEAK_TOKEN: 'tok' };
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        adInsertionsChart: [{ key: '2026-09-01T00:00:00.000Z', value: 30 }, { key: '2026-09-02T00:00:00.000Z', value: 25 }],
        adImpressionsChart: [{ key: '2026-09-01T00:00:00.000Z', value: 28 }, { key: '2026-09-02T00:00:00.000Z', value: 24 }],
      }),
    });
    const url = new URL('http://x/v1/api/channels/monetization?channel_id=chan1');
    const res = await handleV1ChannelMonetization(fakeRequest(), env, url, auth);
    const body = await res.json();
    check('configured + real period + Broadpeak answers -> ssai_configured true, real summed totals, no warning', res.status === 200 && body.meta.ssai_configured === true && body.meta.ssai_warning === null && body.data.ssai_totals.insertions === 55 && body.data.ssai_totals.impressions === 52);
    check('ssai_by_platform (additive, 2026-09-25) carries the single (legacy, unnamed) platform’s own matching totals', Array.isArray(body.data.ssai_by_platform) && body.data.ssai_by_platform.length === 1 && body.data.ssai_by_platform[0].platform === null && body.data.ssai_by_platform[0].totals.insertions === 55);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

{
  // Cédric, 2026-09-25, right after shipping the single-serviceId
  // version: "chaque chaine avec BPK est donc distribuable sur
  // plusieurs plateformes. j'ai des codes service ID differents dans ce
  // cas la" — a real multi-platform channel exercised through this same
  // REST endpoint: ssai_totals stays the one real combined number,
  // ssai_by_platform is the new additive per-platform breakdown.
  const rows = [
    { channel_id: 'chan1', platform: 'rakuten', report_date: '2026-09-01', currency: 'EUR', plays: 10, impressions: 10, gross_revenue: 1, operating_cost: 0, net_revenue: 1 },
  ];
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1', broadpeakServices: [{ platform: 'Rakuten TV', serviceId: 111 }, { platform: 'Xiaomi TV+', serviceId: 222 }] }]), DB: makeFakeD1({ rows }), BROADPEAK_TOKEN: 'tok' };
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes('serviceIds=111')) {
        return { ok: true, json: async () => ({ adInsertionsChart: [{ key: '2026-09-01T00:00:00.000Z', value: 30 }], adImpressionsChart: [{ key: '2026-09-01T00:00:00.000Z', value: 28 }] }) };
      }
      return { ok: false, status: 503, text: async () => 'down' };
    };
    const url = new URL('http://x/v1/api/channels/monetization?channel_id=chan1');
    const res = await handleV1ChannelMonetization(fakeRequest(), env, url, auth);
    const body = await res.json();
    check('multi-platform: ssai_totals sums only the platform that succeeded, warning names only the failed one', res.status === 200 && body.data.ssai_totals.insertions === 30 && body.meta.ssai_warning.includes('Xiaomi TV+'));
    check('multi-platform: ssai_by_platform reports both platforms individually', body.data.ssai_by_platform.length === 2 && body.data.ssai_by_platform.find((p) => p.platform === 'Rakuten TV').totals.insertions === 30 && body.data.ssai_by_platform.find((p) => p.platform === 'Xiaomi TV+').totals === null);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

{
  // Configured, a real revenue period exists, but Broadpeak itself is
  // unreachable -> configured stays true (it IS configured), totals
  // stay null, warning explains why — never a failed request overall.
  const rows = [
    { channel_id: 'chan1', platform: 'rakuten', report_date: '2026-09-01', currency: 'EUR', plays: 10, impressions: 10, gross_revenue: 1, operating_cost: 0, net_revenue: 1 },
  ];
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1', broadpeakServiceId: 75008 }]), DB: makeFakeD1({ rows }), BROADPEAK_TOKEN: 'tok' };
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error('network down'); };
    const url = new URL('http://x/v1/api/channels/monetization?channel_id=chan1');
    const res = await handleV1ChannelMonetization(fakeRequest(), env, url, auth);
    const body = await res.json();
    check('configured but Broadpeak unreachable -> still 200, ssai_configured true, ssai_totals null, a real warning explains why', res.status === 200 && body.meta.ssai_configured === true && body.data.ssai_totals === null && typeof body.meta.ssai_warning === 'string' && body.meta.ssai_warning.length > 0);
    check('the real revenue stats still come back fine despite Broadpeak being unreachable', body.data.stats !== null && body.data.stats.totals.net_revenue === 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
