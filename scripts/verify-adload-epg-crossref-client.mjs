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

const stubs = `function esc(s) { return String(s ?? ''); } function infoIcon() { return ''; } function dnaCard(title, tip, body, cls) { return '<div class="card ' + (cls||'') + '"><h3>' + title + '</h3>' + body + '</div>'; } function authHeaders() { return {}; } function snapToMondayIso(date) { const day = date.getUTCDay(); const daysSinceMonday = day === 0 ? 6 : day - 1; const monday = new Date(date.getTime()); monday.setUTCHours(0,0,0,0); monday.setUTCDate(monday.getUTCDate() - daysSinceMonday); return monday.toISOString().slice(0,10); }`;
const combined = stubs + '\n' + I18N_JS + '\n' + ADLOAD_VIEW_JS +
  '\nmodule.exports = { renderAdLoadCrossReferenceCard, adLoadCrossReferenceBody, correlateLoadAgainst, buildEpgCorrelationInsights, adLoadInsightsCard };';
const fn = new Function('module', 'document', 'fetch', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, { getElementById: () => null, querySelectorAll: () => [] }, async () => ({ ok: false }), { getItem: () => null, setItem() {} });
const { renderAdLoadCrossReferenceCard, adLoadCrossReferenceBody, correlateLoadAgainst, buildEpgCorrelationInsights, adLoadInsightsCard } = mod.exports;

// =======================================================================
// renderAdLoadCrossReferenceCard — gating
// =======================================================================
check('no channelId -> empty string, no card', renderAdLoadCrossReferenceCard(null) === '');
check('with a channelId -> renders the card + its placeholder body container', renderAdLoadCrossReferenceCard('chan1').includes('EPG') && renderAdLoadCrossReferenceCard('chan1').includes('id="adLoadCrossRefBody"'));
check('now has its OWN independent week navigator (Cédric\u2019s request: this widget should navigate through time like every other Ads-tab widget)', renderAdLoadCrossReferenceCard('chan1').includes('adCrossRefPrevWeekBtn') && renderAdLoadCrossReferenceCard('chan1').includes('adCrossRefWeekStart') && renderAdLoadCrossReferenceCard('chan1').includes('adCrossRefNextWeekBtn'));

// Regression guard for the exact bug Cédric hit: the nav-row wrapper
// div opened by the week-navigator buttons must be properly closed
// BEFORE the card's own closing tag, not fold the </div></div> pair
// into closing the CARD itself early — which silently pushed the
// hint text and the whole table outside the card's visual box
// (no border, no background, floating directly on the page). A
// simple open/close tag-count balance check catches this class of
// mistake directly, rather than relying on eyeballing a long
// concatenated HTML string.
{
  const html = renderAdLoadCrossReferenceCard('chan1');
  const opens = (html.match(/<div/g) || []).length;
  const closes = (html.match(/<\/div>/g) || []).length;
  check('every <div> opened in this widget\u2019s markup is properly closed (no early-closed card, the exact bug that pushed content outside the visual box)', opens === closes && opens > 0);
  // More specific than a bare count match: the hint text and the
  // cross-ref body container must land INSIDE the card's own closing
  // tag, not after it — checked by confirming the LAST </div> in the
  // string (closing the outermost card) comes after both of them.
  const bodyContainerIdx = html.indexOf('id="adLoadCrossRefBody"');
  const lastDivCloseIdx = html.lastIndexOf('</div>');
  check('the cross-reference body container renders INSIDE the card (before the card\u2019s own final closing tag)', bodyContainerIdx > 0 && bodyContainerIdx < lastDivCloseIdx);
}

// =======================================================================
// adLoadCrossReferenceBody — table content, using the REAL fixture's
// stats.series joined against a hand-built epgDaily (no real EPG data
// exists for this synthetic channel, so this is deliberately
// constructed rather than fixture-derived, same as the hourly heatmap's
// own synthetic fixture was).
// =======================================================================

