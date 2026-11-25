// The keyword-rule fallback panel — moved from the Content
// Intelligence tab to the Analyse tab (dna-view.js), Cédric's
// explicit request (2026-08-25): "l'interface est tres confuse.
// lancer le mapping et reglage mot cles devraient etre sur la meme
// ligne. les deux fonctions devraient etre au niveau de l'analyse pas
// des programmes." Covers loadKeywordRulesCache, renderKeywordRulesList,
// renderKeywordRuleCategorySelect, initKeywordRulesPanel. Real fetch
// calls against a fake document/fetch, same harness style as
// verify-content-iab-tags-ui.mjs.

import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeEl(id) {
  const el = { id, innerHTML: '', textContent: '', value: '', listeners: {}, disabled: false, dataset: {}, _classes: new Set() };
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    toggle: (c, force) => { if (force === undefined) { el._classes.has(c) ? el._classes.delete(c) : el._classes.add(c); } else if (force) el._classes.add(c); else el._classes.delete(c); },
    contains: (c) => el._classes.has(c),
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  // Delegated-click support for the list container — closest() finds
  // whichever fake "button" the test itself simulates a click target
  // on, same shape real event delegation relies on.
  el.querySelector = () => null;
  return el;
}

function buildHarness({ isMaster = true } = {}) {
  const elements = {};
  const fetchCalls = [];
  const fakeDocument = { getElementById: (id) => { if (!elements[id]) elements[id] = makeFakeEl(id); return elements[id]; }, querySelectorAll: () => [] };
  // A real, mutable state object — new Function() creates an
  // isolated scope with no closure over anything outside it, so the
  // showConfirmModal stub below can only read/write test behavior
  // through an object explicitly passed in as one of its own real
  // parameters, not by capturing an outer variable.
  const confirmModalState = { result: true, lastArgs: null };
  const stubs = `
function esc(s) { return String(s ?? ''); }
function infoIcon(t) { return '[i:' + t + ']'; }
function authHeaders() { return {}; }
function activateTab() {}
function snapToMondayIso(d) { return d.toISOString().slice(0,10); }
function loadContentIabTagsCache() { /* stub — real function lives in content-view.js, not under test here */ }
function showConfirmModal(title, message, confirmLabel) {
  confirmModalState.lastArgs = { title, message, confirmLabel };
  return Promise.resolve(confirmModalState.result);
}
let IS_ADMIN = ${isMaster};
const window = {};
`;
  const combined = stubs + '\n' + I18N_JS + '\n' + DNA_VIEW_JS + '\nmodule.exports = { loadKeywordRulesCache, renderKeywordRulesList, renderKeywordRuleCategorySelect, initKeywordRulesPanel, initIabAutoMapButton, refreshIabMappingSummary, renderIabUntaggedList, initIabUntaggedPanel, getKeywordRulesCache: () => keywordRulesCache, getIabMappingData: () => iabMappingData };';
  const responses = { rules: [], known_iab_categories: [] };
  let addBody = null;
  let mappingSummaryResponse = { tagged: [], untagged_titles: [], unmapped_categories: [], untagged_no_category_count: 0, known_iab_categories: [] };
  let setTagsBody = null;
  let setTagsShouldFail = false;
  let bulkBody = null;
  let deletedUrl = null;
  let autoMapBody = null;
  const fakeFetch = async (url, opts) => {
    fetchCalls.push(url);
    if (url === '/admin/iab-keyword-rules' && (!opts || !opts.method)) {
      return { ok: true, json: async () => responses };
    }
    if (url === '/admin/iab-keyword-rules' && opts && opts.method === 'POST') {
      addBody = JSON.parse(opts.body);
      const created = { id: 99, keyword: addBody.keyword.toLowerCase(), iab_code: addBody.iab_code, iab_label: 'Fake Label', created_at: '2026-01-01' };
      responses.rules = [...responses.rules, created];
      return { ok: true, json: async () => created };
    }
    if (url.startsWith('/admin/iab-keyword-rules/') && opts && opts.method === 'DELETE') {
      deletedUrl = url;
      responses.rules = responses.rules.filter((r) => String(r.id) !== url.split('/').pop());
      return { ok: true, json: async () => ({ deleted: true }) };
    }
    if (url === '/admin/content-iab-tags/auto-map' && opts && opts.method === 'POST') {
      autoMapBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ mapped: 3, mapped_by_category: 2, mapped_by_keyword: 1, skipped_manual: 1, skipped_no_match: 2 }) };
    }
    if (url === '/admin/content-iab-tags/set' && opts && opts.method === 'POST') {
      setTagsBody = JSON.parse(opts.body);
      if (setTagsShouldFail) return { ok: false, json: async () => ({ error: 'save failed' }) };
      return { ok: true, json: async () => ({ channel_id: setTagsBody.channel_id, title: setTagsBody.title, tags: setTagsBody.tags }) };
    }
    if (url === '/admin/content-iab-tags/set-bulk' && opts && opts.method === 'POST') {
      bulkBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ channel_id: bulkBody.channel_id, tagged_count: bulkBody.titles.length, tags: bulkBody.tags }) };
    }
    if (url.startsWith('/admin/content-iab-tags?')) {
      return { ok: true, json: async () => mappingSummaryResponse };
    }
    return { ok: false, json: async () => ({ error: 'unexpected' }) };
  };
  const fn = new Function('module', 'document', 'fetch', 'confirmModalState', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeFetch, confirmModalState, { getItem: () => null, setItem() {} });
  return { ...mod.exports, elements, fetchCalls, responses, getAddBody: () => addBody, getDeletedUrl: () => deletedUrl, getAutoMapBody: () => autoMapBody, setMappingSummaryResponse: (r) => { mappingSummaryResponse = r; }, getSetTagsBody: () => setTagsBody, setSetTagsShouldFail: (v) => { setTagsShouldFail = v; }, getBulkBody: () => bulkBody, setConfirmModalResult: (v) => { confirmModalState.result = v; }, getConfirmModalArgs: () => confirmModalState.lastArgs };
}

