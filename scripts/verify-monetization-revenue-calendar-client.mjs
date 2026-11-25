// The Monétisation tab's daily revenue calendar — Cédric, three passes
// in one session (2026-09-25):
//   1) first version drew the whole imported period at once, columns=
//      weeks / rows=weekday, reusing .hm-cell/.hm-detail CSS.
//   2) "tu devais utiliser le meme composant qu'i affcihe un point,
//      comme ttes les autres heatmap!!" — rebuilt as a single
//      navigable week (prev/next), like the other heatmaps' own shape.
//   3) immediately after seeing THAT: "tu as fait n'importe quoi sur
//      la heatmap monetisation!! je veux le composant heatmap avec en
//      X les jours du lundi au dimanche, en y les dates, et la couleur
//      suivant le revenu." — an explicit, concrete spec. This test
//      locks in THAT final version: the whole imported period as
//      rows (one per calendar week, labeled by its own date), Monday
//      through Sunday as fixed columns, color = revenue, still on the
//      shared .hm-cell/.hm-detail/.hm-legend classes — and that row
//      labels/detail dates follow the selected language (a separate,
//      same-day request: "les dates doivent suivre le format selon la
//      langue"), not a hardcoded day/month order.

import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { MONETIZATION_VIEW_JS } from '../src/frontend/client/monetization-view.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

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
// to actually parse the innerHTML monCalRenderGrid sets on #monCalGrid
// and produce clickable fake elements, since the real function wires
// listeners onto the query result — same technique as
// verify-heatmap-client.mjs's makeGridEl.
function makeGridEl() {
  const el = rawMakeEl('monCalGrid');
  finalizeEl(el);
  const cellCache = new Map();
  el.querySelectorAll = (selector) => {
    if (selector !== '.hm-cell') return [];
    const matches = [...el.innerHTML.matchAll(/<button type="button" class="hm-cell"[^>]*data-date="([^"]*)"[^>]*data-value="([^"]*)"/g)];
    return matches.map((m) => {
      const key = m[1];
      if (!cellCache.has(key)) {
        const cellEl = finalizeEl(rawMakeEl('cell-' + key));
        cellEl.dataset = { date: m[1], value: m[2] };
        cellCache.set(key, cellEl);
      }
      return cellCache.get(key);
    });
  };
  return el;
}
elements['monCalGrid'] = makeGridEl();

const fakeDocument = { getElementById: (id) => elements[id] || (elements[id] = finalizeEl(rawMakeEl(id))), querySelectorAll: () => [] };

const stubs = `
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function kpiCard() { return ''; }
function authHeaders() { return { Authorization: 'Bearer test' }; }
const HM_RAMPS = { revenue: ['#FEF6DC', '#FCE8AE', '#FAD877', '#F5C242', '#D9A017', '#A8790E', '#6E4E08'] };
`;

const combined = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + MONETIZATION_VIEW_JS +
  '\nmodule.exports = { monetizationRevenueCalendarCardHtml, initMonetizationRevenueCalendar, setLocale };';
const fn = new Function('module', 'document', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, fakeDocument, { getItem: () => null, setItem() {} });
const { monetizationRevenueCalendarCardHtml, initMonetizationRevenueCalendar, setLocale } = mod.exports;

// =======================================================================
// Card markup — the heatmap's visual language, no week navigator (the
// whole period renders at once now), and the old markup genuinely gone.
// =======================================================================
{
  const html = monetizationRevenueCalendarCardHtml();
  check('reuses the real .hm-grid-wrap/.hm-detail/.hm-legend classes', html.includes('hm-grid-wrap') && html.includes('hm-detail') && html.includes('hm-legend'));
  check('has NO week navigator this time — the whole period shows at once', !html.includes('monCalPrevWeekBtn') && !html.includes('monCalNextWeekBtn') && !html.includes('monCalWeekStart'));
  check('the earlier single-week-view’s "latest" button is gone too', !html.includes('monCalLatestBtn'));
  check('the very first whole-period version’s own dead classes never came back', !html.includes('mon-cal-wrap') && !html.includes('mon-cal-row') && !html.includes('mon-cal-week-label'));
  check('no literal \\\\uXXXX leaking into the rendered markup', !html.includes('\\u'));
  const opens = (html.match(/<div/g) || []).length;
  const closes = (html.match(/<\/div>/g) || []).length;
  check('every <div> opened in this widget’s markup is properly closed', opens === closes && opens > 0);
}

