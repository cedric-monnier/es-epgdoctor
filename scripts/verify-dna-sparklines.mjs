import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';
import { CONTENT_VIEW_JS } from '../src/frontend/client/content-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// Same stub shape used elsewhere for these two fragments together —
// renderSparkline lives in content-view.js, dna-view.js's own
// renderDnaBody calls it as a cross-fragment forward reference (both
// concatenated into the same real script, see frontend/index.js).
const stubs = `
const $ = (id) => document.getElementById(id);
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function kpiCard(label, value, foot, tooltip, sparklineSvg) {
  return '<div class="kpi-card" data-label="' + label + '">' + (sparklineSvg ? '<div class="kpi-sparkline">' + sparklineSvg + '</div>' : '') + '</div>';
}
function dnaCard(title, tooltipText, innerHtml) { return '<div class="card">' + innerHtml + '</div>'; }
function dnaBarRow() { return ''; }
function donutChart() { return ''; }
function fmtHours(h) { return h == null ? null : h + 'h'; }
function tlFmtDay() { return ''; }
function tlFmtHM() { return ''; }
const HM_RAMPS = { density: ['a'] };
`;

const SAMPLE_DNA = {
  program_count: 20, unique_title_count: 6, repetition_rate_pct: 40, total_minutes: 600,
  top_categories: [], daypart_profile: [], duration_profile: [{ label: 'x', pct: 100, count: 20 }],
  duration_histogram: [], most_repeated: [], top_keywords: [], languages: [],
  median_duration_minutes: 30, mean_duration_minutes: 30, top5_airtime_pct: 60, top10_airtime_pct: 80,
  repeat_airtime_pct: 35, airings_per_asset: 3.3, median_reair_interval_hours: 12, reairs_within_24h_pct: 50,
  rating_mix: [], coverage: { category: 'no', image: 'no', language: 'no' }, franchise_groups: [],
};

const SAMPLE_TREND = [
  { label: '2026-07-27', unique_title_count: 4, repetition_rate_pct: 20, top5_airtime_pct: 50 },
  { label: '2026-08-03', unique_title_count: 5, repetition_rate_pct: 30, top5_airtime_pct: 55 },
  { label: '2026-08-10', unique_title_count: 6, repetition_rate_pct: 40, top5_airtime_pct: 60 },
];

function buildEnv() {
  const combined = stubs + '\n' + I18N_JS + '\n' + DNA_VIEW_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { renderDnaBody };';
  const fn = new Function('module', 'window', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  const fakeDocument = { querySelectorAll: () => [] };
  const fakeLocalStorage = { getItem: () => null, setItem() {} };
  fn(mod, {}, fakeDocument, fakeLocalStorage);
  return mod.exports;
}

{
  const { renderDnaBody } = buildEnv();

  const withoutTrend = renderDnaBody(SAMPLE_DNA, 'chan1');
  check('no trend passed (3rd param omitted) -> no sparkline rendered at all', !withoutTrend.includes('kpi-sparkline'));

  const withTrend = renderDnaBody(SAMPLE_DNA, 'chan1', SAMPLE_TREND);
  check('a real 3-point trend -> exactly 3 sparklines rendered (Taux de rediffusion, Concentration du catalogue, Ampleur du catalogue)', (withTrend.match(/kpi-sparkline/g) || []).length === 3);
  check('sparkline appears inside the "Taux de rediffusion" KPI card', withTrend.indexOf('kpi-sparkline') > withTrend.indexOf('data-label="Taux de rediffusion"') && withTrend.indexOf('kpi-sparkline') < withTrend.indexOf('data-label="Concentration du catalogue"'));
  check('"Format typique" (duration) never gets a sparkline — a typical program length doesn\u2019t trend as naturally as a count/rate does', withTrend.slice(withTrend.indexOf('data-label="Format typique"'), withTrend.indexOf('data-label="Taux de rediffusion"')).indexOf('kpi-sparkline') === -1);

  const tooShort = renderDnaBody(SAMPLE_DNA, 'chan1', [{ label: 'x', unique_title_count: 1, repetition_rate_pct: 10, top5_airtime_pct: 50 }]);
  check('a trend with fewer than 2 points -> no sparkline at all (renderSparkline itself no-ops below 2 points)', !tooShort.includes('kpi-sparkline'));

  const emptyTrend = renderDnaBody(SAMPLE_DNA, 'chan1', []);
  check('an empty trend array -> no sparkline, no throw', !emptyTrend.includes('kpi-sparkline'));
}

{
  // No dna at all -> the existing "no data" empty state, unaffected by the new trend parameter.
  const { renderDnaBody } = buildEnv();
  check('null dna with a trend passed anyway -> still the plain empty state, no crash', renderDnaBody(null, 'chan1', SAMPLE_TREND).includes('empty'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
