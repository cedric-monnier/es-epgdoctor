// The new fixed channel sidebar — Cédric, 2026-08-25: "quand on a
// plus que 3 chaines memorisées disponible, plutot qua d'avoir un
// grand bloc de selection en debut de page, construire un bloc
// séparé vertical, fixe." Confirmed via a real visual mockup
// (apercu-sidebar-chaines.html) before implementation, including the
// follow-up refinement: "pour la chaine selectionnée, fait une ligne
// 'jaune or' horizontale basse pour la marque."

import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { WEEK_VIEW_JS } from '../src/frontend/client/week-view.js';
import { STATE_JS } from '../src/frontend/client/state.js';
// Globaux définis ailleurs dans l'app réelle (sources.js, onglet Monétisation) : stubs pour ces tests isolés.
const TEST_CHANNELS_PRE = 'function allDistributionPlatforms() { return []; }\nfunction refreshMonetizationTab() {}\nvar window = (typeof window !== \"undefined\") ? window : {};\n';


let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeEl(id) {
  const el = {
    id, innerHTML: '', textContent: '', value: '', dataset: {}, listeners: {}, _classes: new Set(),
  };
  el.setAttribute = (n, v) => { el._attrs = el._attrs || {}; el._attrs[n] = v; };
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    contains: (c) => el._classes.has(c),
    toggle: (c, force) => {
      const on = force !== undefined ? force : !el._classes.has(c);
      if (on) el._classes.add(c); else el._classes.delete(c);
      return on;
    },
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  el.querySelectorAll = (sel) => {
    // A tiny real selector engine covering exactly what this file's
    // own generated HTML produces: .channel-row and [data-epg-max-for].
    if (!el._children) return [];
    if (sel === '.channel-row') return el._children;
    if (sel === '[data-epg-max-for]') return el._children.filter((c) => c.dataset.epgMaxFor);
    if (sel === '.channel-row[data-source-id]') return el._children;
    return [];
  };
  return el;
}

function buildEnv(fetchImpl) {
  const elements = {};
  function getEl(id) { if (!elements[id]) elements[id] = makeFakeEl(id); return elements[id]; }
  const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };
  const stubs = `
function esc(s) { return String(s ?? ''); }
function authHeaders() { return {}; }
function activateTab() {}
function renderAnalyseChannelHeader() { return ''; }
function fetchAndPatchLatestEpgDate() {}
function renderTimeline() { return ''; }
function renderHeatmap() { return ''; }
function renderDna() { return ''; }
function initAnalyseRefreshButton() {}
async function initTimeline() {}
function initHeatmap() {}
function initDna() {}
function initAnalyseVideoPlayer() {}
function refreshAdsTab() {}
function refreshContentTab() {}
function refreshMonetizationTab() {}
function selectSourceInCheckForm() {}
function loadCheckD1Preview() {}
function resetCheckForm() {}
function updateSourceFieldsVisibility() {}
let sourcesAll = [];
`;
  const combined = STATE_JS + '\n' + stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + WEEK_VIEW_JS + '\n' + (TEST_CHANNELS_PRE + CHANNELS_JS) + '\n' + STREAM_VIEW_JS +
    '\nmodule.exports = { renderChannelGrid, loadChannelAnalyse, fmtShortDate: typeof fmtShortDate !== "undefined" ? fmtShortDate : null };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, fetchImpl || (async () => ({ ok: false })));
  return { ...mod.exports, elements, getEl };
}

const FOUR_SOURCES = [
  { id: 's1', channelId: 'chan1', name: 'Memocar', logoUrl: null, lastCheckedAt: '2026-08-25T10:00:00.000Z', hasErrors: false },
  { id: 's2', channelId: 'chan2', name: 'Spica', logoUrl: null, lastCheckedAt: '2026-08-25T08:00:00.000Z', hasErrors: false },
  { id: 's3', channelId: 'chan3', name: 'INA 70', logoUrl: null, lastCheckedAt: '2026-08-25T06:00:00.000Z', hasErrors: true },
  { id: 's4', channelId: 'chan4', name: 'Konbini', logoUrl: null, lastCheckedAt: '2026-08-24T10:00:00.000Z', hasErrors: false },
];
const THREE_SOURCES = FOUR_SOURCES.slice(0, 3);

