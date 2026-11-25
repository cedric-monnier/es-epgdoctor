// The fill-rate heatmap card's client-side wiring — Cédric's explicit
// first objective for the Ad Server integration, rendered as a
// day/hour grid mirroring the existing hourly heatmap. Tests the
// full round trip: card renders with its own independent week nav,
// a real fetch to /channel-ad-fill-heatmap fires on init, the grid
// reflects the real cell data, and the honest "no data to compare"
// vs "Ad Server unreachable" distinction both surface correctly.

import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' - ' + label);
  if (!cond) failures++;
}

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', className: '', disabled: false, value: '', listeners: {}, _classes: new Set() };
}
function finalizeEl(el) {
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    contains: (c) => el._classes.has(c),
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  el.click = () => { if (el.listeners.click) el.listeners.click(); };
  el.querySelectorAll = () => [];
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}
const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };

const stubs = `
const $ = (id) => document.getElementById(id);
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function kpiCard() { return ''; }
function authHeaders() { return { Authorization: 'Bearer test' }; }
function snapToMondayIso(date) { return date.toISOString().slice(0, 10); }
function tzRemapWeekGrid(cells) { return cells; }
const HM_RAMPS = { density: ['#000'], fillrate: ['#A32D2D','#E24B4A','#F09595','#FFD966','#97C459','#639922','#27500A'] };
`;

function buildEnv(fetchImpl) {
  const combined = stubs + '\n' + I18N_JS + '\n' + ADLOAD_VIEW_JS +
    '\nmodule.exports = { renderAdFillRateHeatmap, initAdFillRateHeatmap };';
  const fn = new Function('module', 'document', 'fetch', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fetchImpl, { getItem: () => null, setItem() {} });
  return mod.exports;
}

// =======================================================================
// Markup — the card, its own independent week nav, and the 3-color legend
// =======================================================================
{
  const { renderAdFillRateHeatmap } = buildEnv(async () => ({ ok: false }));
  const html = renderAdFillRateHeatmap('chan1');
  check('the card title is present', html.includes('Taux de remplissage Ad Server'));
  check('has its OWN week navigator, independent ids from the hourly heatmap', html.includes('adFillHmPrevWeekBtn') && html.includes('adFillHmWeekStart') && html.includes('adFillHmNextWeekBtn') && html.includes('adFillHmTodayBtn'));
  check('the legend distinguishes all three states (gray = no request, plus the fill-rate gradient ends)', html.includes('Aucune demande') && html.includes('Mal rempli') && html.includes('Bien rempli'));
  check('renders nothing at all without a channelId', renderAdFillRateHeatmap(null) === '');
}

// =======================================================================
// Init fetches the real endpoint with the right params, and paints the grid
// =======================================================================
{
  let fetchCalls = [];
  const fakeFetch = async (urlStr) => {
    fetchCalls.push(urlStr);
    return {
      ok: true,
      json: async () => ({
        heatmap: {
          days: ['Lun 17 ao\u00fbt', 'Mar 18 ao\u00fbt', 'Mer 19 ao\u00fbt', 'Jeu 20 ao\u00fbt', 'Ven 21 ao\u00fbt', 'Sam 22 ao\u00fbt', 'Dim 23 ao\u00fbt'],
          cells: Array.from({ length: 7 }, (_, d) =>
            Array.from({ length: 24 }, (_, h) => {
              if (d === 0 && h === 10) return { fill_rate_pct: 100, filled: 2, not_filled: 0, no_request: 0, total_breaks: 2 };
              if (d === 0 && h === 14) return { fill_rate_pct: 0, filled: 0, not_filled: 0, no_request: 1, total_breaks: 1 };
              return null;
            })
          ),
        },
        ad_serving_warning: null,
      }),
    };
  };

  const { renderAdFillRateHeatmap, initAdFillRateHeatmap } = buildEnv(fakeFetch);
  renderAdFillRateHeatmap('chan1'); // populates the elements the real markup would define
  getEl('adFillHmWeekStart').value = '2026-08-17';
  initAdFillRateHeatmap('chan1');
  await new Promise((r) => setTimeout(r, 0));

  check('a real fetch to the fill-heatmap endpoint fired with the channel_id and week_start', fetchCalls.some((u) => u.includes('/channel-ad-fill-heatmap') && u.includes('channel_id=chan1') && u.includes('week_start=2026-08-17')));

  const gridHtml = getEl('adFillHmGrid').innerHTML; if (process.env.DBG) console.log('GRID', gridHtml.slice(0, 600));
  check('a fully-filled hour renders with the greenest ramp shade', gridHtml.includes('#27500A'));
  check('an hour that is 100% NO_REQUEST renders in neutral gray, not the red end of the gradient', gridHtml.includes('var(--gray)'));
}

// =======================================================================
// No breaks scheduled this week -> an honest "nothing to compare" message
// =======================================================================
{
  const fakeFetch = async () => ({ ok: true, json: async () => ({ heatmap: null, ad_serving_warning: null }) });
  const { renderAdFillRateHeatmap, initAdFillRateHeatmap } = buildEnv(fakeFetch);
  renderAdFillRateHeatmap('chan1');
  getEl('adFillHmWeekStart').value = '2026-08-17';
  initAdFillRateHeatmap('chan1');
  await new Promise((r) => setTimeout(r, 0));
  check('no scheduled breaks this week -> a clear "nothing to compare" message, not a blank/broken grid', getEl('adFillHmGrid').innerHTML.includes('Aucune coupure programmée'));
}

// =======================================================================
// Ad Server unreachable -> the warning surfaces directly, so an
// all-gray grid never reads as a real commercial finding
// =======================================================================
{
  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({
      heatmap: {
        days: ['Lun 17 ao\u00fbt', 'Mar 18 ao\u00fbt', 'Mer 19 ao\u00fbt', 'Jeu 20 ao\u00fbt', 'Ven 21 ao\u00fbt', 'Sam 22 ao\u00fbt', 'Dim 23 ao\u00fbt'],
        cells: Array.from({ length: 7 }, (_, d) =>
          Array.from({ length: 24 }, (_, h) => (d === 0 && h === 10 ? { fill_rate_pct: 0, filled: 0, not_filled: 0, no_request: 1, total_breaks: 1 } : null))
        ),
      },
      ad_serving_warning: 'Erreur réseau vers l\u2019Ad Server : network down',
    }),
  });
  const { renderAdFillRateHeatmap, initAdFillRateHeatmap } = buildEnv(fakeFetch);
  renderAdFillRateHeatmap('chan1');
  getEl('adFillHmWeekStart').value = '2026-08-17';
  initAdFillRateHeatmap('chan1');
  await new Promise((r) => setTimeout(r, 0));
  check('an Ad Server warning surfaces directly in the detail line, explaining WHY the grid is all gray', getEl('adFillHmDetail').textContent.includes('network down'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