// =======================================================================
// loadKeywordRulesCache + render
// =======================================================================
{
  const h = buildHarness();
  h.responses.rules = [{ id: 1, keyword: 'pédiatrie', iab_code: '286', iab_label: 'Medical Health', created_at: '2026-01-01' }];
  h.responses.known_iab_categories = [{ code: '286', label: 'Medical Health' }, { code: '132', label: 'Education' }];

  await h.loadKeywordRulesCache();
  check('cache load makes exactly one real fetch call', h.fetchCalls.length === 1 && h.fetchCalls[0] === '/admin/iab-keyword-rules');

  h.renderKeywordRulesList();
  const list = h.elements.iabKeywordRulesList;
  check('a real stored rule renders in the list with its keyword and label', list.innerHTML.includes('pédiatrie') && list.innerHTML.includes('Medical Health'));
  check('the delete button carries the real rule id as a data attribute', list.innerHTML.includes('data-rule-id="1"'));

  h.renderKeywordRuleCategorySelect();
  const select = h.elements.iabKeywordRuleCategorySelect;
  check('the category select is populated from the real known catalogue', select.innerHTML.includes('Medical Health') && select.innerHTML.includes('Education'));
}

{
  const h = buildHarness();
  h.responses.rules = [];
  await h.loadKeywordRulesCache();
  h.renderKeywordRulesList();
  check('an empty rule set shows a real empty state, not a crash or stale content', h.elements.iabKeywordRulesList.innerHTML.includes('Aucune règle'));
}

// =======================================================================
// initKeywordRulesPanel — toggle lazily loads the cache exactly once
// =======================================================================
{
  const h = buildHarness();
  h.responses.rules = [];
  h.responses.known_iab_categories = [{ code: '286', label: 'Medical Health' }];
  h.initKeywordRulesPanel();
  // Real markup starts with class="... hidden" on the panel itself
  // (tab-content.js) — the fake element must mirror that initial
  // state for the toggle's own "am I opening or closing" logic to be
  // tested meaningfully.
  h.elements.iabKeywordRulesPanel.classList.add('hidden');
  const toggleBtn = h.elements.iabKeywordRulesToggleBtn;
  check('the toggle button is wired', typeof toggleBtn.listeners.click === 'function');

  await toggleBtn.listeners.click();
  check('opening the panel for the first time triggers exactly one real fetch', h.fetchCalls.length === 1);
  check('the panel is no longer hidden after opening', !h.elements.iabKeywordRulesPanel._classes.has('hidden'));

  await toggleBtn.listeners.click();
  check('closing and reopening the panel does NOT re-fetch — the cache is genuinely reused, not refetched every toggle', h.fetchCalls.length === 1);
}