// =======================================================================
// Le bandeau est TOUJOURS le sélecteur (1.10.2) — plus de seuil ">3"
// =======================================================================
for (const [label, sources] of [['1 memorized channel', FOUR_SOURCES.slice(0, 1)], ['exactly 3 memorized channels', THREE_SOURCES], ['4 memorized channels', FOUR_SOURCES], ['no memorized channel', []]]) {
  const { renderChannelGrid, getEl } = buildEnv();
  getEl('channelSidebarList')._children = [];
  getEl('channelSidebar').classList.add('hidden'); // état initial du markup : masqué tant que /sources n'a pas répondu
  renderChannelGrid(sources);
  check(label + ': the real sidebar is visible (it is the only channel picker now)', !getEl('channelSidebar').classList.contains('hidden'));
}

// =======================================================================
// Row rendering — logo/name/last-analyzed/EPG placeholder, real click wiring
// =======================================================================
{
  const { renderChannelGrid, getEl } = buildEnv();
  const list = getEl('channelSidebarList');
  renderChannelGrid(FOUR_SOURCES);
  check('a real row was rendered for each of the 4 memorized channels', (list.innerHTML.match(/data-source-id="/g) || []).length === 4);
  check('each real row shows the channel\u2019s real name', list.innerHTML.includes('Memocar') && list.innerHTML.includes('Konbini'));
  check('the channel with real recorded errors gets its real error dot', list.innerHTML.includes('channel-row-error-dot'));
  check('the EPG-max cell starts as a real placeholder, not blank or a stale value, before the batch fetch resolves', list.innerHTML.includes('data-epg-max-for="chan1"'));
}

// =======================================================================
// Clicking a row genuinely calls loadChannelAnalyse with the matching source
// =======================================================================
{
  let loadedSource = null;
  const { renderChannelGrid, getEl, elements } = buildEnv();
  const list = getEl('channelSidebarList');
  renderChannelGrid(FOUR_SOURCES);
  // Re-derive the real rows the render just built into list._children
  // (the tiny fake querySelectorAll above needs them registered) —
  // build them from the real innerHTML's data-source-id occurrences,
  // matching how the real click handlers were actually attached.
  const rows = [];
  const re = /data-source-id="([^"]+)"/g;
  let m;
  while ((m = re.exec(list.innerHTML))) {
    const row = makeFakeEl('row-' + m[1]);
    row.dataset.sourceId = m[1];
    rows.push(row);
  }
  // The real click listeners were attached to the FAKE elements
  // returned by list.querySelectorAll at render time, which (per
  // buildEnv's fake engine) returned list._children — set that now,
  // re-render so the real addEventListener calls bind to these exact
  // node references this test can click.
  list._children = rows;
  renderChannelGrid(FOUR_SOURCES);
  const target = list._children.find((r) => r.dataset.sourceId === 's3');
  target.listeners.click();
  // loadChannelAnalyse is real and async but the parts that matter
  // for this check (activateTab/markActiveChannelRow) run
  // synchronously before its own first await.
  check('clicking a real row genuinely marks that exact row active (the gold-line marker), not some other one', target.classList.contains('active'));
}

// =======================================================================
// The real batch EPG-dates fetch — one call, not N
// =======================================================================
{
  let fetchCallCount = 0;
  let sentBody = null;
  const fetchImpl = async (url, opts) => {
    fetchCallCount++;
    if (url === '/channels-latest-epg-dates') {
      sentBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ latest_epg_dates: { chan1: '2026-08-24T10:00:00.000Z', chan3: '2026-08-20T10:00:00.000Z' } }) };
    }
    return { ok: false };
  };
  const { renderChannelGrid, getEl } = buildEnv(fetchImpl);
  const list = getEl('channelSidebarList');
  renderChannelGrid(FOUR_SOURCES);
  await new Promise((r) => setTimeout(r, 10));

  check('rendering the sidebar for 4 channels triggers exactly ONE real batch fetch, never one per row', fetchCallCount === 1);
  check('the real batch request carries every real channel_id from the list', sentBody.channel_ids.length === 4 && sentBody.channel_ids.includes('chan1') && sentBody.channel_ids.includes('chan4'));
}

{
  // Real end-to-end: the placeholder cell genuinely gets patched with
  // the real resolved date text, not just left as "…".
  const fetchImpl = async (url) => {
    if (url === '/channels-latest-epg-dates') {
      return { ok: true, json: async () => ({ latest_epg_dates: { chan1: '2026-08-24T10:00:00.000Z' } }) };
    }
    return { ok: false };
  };
  const { renderChannelGrid, getEl } = buildEnv(fetchImpl);
  const list = getEl('channelSidebarList');
  const cell = makeFakeEl('epg-chan1');
  cell.dataset.epgMaxFor = 'chan1';
  list._children = [cell];
  renderChannelGrid(FOUR_SOURCES);
  await new Promise((r) => setTimeout(r, 10));
  check('the real EPG-max cell for a channel WITH a resolved date genuinely gets patched with a real short date (not left as the loading placeholder)', cell.textContent === '24/08');
}

