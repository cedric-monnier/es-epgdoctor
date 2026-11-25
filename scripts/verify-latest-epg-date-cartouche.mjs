// Cédric's follow-up on the future-EPG-visibility conversation: after
// each refresh and each EPG import, the channel cartouche should show
// the furthest-in-the-future date D1 currently has coverage for on
// that channel — below the ID/UUID lines. This tests the pure
// function (getLatestEpgDate), its wiring into runCheckAndPersist
// (a live check/import) and handleChannelRefresh (the "Actualiser"
// button), the header line's own rendering/date formatting, and
// (since 1.7.39) the standalone GET /channel-latest-epg-date route
// plus the client's fire-and-forget patch — Cédric's follow-up
// request that this line show up PERMANENTLY, including when a
// memorized channel is simply picked from the grid with no new
// check, not only right after a live check/refresh.

import { getLatestEpgDate } from '../src/models/programs.js';
import { runCheckAndPersist } from '../src/routes/doctor.js';
import { handleChannelRefresh, handleGetLatestEpgDate } from '../src/routes/programs.js';
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// =======================================================================
// getLatestEpgDate — the pure model function
// =======================================================================
{
  const fakeDb = {
    prepare: (sql) => {
      const isLatestQuery = /SELECT MAX\(end_at\)/.test(sql);
      return {
        bind: () => ({
          async all() {
            return isLatestQuery ? { results: [{ latest: '2026-09-05T14:00:00.000Z' }] } : { results: [] };
          },
        }),
      };
    },
  };
  check('returns the real MAX(end_at) value from D1', await getLatestEpgDate(fakeDb, 'chan1') === '2026-09-05T14:00:00.000Z');
  check('no channelId -> null, no query attempted', await getLatestEpgDate(fakeDb, null) === null);
}

{
  const emptyDb = { prepare: () => ({ bind: () => ({ async all() { return { results: [{ latest: null }] }; } }) }) };
  check('a channel with no programs at all -> null, not an empty string or undefined', await getLatestEpgDate(emptyDb, 'chan1') === null);
}

{
  const failingDb = { prepare: () => { throw new Error('D1 unavailable'); } };
  check('D1 failure -> null, best-effort, never throws', await getLatestEpgDate(failingDb, 'chan1') === null);
}

// =======================================================================
// runCheckAndPersist — a live check/import computes and attaches
// report.latest_epg_date, fresh, right after this check's own insert
// =======================================================================
const XML_OK = `<?xml version="1.0" encoding="UTF-8"?>
<tv date="2026-08-21" source-info-name="Test Provider">
  <channel id="raw_provider_id_123"><display-name lang="en">Test Channel</display-name></channel>
  <programme start="2026-08-21T10:00:00.000+0000" stop="2026-08-21T10:30:00.000+0000" channel="raw_provider_id_123">
    <title lang="en">Test Programme</title>
  </programme>
</tv>`;

function makeFakeKv() {
  const store = new Map();
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); },
  };
}

function makeFakeD1(latestEpgIso) {
  return {
    prepare(sql) {
      const isLatestQuery = /SELECT MAX\(end_at\)/.test(sql);
      const stmt = {
        async run() { return { meta: { changes: 1 } }; },
        async all() {
          return isLatestQuery ? { results: [{ latest: latestEpgIso }] } : { results: [] };
        },
      };
      return { ...stmt, bind: () => stmt };
    },
    async batch(statements) {
      for (const s of statements) await s.run();
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
}

{
  const kv = makeFakeKv();
  const db = makeFakeD1('2026-09-05T14:00:00.000Z');
  const env = { EPGDOCTOR_USERS: kv, DB: db };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, body: null, text: async () => XML_OK });
  let checkResult;
  try {
    checkResult = await runCheckAndPersist(env, { url: 'https://fake.test/channel.xml' });
  } finally {
    globalThis.fetch = originalFetch;
  }

  check('a fresh check attaches report.latest_epg_date', checkResult.report.latest_epg_date === '2026-09-05T14:00:00.000Z');
}

{
  // No D1 at all — the check itself must still succeed, latest_epg_date just stays unset rather than the whole check failing.
  const kv = makeFakeKv();
  const env = { EPGDOCTOR_USERS: kv };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, body: null, text: async () => XML_OK });
  let checkResult;
  try {
    checkResult = await runCheckAndPersist(env, { url: 'https://fake.test/channel2.xml' });
  } finally {
    globalThis.fetch = originalFetch;
  }
  check('no D1 configured -> the check still succeeds, latest_epg_date just never gets set', checkResult.report.valid === true && !checkResult.report.latest_epg_date);
}