// =======================================================================
// Add a rule — the real POST body
// =======================================================================
{
  const h = buildHarness();
  h.responses.known_iab_categories = [{ code: '286', label: 'Medical Health' }];
  h.initKeywordRulesPanel();
  h.elements.iabKeywordRulesPanel.classList.add('hidden');
  await h.elements.iabKeywordRulesToggleBtn.listeners.click(); // real open flow — loads the cache and populates the category select, same as a real user would trigger before adding a rule
  const input = h.elements.iabKeywordRuleInput;
  const select = h.elements.iabKeywordRuleCategorySelect;
  input.value = '  Pédiatrie  ';
  select.value = '286';

  const fetchesBeforeAdd = h.fetchCalls.length;
  await h.elements.iabKeywordRuleAddBtn.listeners.click();
  const body = h.getAddBody();
  check('adding a rule sends the real trimmed keyword (client-side trim, before the request) and selected code', body.keyword === 'Pédiatrie' && body.iab_code === '286');
  check('the input is cleared after a successful add', input.value === '');
  check('the rules cache is re-fetched after a successful add, so the list reflects the real new state', h.fetchCalls.length > fetchesBeforeAdd);
}

{
  const h = buildHarness();
  h.initKeywordRulesPanel();
  const input = h.elements.iabKeywordRuleInput;
  input.value = '';
  await h.elements.iabKeywordRuleAddBtn.listeners.click();
  check('adding with an empty keyword never calls the API at all', h.fetchCalls.length === 0);
  check('a clear local validation message is shown instead', h.elements.iabKeywordRuleStatus.textContent.length > 0);
}

// =======================================================================
// Delete a rule — delegated click on the list container
// =======================================================================
{
  const h = buildHarness();
  h.responses.rules = [{ id: 7, keyword: 'test', iab_code: '286', iab_label: 'Medical Health', created_at: '2026-01-01' }];
  h.initKeywordRulesPanel();

  const list = h.elements.iabKeywordRulesList;
  check('the list container has a delegated click listener', typeof list.listeners.click === 'function');

  // Simulate a click event whose target.closest resolves to a fake delete button.
  const fakeDeleteBtn = { dataset: { ruleId: '7' }, disabled: false };
  const fakeEvent = { target: { closest: (sel) => (sel === '.iab-keyword-rule-delete' ? fakeDeleteBtn : null) } };
  await list.listeners.click(fakeEvent);

  check('deleting sends a real DELETE to the correct rule id', h.getDeletedUrl() === '/admin/iab-keyword-rules/7');
}

{
  const h = buildHarness();
  h.initKeywordRulesPanel();
  const list = h.elements.iabKeywordRulesList;
  // A click that doesn't land on a delete button (closest returns null) must be a no-op.
  const fakeEvent = { target: { closest: () => null } };
  await list.listeners.click(fakeEvent);
  check('a click elsewhere in the list (not on a delete button) never triggers a fetch', h.fetchCalls.length === 0);
}