function buildSyntheticEpgDaily(series) {
  // Aug 01 gets real, rich data; Aug 02 is a genuine "no EPG" day
  // (feed never checked); the rest get simple filler so there's
  // enough total days for the correlation tests further down.
  return series.map((s, i) => {
    if (s.date === '2026-08-02') return { date: s.date, program_count: 0, avg_slot_minutes: null, unique_title_count: 0, top_category: null };
    return {
      date: s.date,
      program_count: 10 + i,
      avg_slot_minutes: 20 + i * 2, // deliberately increasing — used by the correlation test below
      unique_title_count: 5 + (i % 4),
      top_category: { name: i % 2 === 0 ? 'Sport' : 'Documentaire', pct: 40 + (i % 20) },
    };
  });
}

{
  check('no epgDaily at all -> a "no EPG" message, not an "import first" one (stats is no longer required — a week can now have real EPG with zero ad-load imports)', adLoadCrossReferenceBody(null, null, false).includes('Aucun programme EPG'));
  check('epgDaily present but every day is empty (no EPG in D1 yet) -> explicit "no EPG" message, not an empty table', adLoadCrossReferenceBody(realStats, realStats.series.map((s) => ({ date: s.date, program_count: 0, avg_slot_minutes: null, unique_title_count: 0, top_category: null })), false).includes('Aucun programme EPG'));
}

{
  const epgDaily = buildSyntheticEpgDaily(realStats.series);
  const html = adLoadCrossReferenceBody(realStats, epgDaily, false);
  const bodyRows = (html.split('<tbody>')[1] || '').match(/<tr>/g) || [];
  check('table renders with one row per day (22, matching the real fixture)', bodyRows.length === 22);
  check('Aug 01 row shows the real avails/hour derived from the real fixture (103 avails -> 4.3/h)', html.includes('4.3 /h'));
  check('Aug 01 row shows the real charge from the real fixture (16.3%)', html.includes('16.3%'));
  check('Aug 01 row shows the synthetic EPG slot length (20 min)', html.includes('20 min'));
  check('Aug 02 (deliberately empty EPG day) shows em-dashes for EPG columns, not fabricated data', html.includes('—'));
  check('truncation note appears only when explicitly flagged', !html.includes('Volume important') && adLoadCrossReferenceBody(realStats, epgDaily, true).includes('Volume important'));
}

// =======================================================================
// Date-based alignment (the actual bug fix) — epgDaily can now have
// MORE days than stats.series (a week always shows all 7 EPG days,
// stats.series only ever contains days with REAL ad-load rows). A
// positional index match would silently pair the wrong day's numbers
// together the moment the two arrays' lengths diverge — exactly the
// scenario a future week (real EPG, zero ad-load imports yet) produces.
// =======================================================================
{
  // A 4-day epgDaily week where only days 2 and 4 (by DATE, not
  // position) have real ad-load rows — deliberately out of order in
  // stats.series relative to epgDaily, so a positional-index bug
  // would visibly misattribute the wrong ad numbers to the wrong day.
  const epgDaily = [
    { date: '2026-08-17', program_count: 5, avg_slot_minutes: 30, unique_title_count: 3, top_category: { name: 'Sport', pct: 50 } },
    { date: '2026-08-18', program_count: 5, avg_slot_minutes: 30, unique_title_count: 3, top_category: { name: 'Sport', pct: 50 } },
    { date: '2026-08-19', program_count: 5, avg_slot_minutes: 30, unique_title_count: 3, top_category: { name: 'Sport', pct: 50 } },
    { date: '2026-08-20', program_count: 5, avg_slot_minutes: 30, unique_title_count: 3, top_category: { name: 'Sport', pct: 50 } },
  ];
  const sparseStats = {
    series: [
      { date: '2026-08-20', avails_number: 480, load_pct: 99.9 }, // the LAST epg day, but FIRST in stats.series — would land on day 1 with a positional bug
      { date: '2026-08-18', avails_number: 24, load_pct: 1.1 },
    ],
  };
  const html = adLoadCrossReferenceBody(sparseStats, epgDaily, false);
  const rows = (html.split('<tbody>')[1] || '').split('<tr>').slice(1); // [17aug, 18aug, 19aug, 20aug] — split AFTER <tbody> so the <thead>'s own <tr> (column headers) never shifts the indices

  check('Aug 17 (no ad-load row at all) shows dashes in the ad columns, not borrowed numbers from another day', rows[0].includes('—') && !rows[0].includes('99.9%') && !rows[0].includes('1.1%'));
  check('Aug 18 shows ITS OWN real ad numbers (1.1%), matched by date — not Aug 20\u2019s, despite being second in the stats.series array', rows[1].includes('1.1%'));
  check('Aug 19 (no ad-load row at all) shows dashes too', rows[2].includes('—') && !rows[2].includes('99.9%') && !rows[2].includes('1.1%'));
  check('Aug 20 shows ITS OWN real ad numbers (99.9%), matched by date — not Aug 18\u2019s, despite being FIRST in the stats.series array (the exact case a positional-index bug would get backwards)', rows[3].includes('99.9%'));
}

