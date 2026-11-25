// The Ad Load trend chart's windowed navigation (adload-view.js) —
// Cédric's explicit report: with break-level data imported over
// several weeks, the chart crammed hundreds of hourly points into
// one static view with no way to navigate through time. Fixed with
// pure client-side windowing (the full series is already entirely
// loaded, no extra network round trip needed) — one week (168 hourly
// points) at a time in hourly view, with ← Semaine / Semaine →
// navigation, same convention every other week-navigable widget in
// this app already uses. Daily view is deliberately never windowed
// (far fewer points at that granularity).

import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeEl(id) {
  const el = { id, innerHTML: '', outerHTML: '', textContent: '', listeners: {}, _classes: new Set() };
  el.classList = { add: (c) => el._classes.add(c), remove: (c) => el._classes.delete(c), contains: (c) => el._classes.has(c) };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  el.getBoundingClientRect = () => ({ left: 0, top: 0 });
  el.querySelectorAll = () => [];
  return el;
}

function buildHarness() {
  const elements = {};
  const fakeDocument = { getElementById: (id) => { if (!elements[id]) elements[id] = makeFakeEl(id); return elements[id]; }, querySelectorAll: () => [] };
  const stubs = `function esc(s) { return String(s ?? ''); } function infoIcon(t) { return '[i:' + t + ']'; } function authHeaders() { return {}; }`;
  const combined = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + ADLOAD_VIEW_JS + '\nmodule.exports = { adLoadTrendSectionHtml, initAdLoadTrendNav, adLoadTrendWindowSize, setLocale };';
  const fn = new Function('module', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, { getItem: () => null, setItem() {} });
  return { ...mod.exports, elements };
}

function buildHourlySeries(days) {
  const series = [];
  const start = new Date('2026-08-22T00:00:00Z');
  for (let i = 0; i < days * 24; i++) {
    const t = new Date(start.getTime() + i * 3600000);
    series.push({ date: t.toISOString().slice(0, 10), hour: t.getUTCHours(), avails_number: 3, avails_duration_s: 200, load_pct: 5 });
  }
  return series;
}

function buildDailySeries(days) {
  const series = [];
  const start = new Date('2026-08-01T00:00:00Z');
  for (let i = 0; i < days; i++) {
    const t = new Date(start.getTime() + i * 86400000);
    series.push({ date: t.toISOString().slice(0, 10), avails_number: 100, avails_duration_s: 13000, load_pct: 5 });
  }
  return series;
}

// =======================================================================
// Window sizing — hourly windows to a week, daily never windows
// =======================================================================
{
  const { adLoadTrendWindowSize } = buildHarness();
  const hourly = buildHourlySeries(18);
  check('an hourly series (432 points, matching the real reported scale) windows to exactly one week (168 points)', adLoadTrendWindowSize(hourly) === 168);

  const daily = buildDailySeries(40);
  check('a daily series is never windowed — the whole thing counts as its own \u201cwindow\u201d', adLoadTrendWindowSize(daily) === 40);
}

// =======================================================================
// Nav controls only appear when actually needed
// =======================================================================
{
  const { adLoadTrendSectionHtml } = buildHarness();
  const hourly = buildHourlySeries(18);
  const html = adLoadTrendSectionHtml(hourly, 3);
  check('nav controls render when the full series exceeds one week', html.includes('adLoadTrendPrevBtn') && html.includes('adLoadTrendNextBtn'));
}

{
  const { adLoadTrendSectionHtml } = buildHarness();
  const shortHourly = buildHourlySeries(3); // under one week — everything already fits
  const html = adLoadTrendSectionHtml(shortHourly, 3);
  check('no nav controls when the full hourly series already fits within one week', !html.includes('adLoadTrendPrevBtn'));
}

{
  const { adLoadTrendSectionHtml } = buildHarness();
  const daily = buildDailySeries(60);
  const html = adLoadTrendSectionHtml(daily, 100);
  check('daily view never shows nav controls, even with 60 points \u2014 Cédric\u2019s report was specifically about the hourly view', !html.includes('adLoadTrendPrevBtn'));
}