// =======================================================================
// initIabAutoMapButton — the "Lancer le mapping IAB automatique"
// button, moved here from content-view.js. Now takes channelId
// directly (a parameter of initDna itself) rather than reading it off
// a title-selector's dataset, since there's no such selector here.
// =======================================================================
{
  const h = buildHarness();
  h.initIabAutoMapButton('chan-analyse-1');
  const btn = h.elements.iabAutoMapBtn;
  check('the auto-map button is wired', typeof btn.listeners.click === 'function');

  await btn.listeners.click();

  const body = h.getAutoMapBody();
  check('clicking sends the real channelId passed to initIabAutoMapButton, not something read off a stale selector', body.channel_id === 'chan-analyse-1');
  const status = h.elements.iabAutoMapStatus;
  check('the status message reports the real mapped/skipped counts, including the keyword-vs-category breakdown', status.textContent.includes('3 titre') && status.textContent.includes('1 via une r\u00e8gle mot-cl\u00e9') && status.textContent.includes('1 d\u00e9j\u00e0 ajust\u00e9') && status.textContent.includes('2 sans cat\u00e9gorie'));
}

{
  const h = buildHarness();
  h.initIabAutoMapButton('chan-analyse-2');
  const btn = h.elements.iabAutoMapBtn;
  await btn.listeners.click();
  const firstCallCount = h.fetchCalls.length;
  // Wiring twice (e.g. a second initDna call for the same channel)
  // must never double-attach the click listener. Each successful
  // click now fires 2 fetches, not 1 — the auto-map POST itself plus
  // a refreshIabMappingSummary GET (added 2026-08-25, Cédric: "une
  // analyse IAB est sauvegardé non? pourquoi ne rien affichier sur
  // els resultats actuels?") — so a re-wired-but-not-double-fired
  // button should add exactly 2 more calls per click, not 4.
  h.initIabAutoMapButton('chan-analyse-2');
  await btn.listeners.click();
  check('the button is only ever wired once (dataset.wired guard) — a second init call does not double-fire the handler', h.fetchCalls.length === firstCallCount + 2);
}

// =======================================================================
// refreshIabMappingSummary — the persistent recap, Cédric 2026-08-25:
// "une analyse IAB est sauvegardé non? pourquoi ne rien affichier sur
// els resultats actuels?" and "il faut ici lister au moins les
// catégories non mappées pour faciliter le travail. là il faut
// devner, pointless!"
// =======================================================================
{
  const h = buildHarness();
  h.setMappingSummaryResponse({
    tagged: [{ title: 'A', source: 'auto' }, { title: 'B', source: 'auto' }, { title: 'C', source: 'manual' }],
    untagged_titles: [{ title: 'D', categories: [] }],
    unmapped_categories: [{ category: 'Culture Générale', title_count: 2 }, { category: 'Sport Extrême', title_count: 1 }],
    untagged_no_category_count: 5,
  });
  await h.refreshIabMappingSummary('chan1');
  const el = h.elements.iabMappingSummary;
  check('the persistent summary shows the real total tagged count', el.innerHTML.includes('3 titres tagués'));
  check('the persistent summary shows the real manual-adjustment count', el.innerHTML.includes('dont 1 ajusté'));
  check('the persistent summary shows the real untagged count', el.innerHTML.includes('1 sans tag'));
  check('the persistent summary lists the real unmapped categories with their real title counts, not vague text', el.innerHTML.includes('Culture Générale (2)') && el.innerHTML.includes('Sport Extrême (1)'));
  check('the persistent summary shows the real no-category-at-all count', el.innerHTML.includes('5 titres sans aucune catégorie'));
}

{
  const h = buildHarness();
  h.setMappingSummaryResponse({ tagged: [], untagged_titles: [], unmapped_categories: [], untagged_no_category_count: 0 });
  await h.refreshIabMappingSummary('chan1');
  const el = h.elements.iabMappingSummary;
  check('with no unmapped categories at all, the summary stays clean — no dangling "Catégories non mappées :" label with nothing after it', !el.innerHTML.includes('Catégories non mappées'));
}

{
  const h = buildHarness();
  await h.refreshIabMappingSummary(null);
  check('a null channelId is a safe no-op, never a throw or a real fetch', h.fetchCalls.length === 0);
}