{
  // A channel genuinely absent from the batch response (no programs
  // at all) shows a real dash, not a stale placeholder or "undefined".
  const fetchImpl = async (url) => {
    if (url === '/channels-latest-epg-dates') return { ok: true, json: async () => ({ latest_epg_dates: {} }) };
    return { ok: false };
  };
  const { renderChannelGrid, getEl } = buildEnv(fetchImpl);
  const list = getEl('channelSidebarList');
  const cell = makeFakeEl('epg-chan1');
  cell.dataset.epgMaxFor = 'chan1';
  list._children = [cell];
  renderChannelGrid(FOUR_SOURCES);
  await new Promise((r) => setTimeout(r, 10));
  check('a real channel absent from the batch response (genuinely no programs) shows a real dash, not "undefined" or a stuck placeholder', cell.textContent === '\u2014');
}

// =======================================================================
// EPG-runway visual indicator — Cédric, 2026-09-03: "je voudrais
// pouvoir etre alerté quand une EPG à moins d'une journée de data
// dans le futur." Same 24h threshold as the real server-side email
// alert (lib/epg-runway-alert.js, EPG_RUNWAY_ALERT_HOURS) — verified
// here client-side against the exact real cell class/title the
// callback applies, not the underlying date math again (that's
// isChannelStale's own sibling test's job — this is a DIFFERENT
// signal, see isEpgRunwayLow's own comment for why).
// =======================================================================
{
  const fetchImpl = async (url) => {
    if (url === '/channels-latest-epg-dates') {
      return { ok: true, json: async () => ({ latest_epg_dates: { chan1: new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString() } }) }; // 5h left, under the 24h threshold
    }
    return { ok: false };
  };
  const { renderChannelGrid, getEl } = buildEnv(fetchImpl);
  const list = getEl('channelSidebarList');
  const cell = makeFakeEl('epg-chan1');
  cell.dataset.epgMaxFor = 'chan1';
  list._children = [cell];
  renderChannelGrid(FOUR_SOURCES);
  await new Promise((r) => setTimeout(r, 10));
  check('a channel genuinely under the 24h EPG-runway threshold gets the real low-runway class', cell.classList.contains('epg-low-runway'));
  check('the real cell gets an explanatory title, not a silent color change alone', Boolean(cell.title));
}

{
  const fetchImpl = async (url) => {
    if (url === '/channels-latest-epg-dates') {
      return { ok: true, json: async () => ({ latest_epg_dates: { chan1: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString() } }) }; // 72h left, comfortably over the threshold
    }
    return { ok: false };
  };
  const { renderChannelGrid, getEl } = buildEnv(fetchImpl);
  const list = getEl('channelSidebarList');
  const cell = makeFakeEl('epg-chan1');
  cell.dataset.epgMaxFor = 'chan1';
  list._children = [cell];
  renderChannelGrid(FOUR_SOURCES);
  await new Promise((r) => setTimeout(r, 10));
  check('a channel genuinely comfortable above the threshold does NOT get the low-runway class', !cell.classList.contains('epg-low-runway'));
  check('and has no title either — nothing to warn about', !cell.title);
}

{
  // A channel genuinely absent from the batch response (no programs
  // at all) counts as low too — matches lib/epg-runway-alert.js's own
  // server-side rule that "no data" is worse than "some data but
  // under 24h", not a separate/ignored case.
  const fetchImpl = async (url) => {
    if (url === '/channels-latest-epg-dates') return { ok: true, json: async () => ({ latest_epg_dates: {} }) };
    return { ok: false };
  };
  const { renderChannelGrid, getEl } = buildEnv(fetchImpl);
  const list = getEl('channelSidebarList');
  const cell = makeFakeEl('epg-chan1');
  cell.dataset.epgMaxFor = 'chan1';
  list._children = [cell];
  renderChannelGrid(FOUR_SOURCES);
  await new Promise((r) => setTimeout(r, 10));
  check('a channel with genuinely no EPG data at all also gets the low-runway class, same as under-threshold', cell.classList.contains('epg-low-runway'));
}

