// The IAB Content Taxonomy tags UI in the Content Intelligence tab
// (content-view.js) — Cédric's explicit request: "on doit pouvoir y
// associer des informations de tag iab qui décrivent le programme
// afin d'améliorer le contexte passé au décision process". The
// backend (migrations/0010, models/content-iab-tags.js,
// routes/content-iab-tags.js, lib/iab-taxonomy.js) already existed
// and was already tested — this covers the UI layer that was
// entirely missing: loadContentIabTagsCache, renderContentIabTagsBlock,
// initContentIabTagsBlock, and the channel-wide auto-map button wired
// inside refreshContentTab. Real fetch calls against a fake
// document/fetch, not mocked function calls — the actual request
// bodies, response handling, and master-only gating are exercised.

import { CONTENT_VIEW_JS } from '../src/frontend/client/content-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeEl(id) {
  const el = { id, innerHTML: '', textContent: '', value: '', listeners: {}, disabled: false, options: [], parentElement: null, dataset: {}, _classes: new Set(), _checkedInputs: [] };
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    toggle: (c, force) => { if (force === undefined) { el._classes.has(c) ? el._classes.delete(c) : el._classes.add(c); } else if (force) el._classes.add(c); else el._classes.delete(c); },
    contains: (c) => el._classes.has(c),
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  el.querySelectorAll = (sel) => (sel === 'input[type="checkbox"]:checked' ? el._checkedInputs : []);
  return el;
}

function buildHarness({ isMaster = true } = {}) {
  const elements = {};
  const fetchCalls = [];
  const fakeDocument = { getElementById: (id) => { if (!elements[id]) elements[id] = makeFakeEl(id); return elements[id]; }, querySelectorAll: () => [] };
  const stubs = `
function esc(s) { return String(s ?? ''); }
function infoIcon(t) { return '[i:' + t + ']'; }
function authHeaders() { return {}; }
function activateTab() {}
function snapToMondayIso(d) { return d.toISOString().slice(0,10); }
let IS_ADMIN = ${isMaster};
const window = {};
`;
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { loadContentIabTagsCache, renderContentIabTagsBlock, initContentIabTagsBlock, refreshContentTab };';
  const responses = { tagged: [], untagged_titles: [], known_iab_categories: [], iab_taxonomy_version: '2.2' };
  let setBody = null;
  let autoMapBody = null;
  const fakeFetch = async (url, opts) => {
    fetchCalls.push(url);
    if (url.startsWith('/admin/content-iab-tags?')) {
      return { ok: true, json: async () => responses };
    }
    if (url === '/admin/content-iab-tags/set') {
      setBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ channel_id: setBody.channel_id, title: setBody.title, iab_tags: [], source: 'manual', updated_at: '2026-01-02' }) };
    }
    if (url === '/admin/content-iab-tags/auto-map') {
      autoMapBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ mapped: 3, skipped_manual: 1, skipped_no_match: 2 }) };
    }
    return { ok: false, json: async () => ({ error: 'unexpected' }) };
  };
  const fn = new Function('module', 'document', 'fetch', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeFetch, { getItem: () => null, setItem() {} });
  return { ...mod.exports, elements, fetchCalls, responses, getSetBody: () => setBody, getAutoMapBody: () => autoMapBody };
}

// =======================================================================
// loadContentIabTagsCache + renderContentIabTagsBlock — per-title read path
// =======================================================================
{
  const h = buildHarness();
  h.responses.tagged = [{ channel_id: 'chan1', title: 'Le Journal', iab_tags: [{ taxonomy_version: '2.2', code: 'IAB12', label: 'News' }], source: 'auto', updated_at: '2026-01-01' }];
  h.responses.untagged_titles = [{ title: 'Autre Titre', categories: ['Fiction'] }];
  h.responses.known_iab_categories = [{ code: 'IAB1', label: 'Arts & Entertainment' }, { code: 'IAB12', label: 'News' }, { code: 'IAB17', label: 'Sports' }];

  await h.loadContentIabTagsCache('chan1');
  check('cache load makes exactly one real fetch call', h.fetchCalls.length === 1);

  const html = h.renderContentIabTagsBlock('Le Journal');
  check('a tagged title\u2019s block shows its real current tag label', html.includes('News'));
  check('a tagged title\u2019s block correctly reports source: auto', html.includes('Mapp\u00e9 automatiquement'));
  check('the checkbox for the title\u2019s actual current tag (IAB12) is pre-checked', /value="IAB12"[^>]*checked/.test(html));
  check('the checkbox for an unrelated known category (IAB17) is NOT checked', !/value="IAB17"[^>]*checked/.test(html));

  const untaggedHtml = h.renderContentIabTagsBlock('Autre Titre');
  check('an untagged title\u2019s block shows the real empty state, not a stale/wrong one', untaggedHtml.includes('Aucun tag IAB'));

  const neverSeenHtml = h.renderContentIabTagsBlock('Titre Compl\u00e8tement Inconnu');
  check('a title absent from BOTH tagged and untagged_titles still renders a usable picker (every box unchecked), not a crash', neverSeenHtml.includes('iab-tags-picker') && !neverSeenHtml.includes('checked'));
}

