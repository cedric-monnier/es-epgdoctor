// Cedric's follow-up once break-level data actually existed in
// production: the trend chart only ever plotted one point per DAY,
// even once break data made hourly resolution possible - "maintenant
// on a plus de precision de données, il faut gerer ca". His explicit
// choice: automatic switch to hourly points whenever break data
// exists, no selector. This tests the full client-side wiring -
// resolveTrendSeriesAndAvg, adLoadTrendChart's own hourly-mode
// detection, adLoadTooltipHtml's hourly label, and adLoadStatsBody's
// end-to-end rendering.

import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' - ' + label);
  if (!cond) failures++;
}

const stubs = `
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function kpiCard(label, value, foot) { return '<div class="kpi">' + label + ':' + value + (foot ? ':' + foot : '') + '</div>'; }
function authHeaders() { return {}; }
const IS_ADMIN = true;
function snapToMondayIso(date) { return '2026-08-17'; }
const HM_RAMPS = { density: ['#000'] };
function dnaCard(title, tooltipText, innerHtml, extraClass) {
  return '<div class="card' + (extraClass ? ' ' + extraClass : '') + '">' + innerHtml + '</div>';
}
`;

const combined = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + ADLOAD_VIEW_JS +
  '\nmodule.exports = { adLoadTrendChart, adLoadTooltipHtml, adLoadStatsBody, resolveTrendSeriesAndAvg };';
const fn = new Function('module', 'document', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, { getElementById: () => null, querySelectorAll: () => [] }, { getItem: () => null, setItem() {} });
const { adLoadTrendChart, adLoadTooltipHtml, adLoadStatsBody, resolveTrendSeriesAndAvg } = mod.exports;

const dailySeries = [
  { date: '2026-08-20', avails_number: 100, load_pct: 17 },
  { date: '2026-08-21', avails_number: 110, load_pct: 18 },
  { date: '2026-08-22', avails_number: 90, load_pct: 15 },
];
// No more tooltip_date field here (Cédric, 2026-09-25: it was removed
// server-side in lib/adload.js since the server can't know the client's
// locale — labels are now built client-side from date+hour via
// adLoadTrendNavPointLabel, in formatLocalizedShortDate's language-aware
// order).
const hourlySeries = [
  { date: '2026-08-20', hour: 10, avails_number: 6, load_pct: 2.5 },
  { date: '2026-08-20', hour: 20, avails_number: 8, load_pct: 3.3 },
  { date: '2026-08-21', hour: 5, avails_number: 3, load_pct: 1.3 },
];

// =======================================================================
// resolveTrendSeriesAndAvg — the single decision point both rendering
// and hover-wiring share
// =======================================================================
{
  const stats = { series: dailySeries, avails_per_day_avg: 100 };
  const hourlyTrend = { series: hourlySeries, avg_avails_per_hour: 5.7 };
  const result = resolveTrendSeriesAndAvg(stats, hourlyTrend);
  check('hourlyTrend wins when present with >= 2 points - the daily series is NOT what gets shown', result.series === hourlySeries);
  check('the HOURLY average is used as the reference, not the daily one - comparing an hourly count against a daily average would be meaningless', result.avg === 5.7);
}

{
  const stats = { series: dailySeries, avails_per_day_avg: 100 };
  const result = resolveTrendSeriesAndAvg(stats, null);
  check('no hourlyTrend at all -> falls back to the day-level series, unchanged behavior for a channel with no break data', result.series === dailySeries && result.avg === 100);
}

{
  const stats = { series: dailySeries, avails_per_day_avg: 100 };
  const result = resolveTrendSeriesAndAvg(stats, { series: [hourlySeries[0]], avg_avails_per_hour: 6 }); // only 1 point
  check('hourlyTrend with fewer than 2 points falls back to daily too - matches adLoadTrendChart\u2019s own "series.length < 2" no-op threshold, so the two never disagree about which mode is active', result.series === dailySeries);
}

// =======================================================================
// adLoadTrendChart - automatic hourly-mode detection
// =======================================================================
{
  const dailyHtml = adLoadTrendChart(dailySeries, 100);
  check('daily series -> the axis label uses day-of-month digits (e.g. "20"), not an hour suffix', dailyHtml.includes('>20<') && !dailyHtml.includes('10h<'));
  check('daily series -> the footer label reads "coupures / jour"', dailyHtml.includes('coupures / jour'));
  // Cédric, 2026-09-25: start/end labels are now built via
  // formatLocalizedShortDate (utils.js), which renders the default
  // French locale as day/month ("20/08"), not the raw ISO string.
  check('daily series -> the start/end labels are the localized dates (French day/month order, not raw ISO)', dailyHtml.includes('>20/08<') && dailyHtml.includes('>22/08<'));
}