// =======================================================================
// renderIabUntaggedList / initIabUntaggedPanel — the manual completion
// panel, Cédric 2026-08-25: "ca me dit 76 titres taggué, 45 sans
// tags, mais aune possibilité de faire moi meme le complement de
// tagging. je t'ai deja demandé de remplir cette zone."
// =======================================================================
{
  const h = buildHarness();
  h.setMappingSummaryResponse({
    tagged: [],
    untagged_titles: [
      { title: 'Le Journal', categories: ['Actualité'] },
      { title: 'Sans Catégorie', categories: [] },
    ],
    unmapped_categories: [],
    untagged_no_category_count: 1,
    known_iab_categories: [{ code: '386', label: 'Politics' }, { code: 'IAB1', label: 'Arts & Entertainment' }],
  });
  h.elements.iabUntaggedPanel = makeFakeEl('iabUntaggedPanel');
  h.elements.iabUntaggedPanel.classList.add('hidden'); // real HTML starts with class="...  hidden"
  h.elements.iabUntaggedToggleBtn = makeFakeEl('iabUntaggedToggleBtn');
  h.elements.iabUntaggedList = makeFakeEl('iabUntaggedList');

  await h.refreshIabMappingSummary('chan1');
  check('the "Compléter manuellement" button becomes visible and shows the real untagged count', !h.elements.iabUntaggedToggleBtn._classes.has('hidden') && h.elements.iabUntaggedToggleBtn.textContent.includes('(2)'));

  h.initIabUntaggedPanel('chan1');
  await h.elements.iabUntaggedToggleBtn.listeners.click();
  const listHtml = h.elements.iabUntaggedList.innerHTML;
  check('opening the panel renders every untagged title, from the already-fetched cache, no second fetch', listHtml.includes('Le Journal') && listHtml.includes('Sans Cat\u00e9gorie'));
  check('a title\u2019s real raw category is shown as a hint, to guide manual tagging', listHtml.includes('Actualit\u00e9'));
  check('a title with genuinely no category shows an explicit hint, not a blank', listHtml.includes('aucune cat\u00e9gorie \u00e9ditoriale'));
  check('each item exposes a real checkbox per known IAB category', listHtml.includes('value="386"') && listHtml.includes('value="IAB1"'));
}

{
  const h = buildHarness();
  h.setMappingSummaryResponse({ tagged: [], untagged_titles: [], unmapped_categories: [], untagged_no_category_count: 0, known_iab_categories: [] });
  h.elements.iabUntaggedToggleBtn = makeFakeEl('iabUntaggedToggleBtn');
  await h.refreshIabMappingSummary('chan1');
  check('with zero untagged titles, the "Compléter manuellement" button stays hidden \u2014 never a button pointing at an empty list', h.elements.iabUntaggedToggleBtn._classes.has('hidden'));
}

{
  const h = buildHarness();
  h.setMappingSummaryResponse({
    tagged: [],
    untagged_titles: [{ title: 'Le Journal', categories: ['Actualit\u00e9'] }],
    unmapped_categories: [], untagged_no_category_count: 0,
    known_iab_categories: [{ code: '386', label: 'Politics' }],
  });
  h.elements.iabUntaggedPanel = makeFakeEl('iabUntaggedPanel');
  h.elements.iabUntaggedPanel.classList.add('hidden'); // real HTML starts with class="...  hidden"
  h.elements.iabUntaggedToggleBtn = makeFakeEl('iabUntaggedToggleBtn');
  h.elements.iabUntaggedList = makeFakeEl('iabUntaggedList');
  await h.refreshIabMappingSummary('chan1');
  h.initIabUntaggedPanel('chan1');
  await h.elements.iabUntaggedToggleBtn.listeners.click();

  const item = h.elements.iabUntaggedList.querySelector ? null : null; // markup lives in innerHTML only in this harness
  // Simulate: user clicks Save with nothing checked — via a synthetic event target.
  const fakeDetails = { querySelectorAll: () => [], querySelector: () => ({ textContent: '', className: '' }) };
  const noCheckEvent = { target: { closest: (sel) => (sel === '.iab-untagged-save-btn' ? { dataset: { title: 'Le Journal' }, closest: () => fakeDetails, disabled: false } : null) } };
  await h.elements.iabUntaggedList.listeners.click(noCheckEvent);
  check('clicking Save with nothing checked never calls the API at all', h.fetchCalls.filter((u) => u === '/admin/content-iab-tags/set').length === 0);
}