// =======================================================================
// A daily_series spanning two weeks (a Rakuten-style monthly import) —
// 2026-08-24 and 2026-08-31 are both real Mondays (one week apart),
// verified independently rather than just assumed.
// =======================================================================
{
  const dailySeries = [
    { date: '2026-08-24', net_revenue: 1.5 },  // Monday, week 1
    { date: '2026-08-26', net_revenue: 3.0 },  // Wednesday, week 1
    { date: '2026-08-31', net_revenue: 9.0 },  // Monday, week 2 (busiest day)
  ];

  initMonetizationRevenueCalendar(dailySeries, '€');
  const gridHtml = elements['monCalGrid'].innerHTML;

  // X axis: Monday..Sunday as fixed column headers — Cédric's own words.
  check('the header row lists Monday through Sunday as columns (X axis)', gridHtml.includes('>Lun<') && gridHtml.includes('>Mar<') && gridHtml.includes('>Mer<') && gridHtml.includes('>Jeu<') && gridHtml.includes('>Ven<') && gridHtml.includes('>Sam<') && gridHtml.includes('>Dim<'));
  check('uses the dedicated 7-column grid classes (not the 24-hour ones)', gridHtml.includes('hm-hours-7') && gridHtml.includes('hm-row-7') && !gridHtml.includes('class="hm-row"') && !gridHtml.includes('class="hm-hours"'));

  // Y axis: TWO rows (one per calendar week covered), not a single week.
  check('renders one row PER WEEK of the imported period (Y axis = dates), not just one', (gridHtml.match(/class="hm-row-7"/g) || []).length === 2);
  check('renders 14 cells total (2 weeks × 7 days)', (gridHtml.match(/class="hm-cell"/g) || []).length === 14);

  // Row labels are dates, in French day/month order (default locale) —
  // not the raw ISO string, and not a hardcoded month/day order either.
  check('each row is labeled by its own date (Y axis), in French day/month order (24/08, not 08/24 or 2026-08-24)', gridHtml.includes('>24/08<') && gridHtml.includes('>31/08<'));

  // The busiest day overall (2026-08-31, 9.0) is the darkest ramp shade.
  check('the period’s single busiest day renders with the deepest ramp shade', gridHtml.includes('#6E4E08'));
  check('a day with no imported revenue uses the no-data color', gridHtml.includes('var(--line)'));

  const cells = elements['monCalGrid'].querySelectorAll('.hm-cell');
  check('exactly 14 distinct cells were parsed back out of the real markup', cells.length === 14);
  const busiestCell = cells.find((c) => c.dataset.date === '2026-08-31');
  check('the busiest day’s cell is present with its real value', !!busiestCell && busiestCell.dataset.value === '9');
  busiestCell.listeners.click();
  check('clicking a cell with data shows its (localized) date and amount in the detail line', elements['monCalDetail'].textContent.includes('31/08/2026') && elements['monCalDetail'].textContent.includes('9.00'));
  // Cédric, 2026-09-25: "PAreil si je click sur une case des heatmaps,
  // corrige le format de date et ajoute le nom du jour" — the weekday
  // name (2026-08-31 is a real Monday, "lundi") in front of the date.
  check('the click-detail date now leads with the weekday name (lundi)', elements['monCalDetail'].textContent.startsWith('lundi 31/08/2026'));

  const emptyCell = cells.find((c) => c.dataset.date === '2026-08-25');
  check('an empty-day cell is present with no value', !!emptyCell && emptyCell.dataset.value === '');
  emptyCell.listeners.click();
  check('clicking an empty-day cell shows "pas de donnée"', elements['monCalDetail'].textContent.includes('pas de donnée'));
}

// =======================================================================
// Language must flip the row-label/detail date order — the whole point
// of the same-day, separate request ("les dates doivent suivre le
// format selon la langue... verifie PARTOUT dans l'application").
// =======================================================================
{
  setLocale('en');
  const dailySeries = [
    { date: '2026-08-24', net_revenue: 1.5 },
    { date: '2026-08-31', net_revenue: 9.0 },
  ];
  initMonetizationRevenueCalendar(dailySeries, '€');
  const gridHtml = elements['monCalGrid'].innerHTML;
  check('in English, row labels flip to month/day order (08/24, not the French 24/08)', gridHtml.includes('>08/24<') && gridHtml.includes('>08/31<'));

  const cells = elements['monCalGrid'].querySelectorAll('.hm-cell');
  const busiestCell = cells.find((c) => c.dataset.date === '2026-08-31');
  busiestCell.listeners.click();
  check('in English, the click-detail date leads with the capitalized weekday name and a comma (Monday, 08/31/2026)', elements['monCalDetail'].textContent.startsWith('Monday, 08/31/2026'));

  setLocale('fr');
}

// =======================================================================
// Fewer than 2 days of data -> no-op, matching the caller's own
// "daily_series.length > 1" gate in monetizationStatsBody.
// =======================================================================
{
  elements['monCalGrid'].innerHTML = '<stale-marker></stale-marker>';
  initMonetizationRevenueCalendar([{ date: '2026-09-01', net_revenue: 5 }], '€');
  check('a single-day series is a no-op, never clears/repaints an already-rendered grid unexpectedly', elements['monCalGrid'].innerHTML === '<stale-marker></stale-marker>');
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
