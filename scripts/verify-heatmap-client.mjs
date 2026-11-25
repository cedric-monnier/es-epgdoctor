import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { HEATMAP_JS } from '../src/frontend/client/heatmap.js';

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', disabled: false, value: '', listeners: {}, _classes: new Set(), dataset: {} };
}
function finalizeEl(el) {
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    contains: (c) => el._classes.has(c),
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}

// A minimal but real-enough fake DOM: querySelectorAll('.hm-cell') has
// to actually parse the innerHTML we set on #hmGrid and produce
// clickable fake elements, since hmRenderGrid wires listeners onto the
// query result, not onto pre-existing tracked elements.
function makeGridEl() {
  const el = rawMakeEl('hmGrid');
  finalizeEl(el);
  const cellCache = new Map(); // stable identity across repeated querySelectorAll calls, matching real DOM behavior
  el.querySelectorAll = (selector) => {
    if (selector !== '.hm-cell') return [];
    const matches = [...el.innerHTML.matchAll(/<button type="button" class="hm-cell"[^>]*data-day="(\d+)"[^>]*data-hour="(\d+)"/g)];
    return matches.map((m) => {
      const key = m[1] + '-' + m[2];
      if (!cellCache.has(key)) {
        const cellEl = finalizeEl(rawMakeEl('cell-' + key));
        cellEl.dataset = { day: m[1], hour: m[2] };
        cellCache.set(key, cellEl);
      }
      return cellCache.get(key);
    });
  };
  return el;
}
elements['hmGrid'] = makeGridEl();

const fakeDocument = { getElementById: (id) => elements[id] || (elements[id] = finalizeEl(rawMakeEl(id))), querySelectorAll: () => [] };
const fakeWindow = {};

let fetchCalls = [];
// Safe ASCII-only substring of the real "quality" hint text (see
// HM_HINTS.quality in generate-frontend-modules.mjs) — used below to
// confirm the base metric hint survives alongside the appended
// truncation note, without embedding literal accented characters in
// this test file.
const HM_HINTS_QUALITY_SNIPPET = 'erreurs Doctor';
const heatmapPayload = {
  heatmap: {
    days: ['Lun 17 août', 'Mar 18 août', 'Mer 19 août', 'Jeu 20 août', 'Ven 21 août', 'Sam 22 août', 'Dim 23 août'],
    density: Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => (h === 10 ? 75 : 0))),
    freshness: Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => (h === 10 ? 60 : null))),
    quality: Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => (h === 10 ? 90 : null))),
  },
  truncated: false,
};
// Separate mock for the empty-week-hint feature's own lookup (GET
// /channel-latest-epg-date) — null by default so it never interferes
// with any of the pre-existing checks above, none of which ever
// produce an all-zero-density payload in the first place (hmIsWeekEmpty
// short-circuits hmMaybeShowEmptyWeekHint before it would even fetch).
let latestEpgDatePayload = { latest_epg_date: null };
const fakeFetch = async (urlStr) => {
  fetchCalls.push(urlStr);
  if (urlStr.includes('/channel-latest-epg-date')) {
    return { ok: true, json: async () => latestEpgDatePayload };
  }
  return { ok: true, json: async () => heatmapPayload };
};

const stateStub = `function authHeaders() { return { 'Authorization': 'Bearer test' }; }`;
const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stateStub + '\n' + HEATMAP_JS +
  '\nmodule.exports = { renderHeatmap, initHeatmap };';
const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
const fakeLocalStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const mod = { exports: {} };
fn(mod, fakeDocument, fakeWindow, fakeLocalStorage, fakeFetch);
const { renderHeatmap, initHeatmap } = mod.exports;

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

check('renderHeatmap returns empty string without a channelId', renderHeatmap(null) === '');