// =======================================================================
// handleChannelRefresh — the "Actualiser" button's response carries
// the same field through, via runCheckAndPersist under the hood
// =======================================================================
{
  const kv = makeFakeKv();
  const db = makeFakeD1('2026-09-10T08:00:00.000Z');
  // Pre-seed a memorized source via the real upsertSource path (not a
  // raw kv.put) — listSources depends on a separate index record that
  // only upsertSource itself knows how to maintain correctly.
  const { upsertSource } = await import('../src/models/sources.js');
  await upsertSource(kv, { url: 'https://fake.test/channel.xml', name: 'Test Channel', channelId: 'raw_provider_id_123' });
  const env = { EPGDOCTOR_USERS: kv, DB: db };
  const auth = { authorized: true, isMaster: true, channelIds: null };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, body: null, text: async () => XML_OK });
  let res;
  try {
    res = await handleChannelRefresh({ json: async () => ({ channel_id: 'raw_provider_id_123' }) }, env, auth);
  } finally {
    globalThis.fetch = originalFetch;
  }
  const body = await res.json();
  check('handleChannelRefresh response', res.status === 200);
  check('the "Actualiser" response carries latest_epg_date through from the underlying check', body.latest_epg_date === '2026-09-10T08:00:00.000Z');
}

// =======================================================================
// renderAnalyseChannelHeader — the new cartouche line, date-formatted
// and rendered as an always-present, stable-id container (empty when
// there's nothing to show yet — no longer entirely absent, since
// 1.7.39 needs a real DOM node to patch into later without touching
// the rest of the header, most importantly the video player).
// =======================================================================
{
  const stubs = 'let IS_ADMIN = true;';
  const combined = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + CHANNELS_JS + '\n' + STREAM_VIEW_JS + '\nmodule.exports = { renderAnalyseChannelHeader, formatLatestEpgDateLine };';
  const mod = { exports: {} };
  new Function('module', 'document', 'localStorage', combined)(mod, { querySelectorAll: () => [], getElementById: () => null, addEventListener() {} }, { getItem: () => null, setItem() {} });
  const { renderAnalyseChannelHeader, formatLatestEpgDateLine } = mod.exports;

  const withDate = renderAnalyseChannelHeader('chan1', 'Test Channel', 'OKAST', null, null, null, 'uuid-123', '2026-09-05T14:00:00.000Z');
  check('the header shows the "EPG disponible jusqu\u2019au" line when a date is supplied', withDate.includes('EPG disponible jusqu\u2019au'));
  check('the date is formatted DD/MM/YYYY, consistent with the rest of the app', withDate.includes('05/09/2026'));

  const noDate = renderAnalyseChannelHeader('chan1', 'Test Channel', 'OKAST', null, null, null, 'uuid-123', null);
  check('no latest_epg_date yet -> the TEXT is absent (no stale/empty-looking value shown)', !noDate.includes('EPG disponible'));
  check('but the container div itself is now ALWAYS rendered, with a stable id — a real DOM node the fire-and-forget patch can target later', noDate.includes('id="analyseChannelLatestEpg"'));

  const invalidDate = renderAnalyseChannelHeader('chan1', 'Test Channel', 'OKAST', null, null, null, 'uuid-123', 'not-a-real-date');
  check('a malformed date string never renders "Invalid Date" or similar garbage to the person', !invalidDate.includes('EPG disponible') && !invalidDate.includes('Invalid'));

  // The extracted pure formatter — shared between the initial render
  // above and the async patch (patchLatestEpgDateLine) — tested
  // standalone to confirm both call sites really do share one
  // implementation rather than two copies that could drift apart.
  check('formatLatestEpgDateLine returns empty string for a falsy date', formatLatestEpgDateLine(null) === '' && formatLatestEpgDateLine(undefined) === '');
  check('formatLatestEpgDateLine returns empty string for an invalid date, not garbage', formatLatestEpgDateLine('garbage') === '');
  check('formatLatestEpgDateLine formats a real date the same DD/MM/YYYY way', formatLatestEpgDateLine('2026-09-06T18:00:00.000Z').includes('06/09/2026'));

  // Regression guard, same class of bug found on a sibling widget
  // (Ads-tab EPG × charge publicitaire card, 1.7.36): a mismatched
  // open/close <div> count silently pushed content outside a card's
  // visual box. Checked here since this header was just restructured.
  const opens = (withDate.match(/<div/g) || []).length;
  const closes = (withDate.match(/<\/div>/g) || []).length;
  check('every <div> opened in the header\u2019s markup is properly closed', opens === closes && opens > 0);
}