{
  const h = buildHarness();
  h.setMappingSummaryResponse({
    tagged: [],
    untagged_titles: [{ title: 'Le Journal', categories: ['Actualit\u00e9'] }],
    unmapped_categories: [], untagged_no_category_count: 0,
    known_iab_categories: [{ code: '386', label: 'Politics' }],
  });
  h.elements.iabUntaggedPanel = makeFakeEl('iabUntaggedPanel');
  h.elements.iabUntaggedPanel.classList.add('hidden'); // real HTML starts with class="...  hidden"
  h.elements.iabUntaggedToggleBtn = makeFakeEl('iabUntaggedToggleBtn');
  h.elements.iabUntaggedList = makeFakeEl('iabUntaggedList');
  await h.refreshIabMappingSummary('chan1');
  h.initIabUntaggedPanel('chan1');
  await h.elements.iabUntaggedToggleBtn.listeners.click();

  const statusEl = { textContent: '', className: '' };
  const btnEl = { dataset: { title: 'Le Journal' }, disabled: false, closest: (sel) => (sel === '.repeated-details' ? fakeDetails : null) };
  const fakeCheckbox = { value: '386' };
  const fakeDetails = { querySelectorAll: (sel) => (sel.includes('checked') ? [fakeCheckbox] : []), querySelector: () => statusEl };
  const clickEvent = { target: { closest: (sel) => (sel === '.iab-untagged-save-btn' ? btnEl : null) } };
  await h.elements.iabUntaggedList.listeners.click(clickEvent);

  const body = h.getSetTagsBody();
  check('a real save sends the correct channel_id, title and checked code, via the SAME endpoint the Programmes tab already uses', body.channel_id === 'chan1' && body.title === 'Le Journal' && body.tags.length === 1 && body.tags[0].code === '386');
  check('after a successful save, the persistent summary is genuinely re-fetched, not just a local optimistic update', h.fetchCalls.filter((u) => u.startsWith('/admin/content-iab-tags?')).length === 2);
}

// =======================================================================
// Bulk-map all remaining untagged titles to one category — Cédric,
// 2026-08-25 (memocar, no exploitable category data at all, 99
// untagged titles): "il faudrait une option pour mapper tous sur une
// categorie à choisir."
// =======================================================================
function setupBulkPanel(h) {
  h.elements.iabUntaggedPanel = makeFakeEl('iabUntaggedPanel');
  h.elements.iabUntaggedPanel.classList.add('hidden');
  h.elements.iabUntaggedToggleBtn = makeFakeEl('iabUntaggedToggleBtn');
  h.elements.iabUntaggedList = makeFakeEl('iabUntaggedList');
  h.elements.iabUntaggedBulkCategorySelect = makeFakeEl('iabUntaggedBulkCategorySelect');
  h.elements.iabUntaggedBulkApplyBtn = makeFakeEl('iabUntaggedBulkApplyBtn');
  h.elements.iabUntaggedBulkStatus = makeFakeEl('iabUntaggedBulkStatus');
}

{
  const h = buildHarness();
  h.setMappingSummaryResponse({
    tagged: [], untagged_titles: [{ title: 'A', categories: [] }, { title: 'B', categories: [] }],
    unmapped_categories: [], untagged_no_category_count: 2,
    known_iab_categories: [{ code: '386', label: 'Politics' }, { code: 'IAB1', label: 'Arts & Entertainment' }],
  });
  setupBulkPanel(h);
  await h.refreshIabMappingSummary('chan1');
  h.initIabUntaggedPanel('chan1');
  await h.elements.iabUntaggedToggleBtn.listeners.click();

  check('the bulk category select is genuinely populated with the real known categories when the panel opens', h.elements.iabUntaggedBulkCategorySelect.innerHTML.includes('value="386"') && h.elements.iabUntaggedBulkCategorySelect.innerHTML.includes('value="IAB1"'));
}

