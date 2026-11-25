import { readFileSync } from 'fs';
import { parseAdLoadCsv, computeAdLoadStats } from '../src/lib/adload.js';
import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const csv = readFileSync(new URL('../fixtures/ad-load-scte-sample.csv', import.meta.url), 'utf8');
const { rows } = parseAdLoadCsv(csv);
const realStats = computeAdLoadStats(rows);

const stubs = `function esc(s) { return String(s ?? ''); } function infoIcon(t) { return '[i:' + t + ']'; }
function dnaCard(title, tooltipText, innerHtml, extraClass) {
  return '<div class="card' + (extraClass ? ' ' + extraClass : '') + '">' +
    '<div class="widget-header"><h3 style="margin:0;">' + esc(title) + '</h3>' + infoIcon(tooltipText) + '</div>' +
    innerHtml +
    '</div>';
}`;
const combined = stubs + '\n' + I18N_JS + '\n' + ADLOAD_VIEW_JS + '\nmodule.exports = { buildAdLoadInsights, adLoadInsightsCard, distinctWeekCount };';
const fn = new Function('module', 'document', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, { querySelectorAll: () => [] }, { getItem: () => null, setItem() {} });
const { buildAdLoadInsights, adLoadInsightsCard, distinctWeekCount } = mod.exports;

// --- Pinned against the real fixture: exactly the 4 axes discussed
// with Cédric before this was implemented — a genuine known-answer
// check, not tuned after the fact to match the code's output. ---
{
  const insights = buildAdLoadInsights(realStats);
  check('real fixture: exactly 4 insights fire (one per axis, none skipped)', insights.length === 4);

  const byTitle = Object.fromEntries(insights.map((i) => [i.title, i.body]));
  check('Axis 1 fires: fixed avail-duration policy (stdev 0.2s on a 137.5s avg is well under 3%)', 'Politique de dur\u00e9e de coupure fixe' in byTitle);
  check('Axis 1 body cites the real numbers (137.5s, \u03c3 0.2s)', byTitle['Politique de dur\u00e9e de coupure fixe'].includes('137.5s') && byTitle['Politique de dur\u00e9e de coupure fixe'].includes('0.2s'));

  check('Axis 2 fires: "proche d\u2019un rep\u00e8re" (load_pct_max 19.6 >= 18 threshold)', 'Charge proche d\u2019un rep\u00e8re r\u00e9glementaire courant' in byTitle);
  check('Axis 2 body cites the real max/avg (19.6%, 18%) and hedges as informational, not legal advice', byTitle['Charge proche d\u2019un rep\u00e8re r\u00e9glementaire courant'].includes('19.6%') && byTitle['Charge proche d\u2019un rep\u00e8re r\u00e9glementaire courant'].includes('pas un avis juridique'));

  check('Axis 3 fires: "stable" (16.3 to 19.6 = 3.3pt spread, under the 4pt threshold)', 'Charge stable d\u2019un jour \u00e0 l\u2019autre' in byTitle);
  check('Axis 3 body cites the real spread (16.3% \u00e0 19.6%)', byTitle['Charge stable d\u2019un jour \u00e0 l\u2019autre'].includes('16.3%') && byTitle['Charge stable d\u2019un jour \u00e0 l\u2019autre'].includes('19.6%'));

  check('Axis 4 fires: "stable sur la p\u00e9riode" (22 days, essentially flat trend on the real fixture)', 'Charge publicitaire stable sur la p\u00e9riode' in byTitle);
}

// --- Axis 1: duration variability above the 3% threshold suppresses the "fixed policy" framing entirely ---
{
  const variableDurationStats = { ...realStats, avail_duration_avg_s: 100, avail_duration_stdev_s: 10 }; // 10% relative stdev
  const insights = buildAdLoadInsights(variableDurationStats);
  check('high avail-duration variability: Axis 1 does not fire at all (no false "fixed" claim)', !insights.some((i) => i.title.includes('dur\u00e9e de coupure fixe')));
}