{
  const hourlyHtml = adLoadTrendChart(hourlySeries, 5.7);
  check('hourly series (detected via the .hour field on each point) -> the footer label switches to "coupures / heure"', hourlyHtml.includes('coupures / heure'));
  check('hourly series -> axis labels use hour suffixes ("10h"), not bare day-of-month digits', hourlyHtml.includes('10h<'));
  // Cédric, 2026-09-25: tooltip_date is gone (removed server-side); the
  // label is now built client-side via adLoadTrendNavPointLabel, which
  // still combines the localized date with the hour suffix, just no
  // longer from a server-precomputed field.
  check('hourly series -> the start/end labels use the full date+hour label, not just the bare date (which would be ambiguous across same-day points)', hourlyHtml.includes('20/08 10h') && hourlyHtml.includes('21/08 05h'));
}

// =======================================================================
// adLoadTooltipHtml - hourly label + correct reference average
// =======================================================================
{
  const dailyTip = adLoadTooltipHtml(dailySeries[0], 100);
  // Cédric, 2026-09-25: tooltips now go through adLoadTrendNavPointLabel
  // -> formatLocalizedShortDate, so a daily point shows "20/08" (French
  // day/month, no year), not the raw ISO date.
  check('daily point tooltip shows the localized date', dailyTip.includes('20/08'));
}

{
  const hourlyTip = adLoadTooltipHtml(hourlySeries[0], 5.7);
  // Cédric, 2026-09-25: tooltip_date is gone; the date+hour label is now
  // built client-side (adLoadTrendNavPointLabel), still date+hour, not
  // the bare date alone.
  check('hourly point tooltip uses the date+hour label, not the bare date alone', hourlyTip.includes('20/08 10h'));
  // hourlySeries[0].avails_number = 6, avg_avails_per_hour = 5.7 -> delta = (6-5.7)/5.7*100 = 5.3% roughly
  check('the "vs moyenne" delta is computed against the HOURLY average passed in, not some other reference - a genuinely small delta here (avails=6 vs avg=5.7), not the wildly-wrong deeply-negative delta a daily average (e.g. 100) would produce for an hourly count', hourlyTip.includes('vs moyenne') && !hourlyTip.includes('-94'));
}

// =======================================================================
// adLoadStatsBody - end-to-end: hourly trend wins, note appears, and
// disappears again when there's no break data
// =======================================================================
{
  const stats = {
    avails_per_day_avg: 100, avails_per_day_min: 90, avails_per_day_max: 110,
    avails_per_hour_avg: 4.2, avail_duration_avg_s: 30, avail_duration_stdev_s: 0.5,
    load_pct_avg: 17, load_pct_min: 15, load_pct_max: 18,
    period: { start: '2026-08-20', end: '2026-08-22', days: 3 },
    series: dailySeries,
  };
  const hourlyTrend = { series: hourlySeries, avg_avails_per_hour: 5.7 };
  const html = adLoadStatsBody(stats, hourlyTrend);
  check('when hourly trend data exists, the chart actually renders hourly points (hour suffix present)', html.includes('10h<'));
  check('an explanatory note tells the person the chart switched to hourly resolution automatically', html.includes('Vue horaire'));
  check('the top KPI row still reflects the WHOLE-PERIOD daily-level stats, unaffected by the chart\u2019s own hourly zoom', html.includes('100') && html.includes('17%'));
}

{
  const stats = {
    avails_per_day_avg: 100, avails_per_day_min: 90, avails_per_day_max: 110,
    avails_per_hour_avg: 4.2, avail_duration_avg_s: 30, avail_duration_stdev_s: 0.5,
    load_pct_avg: 17, load_pct_min: 15, load_pct_max: 18,
    period: { start: '2026-08-20', end: '2026-08-22', days: 3 },
    series: dailySeries,
  };
  const html = adLoadStatsBody(stats, null);
  check('no hourly trend data (e.g. a channel with only daily-aggregate imports, no breaks) -> stays at daily resolution, same as before this feature existed', html.includes('coupures / jour') && !html.includes('Vue horaire'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