// =======================================================================
// Defaults to the MOST RECENT window, same "today first" convention
// as every other navigable widget in this app
// =======================================================================
{
  const { adLoadTrendSectionHtml } = buildHarness();
  const hourly = buildHourlySeries(18);
  const html = adLoadTrendSectionHtml(hourly, 3);
  check('the default window is the most recent one \u2014 the \u201cnext\u201d button starts disabled (nothing more recent exists)', html.includes('id="adLoadTrendNextBtn" disabled'));
  check('the \u201cprev\u201d button starts enabled (older data genuinely exists to look at)', !html.includes('id="adLoadTrendPrevBtn" disabled'));
  // French day/month order (the default locale, client/i18n.js's
  // CURRENT_LOCALE) \u2014 C\u00e9dric, 2026-09-25: this label used to hand-build
  // a fixed month/day order regardless of language; formatLocalizedShortDate
  // (utils.js) now defers to the real locale, so "08/09" here (day/month)
  // is the CORRECT French rendering of 2026-09-08, not "09/08".
  check('the default window\u2019s label shows the real most-recent dates (08/09, the last real day in the series, in French day/month order)', html.includes('08/09'));
}

// =======================================================================
// Real click-driven navigation — the actual bug fix, not just the
// windowing math in isolation
// =======================================================================
{
  const { adLoadTrendSectionHtml, initAdLoadTrendNav, elements } = buildHarness();
  const hourly = buildHourlySeries(18); // spans 2026-08-22 through 2026-09-08

  // French day/month order throughout this block (default locale) —
  // e.g. 2026-09-02 renders "02/09", not "09/02".
  const initialHtml = adLoadTrendSectionHtml(hourly, 3);
  const initialLabel = initialHtml.match(/ad-load-trend-nav-label">([^<]+)</)[1];
  check('a real initial window label is rendered', initialLabel.includes('02/09') && initialLabel.includes('08/09'));

  initAdLoadTrendNav(hourly, 3);
  check('the prev button genuinely has a click listener wired', typeof elements['adLoadTrendPrevBtn'].listeners.click === 'function');

  elements['adLoadTrendPrevBtn'].listeners.click();
  const afterPrevLabel = elements['adLoadTrendWrap'].outerHTML.match(/ad-load-trend-nav-label">([^<]+)</)[1];
  check('clicking prev genuinely moves the visible window one week earlier', afterPrevLabel.includes('26/08') && afterPrevLabel.includes('01/09'));
  check('the re-rendered wrap keeps the nav buttons wired for a second click (re-wiring, not a one-shot listener)', typeof elements['adLoadTrendPrevBtn'].listeners.click === 'function');

  elements['adLoadTrendPrevBtn'].listeners.click();
  const afterSecondPrevLabel = elements['adLoadTrendWrap'].outerHTML.match(/ad-load-trend-nav-label">([^<]+)</)[1];
  check('a second click reaches the real start of the series (22/08)', afterSecondPrevLabel.includes('22/08'));
  check('prev becomes disabled once the real start of the series is reached, not before', elements['adLoadTrendWrap'].outerHTML.includes('adLoadTrendPrevBtn" disabled'));

  elements['adLoadTrendNextBtn'].listeners.click();
  const afterNextLabel = elements['adLoadTrendWrap'].outerHTML.match(/ad-load-trend-nav-label">([^<]+)</)[1];
  check('clicking next from the start genuinely moves forward again, not stuck', afterNextLabel.includes('29/08') && afterNextLabel.includes('04/09'));
}

// =======================================================================
// A brand-new series (e.g. a fresh re-import) resets to the most
// recent window rather than keeping a stale navigation position from
// a completely different dataset
// =======================================================================
{
  const harness = buildHarness();
  const seriesA = buildHourlySeries(18);
  harness.adLoadTrendSectionHtml(seriesA, 3);
  harness.initAdLoadTrendNav(seriesA, 3);
  harness.elements['adLoadTrendPrevBtn'].listeners.click(); // navigate away from the default window

  const seriesB = buildHourlySeries(10); // a genuinely NEW array — simulates a fresh re-import
  const htmlB = harness.adLoadTrendSectionHtml(seriesB, 3);
  check('a genuinely new series (different array reference, e.g. a fresh re-import) resets to ITS OWN most recent window, not a stale index from the old dataset', htmlB.includes('id="adLoadTrendNextBtn" disabled'));
}

// =======================================================================
// Cédric, 2026-09-25, from a real screenshot of exactly this label
// showing "10/03 00h" (month/day) while the app was in French: this nav
// label must genuinely FOLLOW the selected language, not just happen to
// default to one fixed order. Switching to English must flip the order.
// =======================================================================
{
  const { adLoadTrendSectionHtml, setLocale } = buildHarness();
  const hourly = buildHourlySeries(18); // spans 2026-08-22 through 2026-09-08
  setLocale('en');
  const html = adLoadTrendSectionHtml(hourly, 3);
  const label = html.match(/ad-load-trend-nav-label">([^<]+)</)[1];
  check('switching to English flips the nav label to month/day order (09/08, not the French 08/09)', label.includes('09/08') && label.includes('09/02'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