{
  // A week with real EPG but stats is null entirely (genuinely zero
  // ad-load imports anywhere yet) — the table must still render with
  // real EPG columns and dashes for every ad column, not fall back to
  // an "import first" message (that guard was removed on purpose).
  const epgDaily = [{ date: '2026-08-17', program_count: 3, avg_slot_minutes: 25, unique_title_count: 2, top_category: { name: 'Docu', pct: 60 } }];
  const html = adLoadCrossReferenceBody(null, epgDaily, false);
  check('stats entirely null but real epgDaily present -> the table still renders with real EPG data', html.includes('25 min') && html.includes('rule-table'));
}

// =======================================================================
// correlateLoadAgainst — pure median-split comparison
// =======================================================================

{
  // Constructed so metric and load are PERFECTLY correlated (rank i -> both increase together), guaranteeing a detectable split.
  const epgDaily = realStats.series.map((s, i) => ({ avg_slot_minutes: i, program_count: 1 }));
  const seriesSortedByLoad = [...realStats.series].sort((a, b) => a.load_pct - b.load_pct);
  // Re-pair: give day i (by original order) the i-th smallest load_pct, so avg_slot_minutes (=i) and load_pct are co-increasing by construction.
  const pairedSeries = realStats.series.map((s, i) => seriesSortedByLoad[i]);

  const result = correlateLoadAgainst(epgDaily, pairedSeries, (d) => d.avg_slot_minutes);
  check('a genuinely monotonic relationship is detected: high group average load is above low group', result && result.highAvg > result.lowAvg);
  check('reports how many days actually had both metric and ad data', result && result.n === 22);
}

{
  check('too few days overall (< 2x the minimum group size) -> null, no false correlation claimed', correlateLoadAgainst([{ avg_slot_minutes: 10, program_count: 1 }], [{ load_pct: 15 }], (d) => d.avg_slot_minutes) === null);
  check('metric missing for every day (e.g. no EPG at all) -> null', correlateLoadAgainst(realStats.series.map(() => ({ avg_slot_minutes: null, program_count: 0 })), realStats.series, (d) => d.avg_slot_minutes) === null);
}

// =======================================================================
// buildEpgCorrelationInsights — full insight text, both axes
// =======================================================================