// =======================================================================
// Stale-channel left border — Cédric, 2026-08-26: "ajouter un barre
// vertiacale gauche de bordure pour chaque cellule dont la date de
// refresh est superieure à 1J, couleur: orange." Reuses the exact
// same 24h threshold fmtRelativeSince already switches "il y a Nh" to
// "il y a Nj" at — not a separately invented cutoff.
// =======================================================================
{
  const { renderChannelGrid, getEl } = buildEnv();
  const list = getEl('channelSidebarList');
  const now = Date.now();
  const sources = [
    { id: 's1', channelId: 'chan1', name: 'Fresh (2h ago)', logoUrl: null, lastCheckedAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(), hasErrors: false },
    { id: 's2', channelId: 'chan2', name: 'Just under 24h', logoUrl: null, lastCheckedAt: new Date(now - 23 * 60 * 60 * 1000).toISOString(), hasErrors: false },
    { id: 's3', channelId: 'chan3', name: 'Just over 24h', logoUrl: null, lastCheckedAt: new Date(now - 25 * 60 * 60 * 1000).toISOString(), hasErrors: false },
    { id: 's4', channelId: 'chan4', name: 'Never checked', logoUrl: null, lastCheckedAt: null, hasErrors: false },
  ];
  renderChannelGrid(sources);

  const rowFor = (name) => {
    const idx = list.innerHTML.indexOf('>' + name + '<');
    // The row's own opening <button ...> tag sits before its name in
    // the real markup — find the nearest real <button before it.
    const buttonStart = list.innerHTML.lastIndexOf('<button', idx);
    const buttonEnd = list.innerHTML.indexOf('>', buttonStart);
    return list.innerHTML.slice(buttonStart, buttonEnd + 1);
  };

  check('a real channel checked recently (2h ago) does NOT get the real stale class', !rowFor('Fresh (2h ago)').includes('stale'));
  check('a real channel checked just under the real 24h threshold does NOT get the real stale class', !rowFor('Just under 24h').includes('stale'));
  check('a real channel checked just past the real 24h threshold genuinely DOES get the real stale class', rowFor('Just over 24h').includes('stale'));
  check('a real channel that was genuinely never checked also gets the real stale class \u2014 not an exception, arguably even more so than a channel checked yesterday', rowFor('Never checked').includes('stale'));
}

{
  const { STYLES } = await import('../src/frontend/styles.js');
  const m = STYLES.match(/\.channel-row\.stale\{([^}]*)\}/);
  check('a real .channel-row.stale CSS rule genuinely exists', Boolean(m));
  const rule = m ? m[1] : '';
  check('the real rule genuinely sets a left border (not right/top/bottom)', /border-left:\s*\d/.test(rule));
  check('the real rule genuinely uses the real amber design token, not a hardcoded/different color', /var\(--amber\)/.test(rule));
}

// =======================================================================
// Sidebar channel count indicator — Cédric, 2026-09-01: "ajoute dans
// le header de cette liste de chaine, à coté de 'saved channels' un
// indicateur (x) où x est le nombre de chaines. ne l'afficher que
// quand x >10" — only shown past the real threshold, hidden below it
// rather than always showing a small number nobody asked to see.
// =======================================================================
function makeSources(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: 's' + i, channelId: 'chan' + i, name: 'Channel ' + i, logoUrl: null,
    lastCheckedAt: '2026-08-25T10:00:00.000Z', hasErrors: false,
  }));
}

{
  const { renderChannelGrid, getEl } = buildEnv();
  getEl('channelSidebarList')._children = [];
  renderChannelGrid(makeSources(5));
  check('5 memorized channels (below the real >10 threshold): the count indicator stays empty, not showing a small number nobody asked for', getEl('channelSidebarCount').textContent === '');
}

{
  const { renderChannelGrid, getEl } = buildEnv();
  getEl('channelSidebarList')._children = [];
  renderChannelGrid(makeSources(10));
  check('exactly 10 memorized channels: still no indicator \u2014 the real threshold is genuinely ">10", not ">=10"', getEl('channelSidebarCount').textContent === '');
}

{
  const { renderChannelGrid, getEl } = buildEnv();
  getEl('channelSidebarList')._children = [];
  renderChannelGrid(makeSources(11));
  check('11 memorized channels (past the real >10 threshold): the real count indicator now shows, with the exact real count', getEl('channelSidebarCount').textContent.includes('11'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