const cardHtml = renderHeatmap('chan-hm');
check('renderHeatmap includes the metric selector', cardHtml.includes('hmMetricSelect'));
check('renderHeatmap includes the week date input', cardHtml.includes('hmWeekStart'));
check('renderHeatmap includes the today button', cardHtml.includes('hmTodayBtn'));
check('renderHeatmap has no literal \\\\uXXXX leaking into markup', !cardHtml.includes('\\u'));

// Week navigation — Cédric's request: this widget was the last one
// still missing the ← Semaine / Semaine → pattern every other
// week-scoped widget in the app already had.
check('renderHeatmap includes the previous-week button', cardHtml.includes('hmPrevWeekBtn'));
check('renderHeatmap includes the next-week button', cardHtml.includes('hmNextWeekBtn'));

// Regression guard for the exact bug found on a sibling widget (the
// Ads-tab EPG × charge publicitaire card): a mismatched open/close
// <div> count silently pushed content outside the card's visual box.
// A simple tag-count balance check catches this class of mistake
// directly rather than relying on eyeballing concatenated HTML.
{
  const opens = (cardHtml.match(/<div/g) || []).length;
  const closes = (cardHtml.match(/<\/div>/g) || []).length;
  check('every <div> opened in this widget\u2019s markup is properly closed (no early-closed card)', opens === closes && opens > 0);
}

// Simulate what the browser does when it parses cardHtml into the
// real DOM: the date input's default value= attribute becomes the
// element's actual .value. Our fake DOM doesn't parse HTML, so wire
// this by hand — otherwise hmRefresh's "if (!weekStart) return"
// guard fires on a blank value that would never occur for real.
const defaultValueMatch = cardHtml.match(/id="hmWeekStart" value="([^"]*)"/);
fakeDocument.getElementById('hmWeekStart').value = defaultValueMatch ? defaultValueMatch[1] : '';
check('extracted a real default date from the rendered markup', !!defaultValueMatch);

// A real browser defaults an untouched <select> to its first <option>
// (density here) — our fake DOM doesn't parse HTML, so mirror that by
// hand, same reasoning as the date input above.
fakeDocument.getElementById('hmMetricSelect').value = 'density';