{
  const h = buildHarness();
  h.setMappingSummaryResponse({
    tagged: [], untagged_titles: [{ title: 'A', categories: [] }],
    unmapped_categories: [], untagged_no_category_count: 1,
    known_iab_categories: [{ code: '386', label: 'Politics' }],
  });
  setupBulkPanel(h);
  await h.refreshIabMappingSummary('chan1');
  h.initIabUntaggedPanel('chan1');
  await h.elements.iabUntaggedToggleBtn.listeners.click();

  h.elements.iabUntaggedBulkCategorySelect.value = '';
  await h.elements.iabUntaggedBulkApplyBtn.listeners.click();

  check('clicking with no category selected never calls the confirmation modal', h.getConfirmModalArgs() === null);
  check('clicking with no category selected never calls the bulk API at all', h.getBulkBody() === null);
  check('a clear local error message is shown instead', h.elements.iabUntaggedBulkStatus.textContent.length > 0);
}

{
  const h = buildHarness();
  const untaggedTitles = Array.from({ length: 99 }, (_, i) => ({ title: 'Titre ' + i, categories: [] }));
  h.setMappingSummaryResponse({
    tagged: [], untagged_titles: untaggedTitles,
    unmapped_categories: [], untagged_no_category_count: 99,
    known_iab_categories: [{ code: '386', label: 'Politics' }],
  });
  setupBulkPanel(h);
  await h.refreshIabMappingSummary('chan1');
  h.initIabUntaggedPanel('chan1');
  await h.elements.iabUntaggedToggleBtn.listeners.click();

  h.elements.iabUntaggedBulkCategorySelect.value = '386';
  h.setConfirmModalResult(false);
  await h.elements.iabUntaggedBulkApplyBtn.listeners.click();

  const confirmArgs = h.getConfirmModalArgs();
  check('a real confirmation is genuinely requested before the destructive bulk action, not skipped', confirmArgs !== null);
  check('the confirmation message announces the REAL count of titles (99, memocar\u2019s own real case), not a vague number', confirmArgs.message.includes('99'));
  check('cancelling the confirmation never calls the bulk API', h.getBulkBody() === null);
}

{
  const h = buildHarness();
  const untaggedTitles = Array.from({ length: 99 }, (_, i) => ({ title: 'Titre ' + i, categories: [] }));
  h.setMappingSummaryResponse({
    tagged: [], untagged_titles: untaggedTitles,
    unmapped_categories: [], untagged_no_category_count: 99,
    known_iab_categories: [{ code: '386', label: 'Politics' }],
  });
  setupBulkPanel(h);
  await h.refreshIabMappingSummary('chan1');
  h.initIabUntaggedPanel('chan1');
  await h.elements.iabUntaggedToggleBtn.listeners.click();

  h.elements.iabUntaggedBulkCategorySelect.value = '386';
  h.setConfirmModalResult(true);
  await h.elements.iabUntaggedBulkApplyBtn.listeners.click();

  const body = h.getBulkBody();
  check('a confirmed bulk apply sends the real channel_id', body.channel_id === 'chan1');
  check('it sends EVERY real untagged title, all 99 of them, not a truncated subset', body.titles.length === 99 && body.titles.includes('Titre 0') && body.titles.includes('Titre 98'));
  check('it sends the real single code chosen in the select', body.tags.length === 1 && body.tags[0].code === '386');
  check('after a successful bulk apply, the persistent summary is genuinely re-fetched', h.fetchCalls.filter((u) => u.startsWith('/admin/content-iab-tags?')).length === 2);
}

{
  const h = buildHarness();
  h.setMappingSummaryResponse({
    tagged: [], untagged_titles: [],
    unmapped_categories: [], untagged_no_category_count: 0,
    known_iab_categories: [{ code: '386', label: 'Politics' }],
  });
  setupBulkPanel(h);
  await h.refreshIabMappingSummary('chan1');
  h.initIabUntaggedPanel('chan1');
  await h.elements.iabUntaggedToggleBtn.listeners.click();

  h.elements.iabUntaggedBulkCategorySelect.value = '386';
  await h.elements.iabUntaggedBulkApplyBtn.listeners.click();

  check('with zero untagged titles left, clicking apply is a safe no-op, never calls the API', h.getBulkBody() === null);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