// Rank each day (by ORIGINAL date order, matching how series/epgDaily
// are actually paired by index everywhere in this codebase) by its
// own load_pct, then assign avg_slot_minutes proportional to that
// rank — a genuine, index-aligned monotonic relationship, built
// without ever reordering `series` itself (reordering it independently
// of epgDaily, as an earlier version of this test did, breaks the
// index-based pairing correlateLoadAgainst relies on — the exact bug
// this comment is now warning against).
// Rank each day (by ORIGINAL date order, matching how series/epgDaily
// are actually paired by index everywhere in this codebase) by its
// own load_pct, then assign avg_slot_minutes proportional to that
// rank — a genuine, index-aligned monotonic relationship, built
// without ever reordering `series` itself (reordering it independently
// of epgDaily, as an earlier version of this test did, breaks the
// index-based pairing correlateLoadAgainst relies on — the exact bug
// this comment is now warning against).
function rankSlotMinutesBySameIndexLoad(series) {
  const ranked = series.map((s, i) => ({ i, load: s.load_pct })).sort((a, b) => a.load - b.load);
  const rankByIndex = new Array(series.length);
  ranked.forEach(({ i }, rank) => { rankByIndex[i] = rank; });
  return series.map((s, i) => ({ date: s.date, program_count: 1, avg_slot_minutes: rankByIndex[i] * 3, unique_title_count: 5, top_category: null }));
}

{
  // The REAL fixture's own load_pct spread is only ~3 points
  // (16.3-19.6%) — even a mathematically perfect correlation on it
  // can't clear the 2-point group-average threshold (verified
  // directly: low/high group averages differ by only ~1.2 points at
  // best). That's a correct, honest outcome on THAT data, not a bug —
  // but proving the mechanism fires when a real signal EXISTS needs a
  // series with more spread than this particular real file happens to
  // have, so this block uses a synthetic one instead.
  const wideSeries = realStats.series.map((s, i) => ({ ...s, load_pct: 10 + i * 1.2 })); // 10% -> ~35% across 22 days
  const wideStats = { ...realStats, series: wideSeries };
  const epgDaily = rankSlotMinutesBySameIndexLoad(wideSeries);

  const insights = buildEpgCorrelationInsights(wideStats, epgDaily);
  check('a real, constructed slot-length correlation actually produces an insight', insights.some((ins) => ins.title.includes('longueur des cr\u00e9neaux')));
  check('the insight is explicitly hedged as observed-not-causal, never asserted as proven', insights.some((ins) => ins.body.includes('pas une causalit\u00e9 prouv\u00e9e')));
}

{
  // No real variation in the metric at all -> nothing to report, no fabricated insight.
  const epgDaily = realStats.series.map((s) => ({ date: s.date, program_count: 1, avg_slot_minutes: 30, unique_title_count: 10, top_category: null }));
  const insights = buildEpgCorrelationInsights(realStats, epgDaily);
  check('identical slot length every day -> no false "correlation" claimed', !insights.some((ins) => ins.title.includes('longueur des cr\u00e9neaux')));
}

{
  check('too few EPG days overall -> no correlation insights attempted at all', buildEpgCorrelationInsights(realStats, realStats.series.slice(0, 4).map((s) => ({ date: s.date, program_count: 1, avg_slot_minutes: 10, unique_title_count: 5, top_category: null }))).length === 0);
  check('no epgDaily at all -> empty array, no throw', buildEpgCorrelationInsights(realStats, []).length === 0);
}

// =======================================================================
// adLoadInsightsCard — combines both the daily-stats axes AND the EPG correlation axes
// =======================================================================
{
  const wideSeries = realStats.series.map((s, i) => ({ ...s, load_pct: 10 + i * 1.2 }));
  const wideStats = { ...realStats, series: wideSeries };
  const epgDaily = rankSlotMinutesBySameIndexLoad(wideSeries);
  const withoutEpg = adLoadInsightsCard(wideStats);
  const withEpg = adLoadInsightsCard(wideStats, epgDaily);
  check('adding EPG correlation data produces MORE insight items than the stats-only version', (withEpg.match(/insight-item/g) || []).length > (withoutEpg.match(/insight-item/g) || []).length);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