// --- Axis 2: both sides of the regulatory-headroom threshold ---
{
  const lowLoad = { ...realStats, load_pct_max: 10, load_pct_avg: 8 };
  const lowInsights = buildAdLoadInsights(lowLoad);
  check('low load (max 10%, under the 18% threshold): "marge disponible" framing, not "proche d\u2019un rep\u00e8re"', lowInsights.some((i) => i.title.includes('Marge disponible')) && !lowInsights.some((i) => i.title.includes('Charge proche')));

  const highLoad = { ...realStats, load_pct_max: 19.9, load_pct_avg: 19 };
  const highInsights = buildAdLoadInsights(highLoad);
  check('load right at the boundary (18%): still triggers the "proche" framing (>= not >)', buildAdLoadInsights({ ...realStats, load_pct_max: 18, load_pct_avg: 18 }).some((i) => i.title.includes('Charge proche')));
  check('high load (19.9%): "proche d\u2019un rep\u00e8re" framing, not "marge disponible"', highInsights.some((i) => i.title.includes('Charge proche')) && !highInsights.some((i) => i.title.includes('Marge disponible')));
}

// --- Axis 3: both sides of the day-to-day variability threshold ---
{
  const wideSpread = { ...realStats, load_pct_min: 10, load_pct_max: 20 }; // 10pt spread, well over the 4pt threshold
  const insights = buildAdLoadInsights(wideSpread);
  check('wide day-to-day spread (10pt): "variable" framing, not "stable"', insights.some((i) => i.title.includes('variable')) && !insights.some((i) => i.title.includes('stable d\u2019un jour')));
}

// --- Axis 4: trend detection needs at least 8 days, and both up/down directions are labeled correctly ---
{
  const tooShort = { ...realStats, series: realStats.series.slice(0, 5) }; // only 5 days
  const insights = buildAdLoadInsights(tooShort);
  check('too few days (5, under the 8-day minimum): Axis 4 doesn\u2019t fire at all rather than risk reading noise as a trend', !insights.some((i) => i.title.includes('sur la p\u00e9riode') && (i.title.includes('hausse') || i.title.includes('baisse') || i.title.includes('stable sur'))));

  const risingSeries = Array.from({ length: 10 }, (_, i) => ({ date: '2026-08-' + String(i + 1).padStart(2, '0'), avails_number: 100 + i * 10, avails_duration_s: 13000, avail_minutes_per_hour: 9, load_pct: 15 }));
  const risingInsights = buildAdLoadInsights({ ...realStats, series: risingSeries });
  check('a clear upward trend (100 -> 190 avails/day over 10 days) is labeled "en hausse"', risingInsights.some((i) => i.title.includes('en hausse')));

  const fallingSeries = Array.from({ length: 10 }, (_, i) => ({ date: '2026-08-' + String(i + 1).padStart(2, '0'), avails_number: 200 - i * 10, avails_duration_s: 13000, avail_minutes_per_hour: 9, load_pct: 15 }));
  const fallingInsights = buildAdLoadInsights({ ...realStats, series: fallingSeries });
  check('a clear downward trend is labeled "en baisse"', fallingInsights.some((i) => i.title.includes('en baisse')));
}

// --- Axis 5 (weekday vs weekend) — prepared ahead of having enough
// real data, per Cédric's explicit request. Gated on DISTINCT WEEKS
// covered (8+), not day count — confirmed both that it stays silent
// on the real (4-week) fixture and that it correctly fires once a
// long enough synthetic period is given. ---
{
  check('distinctWeekCount: real fixture (22 days, Aug 1-22) spans 4 distinct Monday-starting weeks', distinctWeekCount(realStats.series.map((s) => s.date)) === 4);
  check('real fixture (4 weeks, under the 8-week threshold): the weekend axis does NOT fire, even though it technically has >=5 days on each side', !buildAdLoadInsights(realStats).some((i) => i.title.includes('week-end')));
}

function buildSyntheticWeeklySeries(weekCount, weekdayLoad, weekendLoad) {
  const series = [];
  const start = new Date('2026-06-01T00:00:00.000Z'); // a real Monday
  for (let i = 0; i < weekCount * 7; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    const dow = d.getUTCDay();
    const isWeekend = dow === 0 || dow === 6;
    series.push({
      date: d.toISOString().slice(0, 10), avails_number: 100, avails_duration_s: 13750,
      avail_minutes_per_hour: 9.5, load_pct: isWeekend ? weekendLoad : weekdayLoad,
    });
  }
  return series;
}