// =======================================================================
// Manual save — the real POST body and the real re-fetch afterward
// =======================================================================
{
  const h = buildHarness();
  h.responses.known_iab_categories = [{ code: 'IAB1', label: 'Arts & Entertainment' }];
  await h.loadContentIabTagsCache('chan1');

  const picker = h.elements['iabTagsPicker'] = makeFakeEl('iabTagsPicker');
  picker._checkedInputs = [{ value: 'IAB1' }, { value: 'IAB17' }];
  const saveBtn = h.elements['iabTagsSaveBtn'] = makeFakeEl('iabTagsSaveBtn');
  h.elements['iabTagsSaveStatus'] = makeFakeEl('iabTagsSaveStatus');

  h.initContentIabTagsBlock('chan1', 'Mon Titre');
  check('the save button genuinely has a click listener wired', typeof saveBtn.listeners.click === 'function');

  await saveBtn.listeners.click();

  const body = h.getSetBody();
  check('the real POST carries the correct channel_id and title', body.channel_id === 'chan1' && body.title === 'Mon Titre');
  check('the real POST carries exactly the checked codes, as {code} objects (not raw strings, not extra fields)', JSON.stringify(body.tags) === JSON.stringify([{ code: 'IAB1' }, { code: 'IAB17' }]));
  check('a real success status message is shown, citing the actual tag count', h.elements['iabTagsSaveStatus'].textContent.includes('Enregistr\u00e9') && h.elements['iabTagsSaveStatus'].textContent.includes('2 tags'));
  check('the cache is genuinely re-fetched after a successful save (initial load + post-save refresh = 2 GETs)', h.fetchCalls.filter((u) => u.startsWith('/admin/content-iab-tags?')).length === 2);
}

// =======================================================================
// refreshContentTab still loads the per-title IAB tags cache for a
// master, eligible channel — the auto-map button/keyword-rules panel
// wiring themselves moved elsewhere (see the note above), but this
// cache load did not.
// =======================================================================
{
  const h = buildHarness();
  const select = h.elements['contentTitleSelect'] = makeFakeEl('contentTitleSelect');
  select.dataset.channelId = 'chan1';

  await h.refreshContentTab('chan1');

  check('refreshContentTab itself triggers exactly one IAB cache fetch for a master, eligible channel', h.fetchCalls.filter((u) => u.startsWith('/admin/content-iab-tags?')).length === 1);
}

// =======================================================================
// Master-only gating — a non-master session sees none of this. The
// channel-wide auto-map button/keyword-rules panel themselves moved
// to the Analyse tab (dna-view.js — see verify-period-navigation-buttons.mjs
// and the new dna-view-focused IAB tests) — this file now only covers
// what genuinely still lives here: the per-title IAB tags cache and
// picker.
// =======================================================================
{
  const h = buildHarness({ isMaster: false });
  const select = h.elements['contentTitleSelect'] = makeFakeEl('contentTitleSelect');
  select.dataset.channelId = 'chan1';

  await h.refreshContentTab('chan1');

  check('a non-master session never fetches the IAB cache at all (other, unrelated tab fetches are fine and expected)', !h.fetchCalls.some((u) => u.startsWith('/admin/content-iab-tags')));
  check('renderContentIabTagsBlock renders nothing for a non-master session, even called directly', h.renderContentIabTagsBlock('Any Title') === '');
}

// =======================================================================
// No known categories at all (e.g. a genuinely empty taxonomy, or a
// pre-migration deployment) — degrades to nothing rather than an
// empty, useless picker
// =======================================================================
{
  const h = buildHarness();
  h.responses.known_iab_categories = [];
  await h.loadContentIabTagsCache('chan1');
  check('with zero known IAB categories, the block renders nothing rather than an empty picker with no options', h.renderContentIabTagsBlock('Any Title') === '');
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