(async () => {
  await initHeatmap('chan-hm');
  await new Promise((r) => setTimeout(r, 0)); // let the async fetch/render settle

  check('initHeatmap triggered a fetch to /channel-heatmap', fetchCalls.some((c) => c.includes('/channel-heatmap')));
  check('fetch included the channelId', fetchCalls[0].includes('channel_id=chan-hm'));

  const gridHtml = elements['hmGrid'].innerHTML;
  console.log('\n=== grid HTML (first 500 chars) ===');
  console.log(gridHtml.slice(0, 500));
  check('grid renders 7 day rows', (gridHtml.match(/class="hm-day-label"/g) || []).length === 7);
  check('grid renders 24 cells per row (168 total)', (gridHtml.match(/class="hm-cell"/g) || []).length === 168);
  check('no literal \\\\uXXXX leaking into the rendered grid', !gridHtml.includes('\\u'));

  // Click a cell that has real data (day 0, hour 10 = 75% density)
  const cells = elements['hmGrid'].querySelectorAll('.hm-cell');
  const targetCell = cells.find((c) => c.dataset.day === '0' && c.dataset.hour === '10');
  check('target cell found in the parsed grid', !!targetCell);
  targetCell.listeners.click();

  const detailText = elements['hmDetail'].textContent;
  console.log('detail after click:', detailText);
  check('clicking a cell with data shows its percentage', detailText.includes('75%'));

  // Click an empty cell (hour 5 has no data for freshness/quality in
  // our mock — unlike density, which is a real 0%, not absence of data).
  fakeDocument.getElementById('hmMetricSelect').value = 'freshness';
  await getEl('hmMetricSelect').listeners.change();
  const cellsAfterMetricSwitch = elements['hmGrid'].querySelectorAll('.hm-cell');
  const emptyCell = cellsAfterMetricSwitch.find((c) => c.dataset.day === '0' && c.dataset.hour === '5');
  check('empty cell found after switching to freshness', !!emptyCell);
  emptyCell.listeners.click();
  console.log('detail after empty-cell click:', elements['hmDetail'].textContent);
  check('clicking an empty cell shows "aucune donnée"', elements['hmDetail'].textContent.includes('aucune donn\u00e9e'));

  // Today button resets the date and refetches
  fetchCalls = [];
  elements['hmTodayBtn'].listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  // Default is "the Monday of the current week", computed
  // independently here (not by re-importing snapToMondayIso) so this
  // test doesn't just check the function against itself.
  const now = new Date();
  const day = now.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  const monday = new Date(now.getTime());
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - daysSinceMonday);
  const expectedDefault = monday.toISOString().slice(0, 10);
  check('today button resets the date input to this week\u2019s Monday', elements['hmWeekStart'].value === expectedDefault);
  check('today button triggers a refetch', fetchCalls.length === 1);

  // --- Prev/next week navigation ---
  fetchCalls = [];
  const beforePrev = elements['hmWeekStart'].value;
  elements['hmPrevWeekBtn'].listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  const afterPrev = elements['hmWeekStart'].value;
  const expectedPrev = new Date(Date.parse(beforePrev + 'T00:00:00Z') - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  check('"previous week" shifts the date back exactly 7 days', afterPrev === expectedPrev);
  check('"previous week" triggers a refetch', fetchCalls.some((c) => c.includes('week_start=' + expectedPrev)));

  fetchCalls = [];
  elements['hmNextWeekBtn'].listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('"next week" (from the now-shifted date) moves forward 7 days, back to the original', elements['hmWeekStart'].value === beforePrev);
  check('"next week" triggers a refetch', fetchCalls.some((c) => c.includes('week_start=' + beforePrev)));

  // --- Truncation indicator — previously untested despite existing in
  // the code (found while answering a direct question about whether
  // this case is actually visible, not just theoretically handled). ---
  const hintBeforeTruncation = elements['hmHint'].textContent;
  check('no truncation note when truncated=false (the default mock payload)', !hintBeforeTruncation.includes('Volume important') && !hintBeforeTruncation.includes('volume important'));

  heatmapPayload.truncated = true;
  fakeDocument.getElementById('hmMetricSelect').value = 'quality';
  await getEl('hmMetricSelect').listeners.change();
  const hintAfterTruncation = elements['hmHint'].textContent;
  console.log('hmHint after truncated=true:', hintAfterTruncation);
  check('truncation note IS shown when truncated=true', hintAfterTruncation.includes('volume important'));
  check('the base metric hint is still present alongside the truncation note (appended, not replaced)', hintAfterTruncation.includes(HM_HINTS_QUALITY_SNIPPET));

  // Refresh AGAIN while still truncated — the note must not duplicate,
  // since hmRenderGrid resets hmHint's base text before the truncation
  // note gets appended on each call.
  fakeDocument.getElementById('hmMetricSelect').value = 'density';
  await getEl('hmMetricSelect').listeners.change();
  const hintAfterSecondRefresh = elements['hmHint'].textContent;
  const occurrences = (hintAfterSecondRefresh.match(/volume important/g) || []).length;
  check('truncation note does not duplicate across repeated refreshes (still exactly 1 occurrence)', occurrences === 1);

  // And confirm it correctly disappears again once truncated goes
  // back to false (e.g. the person narrows the query enough).
  heatmapPayload.truncated = false;
  fakeDocument.getElementById('hmMetricSelect').value = 'freshness';
  await getEl('hmMetricSelect').listeners.change();
  check('truncation note disappears once truncated=false again', !elements['hmHint'].textContent.includes('volume important'));

  // --- Empty-week hint (Cédric's "Viaggi & Sapori" bug report,
  // 2026-09-28): the heatmap always defaults to the real current
  // calendar week regardless of where the channel's own EPG coverage
  // actually sits, and this Frise/heatmap "different default week"
  // mismatch is exactly what made an entirely correct empty grid read
  // as a data bug. Real numbers from that actual report: the channel's
  // own current week (28/09) genuinely had zero programmes, while its
  // real coverage ran through 05/10. ---
  const emptyHeatmap = {
    days: ['Lun 28 sep', 'Mar 29 sep', 'Mer 30 sep', 'Jeu 1 oct', 'Ven 2 oct', 'Sam 3 oct', 'Dim 4 oct'],
    density: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0)),
    freshness: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => null)),
    quality: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => null)),
  };
  Object.assign(heatmapPayload.heatmap, emptyHeatmap);
  latestEpgDatePayload = { latest_epg_date: '2026-10-05T16:42:00.000Z' };

  fetchCalls = [];
  getEl('hmWeekStart').value = '2026-09-28';
  await getEl('hmWeekStart').listeners.change();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0)); // second tick — the latest-epg-date lookup is fire-and-forget, chained after the heatmap fetch itself

  check('an all-empty week triggers the latest-EPG-date lookup', fetchCalls.some((c) => c.includes('/channel-latest-epg-date') && c.includes('channel_id=chan-hm')));
  const hintEl = elements['hmEmptyWeekHint'];
  check('empty-week hint becomes visible when EPG coverage exists in a different week', !hintEl._classes.has('hidden'));
  check('empty-week hint names the real coverage date', hintEl.innerHTML.includes('05/10/2026'));
  check('empty-week hint offers a jump button', hintEl.innerHTML.includes('hmJumpToDataBtn'));

  fetchCalls = [];
  elements['hmJumpToDataBtn'].listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  check('clicking the jump button moves the week input to the real coverage week', elements['hmWeekStart'].value === '2026-10-05');
  check('clicking the jump button refetches the heatmap for that week', fetchCalls.some((c) => c.includes('/channel-heatmap') && c.includes('week_start=2026-10-05')));
  // Still an empty mock payload for that week (the point here is the
  // navigation, not the resulting grid) — but the displayed week now
  // equals the real coverage week, so there is genuinely nothing left
  // to jump to and the hint must retire itself rather than linger.
  check('hint disappears once the displayed week already matches the real coverage week', hintEl._classes.has('hidden'));

  // No known coverage anywhere (lookup fails, or the channel truly has
  // no programmes at all) — must never show a hint pointing nowhere.
  latestEpgDatePayload = { latest_epg_date: null };
  fetchCalls = [];
  getEl('hmWeekStart').value = '2026-01-05';
  await getEl('hmWeekStart').listeners.change();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  check('no jump hint when there is no known EPG coverage anywhere', elements['hmEmptyWeekHint']._classes.has('hidden'));

  // A week that genuinely has data must never show the hint either —
  // hmRefresh clears it up front on every call, but this confirms the
  // lookup itself is also skipped (hmIsWeekEmpty gates it) rather than
  // relying on that clear alone.
  Object.assign(heatmapPayload.heatmap, {
    density: Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => (h === 10 ? 50 : 0))),
    freshness: Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => (h === 10 ? 40 : null))),
    quality: Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => (h === 10 ? 80 : null))),
  });
  latestEpgDatePayload = { latest_epg_date: '2026-10-05T16:42:00.000Z' };
  fetchCalls = [];
  getEl('hmWeekStart').value = '2026-10-05';
  await getEl('hmWeekStart').listeners.change();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  check('a genuinely non-empty week never triggers the latest-EPG-date lookup', !fetchCalls.some((c) => c.includes('/channel-latest-epg-date')));
  check('hint stays hidden for a week that genuinely has data', elements['hmEmptyWeekHint']._classes.has('hidden'));

  console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
  process.exit(failures === 0 ? 0 : 1);
})();
