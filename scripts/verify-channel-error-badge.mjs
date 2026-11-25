import { upsertSource } from '../src/models/sources.js';
import { runCheckAndPersist } from '../src/routes/doctor.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv() {
  const store = new Map();
  return {
    async get(key) { return store.has(key) ? store.get(key) : null; },
    async put(key, value) { store.set(key, value); },
    async delete(key) { store.delete(key); },
  };
}

function makeFakeD1() {
  return {
    prepare() {
      return { bind() { return { async run() { return { meta: { changes: 1 } }; }, async all() { return { results: [] }; } }; } };
    },
    async batch(statements) {
      for (const s of statements) await s.run();
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
}

// --- Part 1: upsertSource's hasErrors — create, update, flip, defensive fallback ---
{
  const kv = makeFakeKv();

  const created = await upsertSource(kv, { url: 'http://x/feed.xml', name: 'T', provider: null, channelId: 'c1', hasErrors: true });
  check('new source with hasErrors:true persists it', created.hasErrors === true);

  const clean = await upsertSource(kv, { url: 'http://x/feed.xml', name: 'T', provider: null, channelId: 'c1', hasErrors: false });
  check('recheck with hasErrors:false flips it (reflects LATEST check, not sticky)', clean.hasErrors === false);

  const dirty = await upsertSource(kv, { url: 'http://x/feed.xml', name: 'T', provider: null, channelId: 'c1', hasErrors: true });
  check('recheck with hasErrors:true flips it back', dirty.hasErrors === true);

  const defensive = await upsertSource(kv, { url: 'http://x/feed.xml', name: 'T', provider: null, channelId: 'c1' }); // hasErrors omitted
  check('omitted hasErrors on an existing source falls back to the prior known value (true), not cleared to false', defensive.hasErrors === true);

  const newDefaultFalse = await upsertSource(kv, { url: 'http://x/brand-new.xml', name: 'New', provider: null, channelId: 'c2' });
  check('brand-new source with hasErrors omitted defaults to false, not undefined/null', newDefaultFalse.hasErrors === false);
}

// --- Part 2: runCheckAndPersist end-to-end — a feed with a real Doctor-level error actually sets hasErrors:true on the source ---
{
  const kv = makeFakeKv();
  const env = { EPGDOCTOR_USERS: kv, DB: makeFakeD1() };

  // Missing title AND missing time -> guaranteed error-severity issues -> report.valid === false
  const brokenXml = `<?xml version="1.0"?><tv><channel id="c1"><display-name>Test</display-name></channel>
<programme channel="c1"><title></title></programme></tv>`;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, body: null, text: async () => brokenXml });
  let report;
  try {
    ({ report } = await runCheckAndPersist(env, { url: 'http://x/broken.xml' }));
  } finally {
    globalThis.fetch = originalFetch;
  }
  check('sanity: this fixture genuinely produced an invalid report', report.valid === false);

  const indexRaw = await kv.get('sources:index');
  const sourceIds = indexRaw ? JSON.parse(indexRaw) : [];
  check('exactly one source was created', sourceIds.length === 1);
  const sourceRecord = JSON.parse(await kv.get('source:' + sourceIds[0]));
  console.log('persisted source record:', sourceRecord);
  check('the persisted source record has hasErrors:true, wired from !report.valid', sourceRecord.hasErrors === true);

  // Now recheck with a clean feed at the SAME url -> hasErrors should flip to false
  const cleanXml = `<?xml version="1.0"?><tv><channel id="c1"><display-name>Test</display-name></channel>
<programme start="2026-08-21T10:00:00.000+0000" stop="2026-08-21T10:30:00.000+0000" channel="c1"><title lang="en">Real Title</title></programme></tv>`;
  globalThis.fetch = async () => ({ ok: true, body: null, text: async () => cleanXml });
  try {
    await runCheckAndPersist(env, { url: 'http://x/broken.xml' });
  } finally {
    globalThis.fetch = originalFetch;
  }
  const sourceRecordAfter = JSON.parse(await kv.get('source:' + sourceIds[0]));
  check('rechecking the SAME url with a clean feed flips hasErrors to false', sourceRecordAfter.hasErrors === false);
}

// --- Part 3: client-side rendering — the badge appears only for channels with hasErrors:true ---
{
  const { UTILS_JS } = await import('../src/frontend/client/utils.js');
  const { CHANNELS_JS } = await import('../src/frontend/client/channels.js');
  const { STREAM_VIEW_JS } = await import('../src/frontend/client/stream-view.js');
  const { I18N_JS } = await import('../src/frontend/client/i18n.js');

  const elements = {};
  function rawMakeEl(id) { return { id, innerHTML: '', textContent: '', disabled: false, value: '', dataset: {}, setAttribute() {}, listeners: {}, _classes: new Set() }; }
  function finalizeEl(el) {
    el.classList = { add: (c) => el._classes.add(c), remove: (c) => el._classes.delete(c), contains: (c) => el._classes.has(c) };
    el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
    el.querySelectorAll = () => [];
    return el;
  }
  function getEl(id) { if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id)); return elements[id]; }
  const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };

  const stub = `function activateTab() {} function loadCheckD1Preview() {} function updateSourceFieldsVisibility() {} let IS_ADMIN = true; const CAN_ADD_CHANNELS = true; function authHeaders() { return {}; } function fetch() { return Promise.reject(new Error('no network')); }`;
  const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stub + '\nfunction allDistributionPlatforms() { return []; } function refreshMonetizationTab() {} var window = {};\n' + CHANNELS_JS + '\nmodule.exports = { renderChannelGrid };';
  const fn = new Function('module', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, { getItem: () => null, setItem() {} });
  const { renderChannelGrid } = mod.exports;

  const sources = [
    { id: 's1', name: 'Chaîne Propre', channelId: 'c1', logoUrl: null, lastCheckedAt: new Date().toISOString(), hasErrors: false },
    { id: 's2', name: 'Chaîne En Erreur', channelId: 'c2', logoUrl: null, lastCheckedAt: new Date().toISOString(), hasErrors: true },
  ];
  renderChannelGrid(sources);
  const html = getEl('channelSidebarList').innerHTML;

  const cleanAnchor = html.indexOf('data-source-id="s1"');
  const errorAnchor = html.indexOf('data-source-id="s2"');
  const cleanTileArea = html.slice(cleanAnchor, cleanAnchor + 1200);
  const errorTileArea = html.slice(errorAnchor, errorAnchor + 1200);

  check('clean channel (hasErrors:false) has NO error badge in its row', !cleanTileArea.includes('channel-row-error-dot'));
  check('errored channel (hasErrors:true) HAS the error badge in its row', errorTileArea.includes('channel-row-error-dot'));
  check('errored channel dot tooltip mentions the error state', html.includes('rreurs d\u00e9tect\u00e9es au dernier contr\u00f4le'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