{
  // Exactly 7 weeks — one short of the 8-week minimum — must NOT fire, even with a huge, unambiguous gap.
  const series = buildSyntheticWeeklySeries(7, 15, 30);
  const stats = { avail_duration_avg_s: 137.5, avail_duration_stdev_s: 5, load_pct_max: 30, load_pct_avg: 18, load_pct_min: 15, series };
  check('7 weeks (one short of the 8-week minimum): weekend axis stays silent even with a huge, obvious gap (15% vs 30%)', !buildAdLoadInsights(stats).some((i) => i.title.includes('week-end')));
}

{
  // Exactly 8 weeks, a real gap -> fires, with the correct direction and the actual week count cited.
  const series = buildSyntheticWeeklySeries(8, 15, 25);
  const stats = { avail_duration_avg_s: 137.5, avail_duration_stdev_s: 5, load_pct_max: 25, load_pct_avg: 17, load_pct_min: 15, series };
  const insights = buildAdLoadInsights(stats);
  const weekendInsight = insights.find((i) => i.title.includes('week-end'));
  check('exactly 8 weeks (the minimum), real gap (15% vs 25%): the weekend axis fires', Boolean(weekendInsight));
  check('correct direction: "plus élevée le week-end" when weekend load actually IS higher', weekendInsight && weekendInsight.body.includes('plus \u00e9lev\u00e9e le week-end'));
  check('cites the real week count (8) and the real per-bucket averages', weekendInsight && weekendInsight.body.includes('Sur 8 semaines') && weekendInsight.body.includes('25%') && weekendInsight.body.includes('15%'));
  check('hedged as observed-not-causal, same discipline as every other axis', weekendInsight && weekendInsight.body.includes('pas une causalit\u00e9 prouv\u00e9e'));
}

{
  // 8+ weeks but load is opposite direction (higher on weekdays) -> correct direction wording, not a copy-pasted default.
  const series = buildSyntheticWeeklySeries(10, 22, 12);
  const stats = { avail_duration_avg_s: 137.5, avail_duration_stdev_s: 5, load_pct_max: 22, load_pct_avg: 18, load_pct_min: 12, series };
  const weekendInsight = buildAdLoadInsights(stats).find((i) => i.title.includes('week-end'));
  check('opposite direction (weekdays higher): wording correctly says "plus faible le week-end", not the other way around', weekendInsight && weekendInsight.body.includes('plus faible le week-end'));
}

{
  // 8+ weeks but no real gap (within the 2-point threshold) -> stays silent, not a forced "no difference" insight either.
  const series = buildSyntheticWeeklySeries(9, 18, 18.5);
  const stats = { avail_duration_avg_s: 137.5, avail_duration_stdev_s: 5, load_pct_max: 18.5, load_pct_avg: 18, load_pct_min: 18, series };
  check('9 weeks but load nearly identical weekday/weekend (0.5pt gap, under the 2pt threshold): stays silent', !buildAdLoadInsights(stats).some((i) => i.title.includes('week-end')));
}

{
  check('empty series -> no throw, no weekend insight', !buildAdLoadInsights({ ...realStats, series: [] }).some((i) => i.title.includes('week-end')));
}

// --- Rendering ---
{
  const html = adLoadInsightsCard(realStats);
  check('rendered as its own card, gold-bordered ("next-layer-card") — same treatment as dna-view.js\u2019s "Pistes de programmation"', html.includes('class="card next-layer-card"'));
  check('rendered body includes the "Pistes publicitaires" heading', html.includes('Pistes publicitaires'));
  check('rendered body includes all 4 insight titles as .insight-item entries', (html.match(/class="insight-item"/g) || []).length === 4);
  check('rendered body explicitly disclaims automatic diagnosis / legal advice', html.includes('jamais un diagnostic automatique'));

  const emptyHtml = adLoadInsightsCard({ series: [], avail_duration_avg_s: null, avail_duration_stdev_s: null, load_pct_max: null, load_pct_min: null, load_pct_avg: null });
  check('no insights fire at all -> empty string, not an empty card shell', emptyHtml === '');
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