// =======================================================================
// GET /channel-latest-epg-date — the standalone route Cédric's request
// needed: a deliberately tiny, single-channel query (not an
// enrichment of GET /sources, which would multiply this query across
// however many channels are memorized on every grid load — working
// against the CPU-budget reduction just applied to the cron in 1.7.37)
// =======================================================================
{
  function fakeUrl(params) {
    const u = new URL('http://x/channel-latest-epg-date');
    for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
    return u;
  }
  function makeFakeD1(latest) {
    return {
      prepare() {
        const stmt = { async all() { return { results: latest ? [{ latest }] : [{ latest: null }] }; }, async run() { return {}; } };
        return { ...stmt, bind: () => stmt };
      },
    };
  }
  const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null };
  const restrictedAuth = { authorized: true, isMaster: false, channelIds: ['chanAllowed'] };

  const missingParam = await handleGetLatestEpgDate({}, { DB: makeFakeD1(null) }, fakeUrl({}), unrestrictedAuth);
  check('missing channel_id -> 400', missingParam.status === 400);

  const forbidden = await handleGetLatestEpgDate({}, { DB: makeFakeD1(null) }, fakeUrl({ channel_id: 'chanForbidden' }), restrictedAuth);
  check('a channel outside the restricted auth\u2019s allowlist -> 403', forbidden.status === 403);

  const res = await handleGetLatestEpgDate({}, { DB: makeFakeD1('2026-09-06T18:00:00.000Z') }, fakeUrl({ channel_id: 'chanAllowed' }), unrestrictedAuth);
  const body = await res.json();
  check('200 with the real latest_epg_date for the requested channel', res.status === 200 && body.latest_epg_date === '2026-09-06T18:00:00.000Z');

  const resNone = await handleGetLatestEpgDate({}, { DB: makeFakeD1(null) }, fakeUrl({ channel_id: 'chanAllowed' }), unrestrictedAuth);
  const bodyNone = await resNone.json();
  check('a channel with no EPG coverage at all -> 200 with latest_epg_date: null, not an error', resNone.status === 200 && bodyNone.latest_epg_date === null);

  const brokenD1 = { prepare() { throw new Error('D1 unavailable'); } };
  const resBroken = await handleGetLatestEpgDate({}, { DB: brokenD1 }, fakeUrl({ channel_id: 'chanAllowed' }), unrestrictedAuth);
  const bodyBroken = await resBroken.json();
  check('D1 itself throwing -> still 200 with latest_epg_date: null (best-effort, not a failed request)', resBroken.status === 200 && bodyBroken.latest_epg_date === null);
}

// =======================================================================
// Client-side fire-and-forget patch — picking a memorized channel now
// fetches and shows this line too, patching ONLY the stable-id div
// (never re-rendering the whole header, which would destroy the video
// player's DOM node and interrupt playback).
// =======================================================================
{
  const elements = {};
  function rawMakeEl(id) {
    return { id, innerHTML: '', textContent: '', dataset: {}, setAttribute() {}, listeners: {}, _classes: new Set() };
  }
  function finalizeEl(el) {
    el.classList = { add: () => {}, remove: () => {}, contains: () => false };
    el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
    return el;
  }
  function getEl(id) {
    if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
    return elements[id];
  }
  const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };

  let fetchCalls = [];
  const fakeFetch = async (urlStr) => {
    fetchCalls.push(urlStr);
    return { ok: true, json: async () => ({ latest_epg_date: '2026-09-06T18:00:00.000Z' }) };
  };

  const stubs = 'function esc(s){return String(s ?? "")} function authHeaders(){return {Authorization:"Bearer test"};}';
  const combined = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + CHANNELS_JS + '\nmodule.exports = { fetchAndPatchLatestEpgDate, patchLatestEpgDateLine };';
  const fn = new Function('module', 'document', 'fetch', 'localStorage', combined);
  const mod = { exports: {} };
  const fakeLocalStorage = { getItem: () => null, setItem() {} };
  fn(mod, fakeDocument, fakeFetch, fakeLocalStorage);
  const { fetchAndPatchLatestEpgDate } = mod.exports;

  // Pre-populate the video player element to confirm the patch never touches it.
  getEl('channelPlayerWrap').innerHTML = '<video>still playing</video>';

  await fetchAndPatchLatestEpgDate('chan1');
  check('a real fetch fired to the standalone route with the right channel_id', fetchCalls.some((u) => u.includes('/channel-latest-epg-date') && u.includes('channel_id=chan1')));
  check('the stable-id div is patched with the real formatted date', getEl('analyseChannelLatestEpg').innerHTML.includes('06/09/2026'));
  check('the video player element is completely untouched by this patch \u2014 no interrupted playback', getEl('channelPlayerWrap').innerHTML === '<video>still playing</video>');

  // A missing channelId (defensive — shouldn't happen in practice) never fetches at all.
  fetchCalls = [];
  await fetchAndPatchLatestEpgDate(null);
  check('no channelId -> no fetch attempted at all', fetchCalls.length === 0);

  // A failed fetch degrades silently \u2014 the line just stays whatever it was.
  const failingFetch = async () => { throw new Error('network down'); };
  const combined2 = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + CHANNELS_JS + '\nmodule.exports = { fetchAndPatchLatestEpgDate };';
  const fn2 = new Function('module', 'document', 'fetch', 'localStorage', combined2);
  const mod2 = { exports: {} };
  fn2(mod2, fakeDocument, failingFetch, fakeLocalStorage);
  await mod2.exports.fetchAndPatchLatestEpgDate('chan1'); // must not throw
  check('a network failure during the background patch never throws', true);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
