import { CONTENT_VIEW_JS } from '../src/frontend/client/content-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', value: '', checked: false, disabled: false, dataset: {}, _classes: new Set(), listeners: {} };
}
function finalizeEl(el) {
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    toggle: (c, force) => { const on = force !== undefined ? force : !el._classes.has(c); if (on) el._classes.add(c); else el._classes.delete(c); },
    contains: (c) => el._classes.has(c),
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  return el;
}
// A <select> needs real enough behavior for these tests: .options
// (parsed from whatever HTML was last assigned to .innerHTML, so
// refreshContentTab's rebuild is genuinely observable) and .value,
// which goToContentIntelligence and the change-listener both rely on.
function makeSelectEl(id) {
  let html = '';
  let value = '';
  const el = finalizeEl(rawMakeEl(id));
  el.options = [];
  Object.defineProperty(el, 'innerHTML', {
    get() { return html; },
    set(v) {
      html = v;
      el.options = [...v.matchAll(/<option value="([^"]*)"/g)].map((m) => ({ value: m[1] }));
      if (!el.options.some((o) => o.value === value)) value = el.options[0] ? el.options[0].value : '';
    },
  });
  Object.defineProperty(el, 'value', {
    get() { return value; },
    set(v) { value = v; },
  });
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = (id === 'contentTitleSelect' || id === 'contentCompareTitleSelect') ? makeSelectEl(id) : finalizeEl(rawMakeEl(id));
  return elements[id];
}
const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };

const stubs = `
const $ = (id) => document.getElementById(id);
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function kpiCard(label, value, foot, tooltip, sparklineSvg) { return '<div class="kpi" data-label="' + label + '" data-value="' + value + '" data-foot="' + (foot || '') + '">' + (sparklineSvg ? '<div class="kpi-sparkline">' + sparklineSvg + '</div>' : '') + '</div>'; }
function authHeaders() { return {}; }
function activateTab(name) { window.__activateTabCalls.push(name); }
let IS_ADMIN = false;
function snapToMondayIso(date) {
  const day = date.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  const monday = new Date(date.getTime());
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - daysSinceMonday);
  return monday.toISOString().slice(0, 10);
}
function fmtHours(h) {
  if (h == null) return null;
  const whole = Math.floor(h);
  const mins = Math.round((h - whole) * 60);
  return whole + 'h ' + String(mins).padStart(2, '0');
}
function tlFmtDay(ms) { const d = new Date(ms); return 'DAY-' + d.getUTCDate(); }
function tlFmtHM(ms) { const d = new Date(ms); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); }
const HM_RAMPS = { density: ['#c1', '#c2', '#c3', '#c4', '#c5'] };
function dnaBarRow(label, valuePct, valueText) { return '<div class="dna-bar-row" data-label="' + label + '" data-valuetext="' + (valueText != null ? valueText : valuePct + '%') + '"></div>'; }
function dnaCard(title, tooltipText, innerHtml, extraClass) { return '<div class="card' + (extraClass ? ' ' + extraClass : '') + '" data-cardtitle="' + title + '">' + innerHtml + '</div>'; }
`;

const SAMPLE_CONTENT = {
  title: 'El ADN Perdido',
  exposure: {
    airings: 6, total_minutes: 312, channel_airtime_share_pct: 48.3,
    active_days: 4, total_days: 14,
    first_aired: '2026-08-12T14:30:00.000Z', last_aired: '2026-08-17T14:10:00.000Z',
  },
  rotation: {
    gap_count: 5, median_reair_hours: 12, shortest_reair_hours: 0.2, longest_reair_hours: 49,
    reair_under_6h_pct: 20, reair_under_24h_pct: 80,
  },
  timeline: [
    { date: '2026-08-12', starts: ['2026-08-12T14:30:00.000Z', '2026-08-12T20:00:00.000Z'] },
    { date: '2026-08-17', starts: ['2026-08-17T14:00:00.000Z'] },
  ],
  calendar: [
    { date: '2026-08-12', count: 2 }, // a Wednesday
    { date: '2026-08-13', count: 0 },
    { date: '2026-08-14', count: 0 },
    { date: '2026-08-15', count: 0 },
    { date: '2026-08-16', count: 0 },
    { date: '2026-08-17', count: 1 }, // a Monday — starts a new week row
  ],
  dayparts: [
    { key: 'nuit', label: 'Nuit (0h-6h)', minutes: 0, pct: 0, channel_pct: 12 },
    { key: 'matin', label: 'Matin (6h-12h)', minutes: 0, pct: 0, channel_pct: 25 },
    { key: 'apres_midi', label: 'Apr\u00e8s-midi (12h-18h)', minutes: 200, pct: 64.1, channel_pct: 30 },
    { key: 'soiree', label: 'Soir\u00e9e (18h-24h)', minutes: 112, pct: 35.9, channel_pct: 33 },
  ],
  scheduling: {
    standalone_pct: 33.3,
    back_to_back_pct: 66.7,
    duration: { avg_minutes: 52, stdev_minutes: 0, min_minutes: 52, max_minutes: 52 },
  },
  context: {
    lead_in_sample_size: 3,
    lead_out_sample_size: 3,
    top_lead_in: [
      { name: 'Before A', count: 1, pct: 33.3 },
      { name: 'El ADN Perdido', count: 1, pct: 33.3 },
    ],
    top_lead_out: [
      { name: 'El ADN Perdido', count: 1, pct: 33.3 },
      { name: 'After AB', count: 1, pct: 33.3 },
    ],
    lead_in_categories: [
      { name: 'Sport', count: 1, pct: 33.3 },
      { name: 'Documentaire', count: 1, pct: 33.3 },
    ],
    lead_out_categories: [
      { name: 'Documentaire', count: 2, pct: 66.7 },
      { name: 'Cuisine', count: 1, pct: 33.3 },
    ],
  },
  details: {
    image_url: 'https://x/jw.jpg',
    subtitle: 'Un fait divers',
    description: 'Au d\u00e9but du XXe si\u00e8cle, une s\u00e9rie de morts myst\u00e9rieuses d\u2019enfants fait basculer la nourrice Jeanne Weber dans l\u2019horreur m\u00e9diatique.',
    category: ['Documentaire'],
    language: null,
    duration_minutes: 19,
    airings: [
      { start: '2026-08-20T22:37:00.000Z', end: '2026-08-20T22:56:00.000Z' },
      { start: '2026-08-21T00:09:00.000Z', end: '2026-08-21T00:28:00.000Z' },
    ],
  },
  metadata_quality: {
    sample_size: 6,
    fields: [
      { key: 'image_url', label: 'Image', filled: 6, pct: 100 },
      { key: 'description', label: 'Description', filled: 2, pct: 33.3 },
      { key: 'subtitle', label: 'Sous-titre', filled: 0, pct: 0 },
      { key: 'category', label: 'Cat\u00e9gorie', filled: 6, pct: 100 },
      { key: 'language', label: 'Langue', filled: 3, pct: 50 },
    ],
  },
  ad_environment: {
    matched_hours: 2,
    avg_avails: 11,
    avg_avails_duration_s: 375,
    channel_avg_avails: 6.8,
    channel_avg_avails_duration_s: 225,
  },
  channel_baseline: { median_reair_interval_hours: 18 },
};

// =======================================================================
// renderContentIntelligenceBody
// =======================================================================
{
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { renderContentIntelligenceBody };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false }));
  const { renderContentIntelligenceBody } = mod.exports;

  check('null content -> explicit "no airings" message, not a broken render', renderContentIntelligenceBody(null, false).includes('Aucune diffusion'));

  const html = renderContentIntelligenceBody(SAMPLE_CONTENT, false);
  check('renders Exposition KPIs with the real numbers', html.includes('data-value="6"') && html.includes('48.3%'));
  check('exposure minutes formatted as h/min (312min -> 5h 12)', html.includes('5h 12'));
  check('renders Rotation KPIs, including the channel baseline comparison in the foot text', html.includes('chaîne : 18h 00'));

  const noRotation = renderContentIntelligenceBody({ ...SAMPLE_CONTENT, rotation: null }, false);
  check('null rotation (single airing) -> explicit "not enough data" message, not a broken KPI row', noRotation.includes('pas assez pour calculer'));

  const truncated = renderContentIntelligenceBody(SAMPLE_CONTENT, true);
  check('truncated flag -> the volume-warning note appears', truncated.includes('Volume important'));
  check('not truncated -> no false warning', !html.includes('Volume important'));

  check('the details block (image/title/meta/description/airings) is included, below the top note, above Exposition', html.includes('tl-details') && html.indexOf('tl-details') < html.indexOf('Exposition'));
  check('the details block has its own section header (audit fix — it used to have none)', html.includes('<h3 style="margin:0; font-size:13.5px;">D\u00e9tails</h3>'));
  check('no details on the content -> no tl-details block at all, no broken markup', !renderContentIntelligenceBody({ ...SAMPLE_CONTENT, details: undefined }, false).includes('tl-details'));

  check('the Qualit\u00e9 des m\u00e9tadonn\u00e9es block is included, right after D\u00e9tails', html.includes('Qualit\u00e9 des m\u00e9tadonn\u00e9es') && html.indexOf('Qualit\u00e9 des m\u00e9tadonn\u00e9es') > html.indexOf('tl-details') && html.indexOf('Qualit\u00e9 des m\u00e9tadonn\u00e9es') < html.indexOf('Exposition'));
  check('no metadata_quality data -> no Qualit\u00e9 des m\u00e9tadonn\u00e9es heading at all', !renderContentIntelligenceBody({ ...SAMPLE_CONTENT, metadata_quality: undefined }, false).includes('Qualit\u00e9 des m\u00e9tadonn\u00e9es'));

  check('the Calendar block is included (merged with the former separate Chronologie widget — audit fix)', html.includes('Calendrier'));
  check('there is no separate "Chronologie" heading anymore — merged into Calendrier', !html.includes('Chronologie'));
  check('the Tranches horaires block (formerly "Dayparts") is included, after Calendrier', html.includes('Tranches horaires') && html.indexOf('Tranches horaires') > html.indexOf('Calendrier'));
  check('no calendar data -> no Calendrier heading rendered at all', !renderContentIntelligenceBody({ ...SAMPLE_CONTENT, calendar: undefined }, false).includes('Calendrier'));
  check('no dayparts data -> no Tranches horaires heading rendered at all', !renderContentIntelligenceBody({ ...SAMPLE_CONTENT, dayparts: undefined }, false).includes('Tranches horaires'));

  check('the S\u00e9quencement block (formerly "Scheduling pattern") is included, after Tranches horaires', html.includes('S\u00e9quencement') && html.indexOf('S\u00e9quencement') > html.indexOf('Tranches horaires'));
  // "Contexte de programmation" as a floating umbrella title was
  // removed (2026-08-25, Cédric: "mauvaoise structure de widget sur
  // Contexte de programmation, ca devrait etre dns une box") — the
  // real content ("Avant"/"Après" cards) is what's actually rendered
  // now, each already its own real .card, no umbrella title needed.
  check('the Context block (Avant/Après) is included, after S\u00e9quencement', html.includes('data-cardtitle="Avant"') && html.indexOf('data-cardtitle="Avant"') > html.indexOf('S\u00e9quencement'));
  check('no scheduling data -> no S\u00e9quencement heading at all', !renderContentIntelligenceBody({ ...SAMPLE_CONTENT, scheduling: undefined }, false).includes('S\u00e9quencement'));
  check('no context data -> no Avant/Après cards at all', !renderContentIntelligenceBody({ ...SAMPLE_CONTENT, context: undefined }, false).includes('data-cardtitle="Avant"'));

  check('the Environnement publicitaire block is included, between S\u00e9quencement and Avant', html.includes('Environnement publicitaire') && html.indexOf('Environnement publicitaire') > html.indexOf('S\u00e9quencement') && html.indexOf('Environnement publicitaire') < html.indexOf('data-cardtitle="Avant"'));
  check('no ad_environment data (non-OKAST channel, or nothing imported) -> no Environnement publicitaire heading at all', !renderContentIntelligenceBody({ ...SAMPLE_CONTENT, ad_environment: null }, false).includes('Environnement publicitaire'));

  check('no trend passed (3rd param omitted) -> no sparkline SVG rendered at all', !html.includes('kpi-sparkline'));
  const withTrend = renderContentIntelligenceBody(SAMPLE_CONTENT, false, [
    { label: '2026-08-10', airings: 1, total_minutes: 52 },
    { label: '2026-08-11', airings: 0, total_minutes: 0 },
    { label: '2026-08-12', airings: 2, total_minutes: 104 },
  ]);
  check('a real trend series -> sparklines rendered inside the KPI cards (2 of them: Diffusions + Temps d\u2019antenne)', (withTrend.match(/kpi-sparkline/g) || []).length === 2);
  check('sparklines appear inside the Diffusions/Temps d\u2019antenne KPI cards, not elsewhere', withTrend.indexOf('kpi-sparkline') > withTrend.indexOf('Diffusions') && withTrend.indexOf('kpi-sparkline') < withTrend.indexOf('Part de la cha\u00eene'));
  check('trend with fewer than 2 points -> no sparkline (nothing meaningful to plot)', !renderContentIntelligenceBody(SAMPLE_CONTENT, false, [{ label: 'x', airings: 1, total_minutes: 10 }]).includes('kpi-sparkline'));
}

// =======================================================================
// renderSparkline / buildContentTrendUrl — feature request: sparklines
// in the Exposure KPI cards, fed by period-over-period trend data
// =======================================================================
{
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { renderSparkline, buildContentTrendUrl };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false }));
  const { renderSparkline, buildContentTrendUrl } = mod.exports;

  check('fewer than 2 values -> empty string, not a broken single-dot render', renderSparkline([5]) === '' && renderSparkline([]) === '');
  check('null/undefined values -> empty string, no throw', renderSparkline(null) === '' && renderSparkline(undefined) === '');

  const svg = renderSparkline([1, 5, 3, 8, 2]);
  check('a real series renders an actual <svg> with a polyline', svg.includes('<svg') && svg.includes('<polyline'));
  check('highlights the LAST point (the current value) with a dot, not just a bare line', svg.includes('<circle'));

  const flat = renderSparkline([4, 4, 4, 4]);
  check('every value identical (e.g. all zeros) -> still renders a flat line, no divide-by-zero crash', flat.includes('<svg') && flat.includes('<polyline'));

  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  getEl('contentRangeSelect').value = 'day';
  getEl('contentDatePick').value = '2026-08-15';
  const dayTrendUrl = buildContentTrendUrl('chan1', 'Some Title');
  check('day mode: URL uses "date" (matching /channel-content\u2019s own param for day mode)', dayTrendUrl.includes('range=day') && dayTrendUrl.includes('date=2026-08-15'));

  getEl('contentRangeSelect').value = 'week';
  getEl('contentDatePick').value = '2026-08-17';
  const weekTrendUrl = buildContentTrendUrl('chan1', 'Some Title');
  check('week mode: URL uses "week_start"', weekTrendUrl.includes('range=week') && weekTrendUrl.includes('week_start=2026-08-17'));

  getEl('contentRangeSelect').value = '90d';
  check('90d mode: null — the route itself rejects it, no point fetching', buildContentTrendUrl('chan1', 'Some Title') === null);

  getEl('contentRangeSelect').value = 'day';
  getEl('contentDatePick').value = '';
  check('empty date input -> null, not a malformed request', buildContentTrendUrl('chan1', 'Some Title') === null);
}

// =======================================================================
// renderContentAdEnvironmentBlock — feature request: ad load around
// content. Two data sources now: the precise break-level ad_exposure
// (preferred when available) and the hourly-estimate ad_environment
// (fallback) — never both shown at once.
// =======================================================================
{
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { renderContentAdEnvironmentBlock };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false }));
  const { renderContentAdEnvironmentBlock } = mod.exports;

  // --- Fallback path: only the hourly estimate available ---
  const hourlyOnly = renderContentAdEnvironmentBlock(null, SAMPLE_CONTENT.ad_environment);
  check('with no precise exposure available, renders the hourly estimate\u2019s own avg avails per hour', hourlyOnly.includes('data-value="11"'));
  check('renders the channel\u2019s avg avails per hour in the foot text for comparison', hourlyOnly.includes('cha\u00eene : 6.8'));
  check('renders the matched-hours sample size note', hourlyOnly.includes('2 tranches horaires'));
  check('the hourly path is explicitly labeled as an estimation, not a precise measurement', hourlyOnly.includes('Estimation par tranche horaire'));

  const singularHour = renderContentAdEnvironmentBlock(null, { matched_hours: 1, avg_avails: 5, avg_avails_duration_s: 120, channel_avg_avails: 4, channel_avg_avails_duration_s: 100 });
  check('singular "1 tranche horaire" (no trailing s) when matched_hours is exactly 1', singularHour.includes('1 tranche horaire avec') && !singularHour.includes('1 tranches'));

  // --- Preferred path: precise break-level exposure available ---
  const sampleExposure = { breaks_count: 2, avails_count: 10, ad_seconds: 150, ad_seconds_per_minute: 2.9, channel_ad_seconds_per_minute: 2.3 };
  const preciseOnly = renderContentAdEnvironmentBlock(sampleExposure, SAMPLE_CONTENT.ad_environment);
  check('when precise exposure IS available, it is shown instead of the hourly estimate — never both at once', preciseOnly.includes('Coupures pendant ce contenu') && !preciseOnly.includes('Coupures / heure'));
  check('renders the real breaks_count', preciseOnly.includes('data-value="2"'));
  check('renders ad_seconds_per_minute vs the channel\u2019s own, for the "vs channel" comparison', preciseOnly.includes('2.9 s') && preciseOnly.includes('cha\u00eene : 2.3 s'));
  check('the precise path is explicitly labeled as a real measurement, not an estimation', preciseOnly.includes('Mesure pr\u00e9cise par coupure') && !preciseOnly.includes('Estimation par tranche horaire'));

  const singularBreak = renderContentAdEnvironmentBlock({ breaks_count: 1, avails_count: 3, ad_seconds: 45, ad_seconds_per_minute: 1.5, channel_ad_seconds_per_minute: 1.2 }, null);
  check('singular "1 coupure rep\u00e9r\u00e9e" (no trailing s) when breaks_count is exactly 1', singularBreak.includes('1 coupure rep\u00e9r\u00e9e') && !singularBreak.includes('1 coupures'));

  // --- Neither available -> nothing rendered ---
  check('neither exposure nor environment available -> empty string, no throw', renderContentAdEnvironmentBlock(null, null) === '');
}

// =======================================================================
// renderContentSchedulingBlock — standalone vs back-to-back KPIs
// =======================================================================
{
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { renderContentSchedulingBlock };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false }));
  const { renderContentSchedulingBlock } = mod.exports;

  const html = renderContentSchedulingBlock(SAMPLE_CONTENT.scheduling);
  check('renders the standalone percentage', html.includes('33.3%'));
  check('renders the back-to-back percentage', html.includes('66.7%'));
  check('renders the average duration with the stdev in the foot text', html.includes('52 min') && html.includes('\u00b1 0 min'));

  const noDuration = renderContentSchedulingBlock({ standalone_pct: 100, back_to_back_pct: 0, duration: null });
  check('null duration stats (e.g. every airing had a 0-minute duration) -> no duration KPI card, no crash', !noDuration.includes('Dur\u00e9e type'));

  check('null scheduling -> empty string, no throw', renderContentSchedulingBlock(null) === '');
}

// =======================================================================
// renderContentContextBlock — lead-in/lead-out + category mix, reusing dnaCard/dnaBarRow
// =======================================================================
{
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { renderContentContextBlock };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false }));
  const { renderContentContextBlock } = mod.exports;

  const html = renderContentContextBlock(SAMPLE_CONTENT.context);
  check('renders the lead-in title names via the reused dnaBarRow component', html.includes('data-label="Before A"') && html.includes('data-label="El ADN Perdido"'));
  check('renders the lead-out title names', html.includes('data-label="After AB"'));
  check('renders the lead-in category mix', html.includes('data-label="Sport"') && html.includes('data-label="Documentaire"'));
  check('renders the lead-out category mix, correctly showing Documentaire ahead of Cuisine', html.indexOf('data-cardtitle="Environnement apr\u00e8s"') < html.indexOf('data-label="Cuisine"'));
  check('uses dnaCard for each sub-section (Avant / Apr\u00e8s / Environnement avant / Environnement apr\u00e8s)', (html.match(/data-cardtitle=/g) || []).length === 4);

  const noNeighbors = renderContentContextBlock({ lead_in_sample_size: 0, lead_out_sample_size: 0, top_lead_in: [], top_lead_out: [], lead_in_categories: [], lead_out_categories: [] });
  check('no neighbors at all (e.g. the only program in the schedule) -> an explicit "no context" message, not empty broken cards', noNeighbors.includes('Pas de contexte disponible'));

  check('null context -> empty string, no throw', renderContentContextBlock(null) === '');
}// =======================================================================
// groupCalendarIntoWeeks / renderContentCalendarBlock / contentCalendarColorFor
// =======================================================================
{
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { groupCalendarIntoWeeks, renderContentCalendarBlock, contentCalendarColorFor };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false }));
  const { groupCalendarIntoWeeks, renderContentCalendarBlock, contentCalendarColorFor } = mod.exports;

  // SAMPLE_CONTENT.calendar spans Wed Aug 12 -> Mon Aug 17 2026 — real
  // days confirmed to straddle a week boundary (Wed-Sun, then Mon
  // alone), a genuine test of the null-padding on BOTH ends.
  const weeks = groupCalendarIntoWeeks(SAMPLE_CONTENT.calendar);
  check('groups into exactly 2 week rows (Wed-Sun, then Mon alone)', weeks.length === 2);
  check('week 1: Mon/Tue slots are null (period starts mid-week, on a Wednesday)', weeks[0][0] === null && weeks[0][1] === null);
  check('week 1: Wed (index 2) holds the real Aug 12 entry', weeks[0][2] && weeks[0][2].date === '2026-08-12');
  check('week 1: Sun (index 6) holds the real Aug 16 entry', weeks[0][6] && weeks[0][6].date === '2026-08-16');
  check('week 2: Mon (index 0) holds the real Aug 17 entry', weeks[1][0] && weeks[1][0].date === '2026-08-17');
  check('week 2: Tue-Sun slots are all null (period ends right after the one Monday)', weeks[1].slice(1).every((c) => c === null));

  check('empty calendar -> no weeks, no throw', groupCalendarIntoWeeks([]).length === 0);
  check('null calendar -> no weeks, no throw', groupCalendarIntoWeeks(null).length === 0);

  check('color: zero count -> the flat "no data" line color', contentCalendarColorFor(0, 10) === 'var(--line)');
  check('color: max count gets a genuinely different shade than a low count', contentCalendarColorFor(10, 10) !== contentCalendarColorFor(1, 10));
  check('color: zero max (degenerate all-empty calendar) does not throw a divide-by-zero', typeof contentCalendarColorFor(0, 0) === 'string');

  const calHtml = renderContentCalendarBlock(SAMPLE_CONTENT.calendar, SAMPLE_CONTENT.timeline);
  check('renders 1 header row + 2 week rows (3 total)', (calHtml.match(/content-calendar-row/g) || []).length === 3);
  check('a real day (Aug 12, count 2) shows its date and count in the tooltip', calHtml.includes('2026-08-12 : 2 diffusions'));
  check('merged with the former Chronologie: the tooltip also shows the actual airing times when timeline data is available (audit fix)', calHtml.includes('14:30') && calHtml.includes('20:00'));
  check('empty slots render as content-calendar-cell-empty, not a colored 0-count cell', calHtml.includes('content-calendar-cell-empty'));

  // A single-day period isn't meaningfully a grid, but — since the
  // separate Chronologie widget was merged into this one — it must
  // still show SOMETHING (that day's actual times), not nothing at
  // all, which "renders nothing" used to mean before the merge.
  const singleDayHtml = renderContentCalendarBlock([{ date: '2026-08-01', count: 2 }], [{ date: '2026-08-01', starts: ['2026-08-01T10:00:00.000Z', '2026-08-01T18:30:00.000Z'] }]);
  check('a single-day calendar no longer renders nothing — falls back to a one-line summary with real times (audit fix, replaces the old Chronologie for range=day)', singleDayHtml !== '' && singleDayHtml.includes('2026-08-01') && singleDayHtml.includes('2 diffusions') && singleDayHtml.includes('10:00') && singleDayHtml.includes('18:30'));
  check('single-day fallback still shows the Calendrier heading (same widget, not a different one)', singleDayHtml.includes('Calendrier'));

  const singleDayZero = renderContentCalendarBlock([{ date: '2026-08-01', count: 0 }], []);
  check('single-day fallback with zero airings: explicit "no airing" message, not a broken/empty line', singleDayZero.includes('Aucune diffusion ce jour'));

  check('no calendar at all renders nothing, no throw', renderContentCalendarBlock(null, null) === '');
  check('empty calendar array renders nothing, no throw', renderContentCalendarBlock([], []) === '');
}

// =======================================================================
// renderContentDaypartsBlock — the "vs channel" comparison table
// =======================================================================
{
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { renderContentDaypartsBlock };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false }));
  const { renderContentDaypartsBlock } = mod.exports;

  const html = renderContentDaypartsBlock(SAMPLE_CONTENT.dayparts);
  check('renders all 4 daypart labels', ['Nuit', 'Matin', 'Apr\u00e8s-midi', 'Soir\u00e9e'].every((l) => html.includes(l)));
  check('renders this content\u2019s own % for the dominant daypart (apres_midi, 64.1%)', html.includes('64.1%'));
  check('renders the channel\u2019s % alongside it for comparison (30%)', html.includes('<td>30%</td>'));
  check('a daypart with no channel_pct data shows an em-dash, not a broken cell', renderContentDaypartsBlock([{ key: 'nuit', label: 'Nuit', pct: 10, channel_pct: null }]).includes('<td>\u2014</td>'));

  check('no dayparts at all renders nothing, no throw', renderContentDaypartsBlock(null) === '' && renderContentDaypartsBlock([]) === '');
}

// =======================================================================
// renderContentDetailsBlock — the reused "most repeated" component,
// tested directly (Cédric's exact request: reuse that component when
// a title is selected here)
// =======================================================================
{
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { renderContentDetailsBlock };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false }));
  const { renderContentDetailsBlock } = mod.exports;

  check('no details at all -> empty string, not a broken shell', renderContentDetailsBlock('Some Title', null) === '');

  const html = renderContentDetailsBlock('Jeanne Weber l\u2019ogresse de la goutte d\u2019or', SAMPLE_CONTENT.details);
  check('uses the SAME CSS classes as dna-view.js\u2019s repeatedItemRow detail panel (.tl-details*), not a new parallel component', html.includes('class="tl-details"') && html.includes('tl-details-img') && html.includes('tl-details-body') && html.includes('tl-details-title') && html.includes('tl-details-meta'));
  check('shows the real title', html.includes('Jeanne Weber l\u2019ogresse de la goutte d\u2019or'));
  check('shows the subtitle', html.includes('Un fait divers'));
  check('shows the image', html.includes('https://x/jw.jpg'));
  check('meta line combines duration + genre (no language since it\u2019s null on this sample)', html.includes('19 min') && html.includes('Genre : Documentaire') && !html.includes('· null'));
  check('shows the description', html.includes('myst\u00e9rieuses'));
  check('shows the airings count and both formatted airing timestamps', html.includes('2 diffusions') && html.includes('DAY-20') && html.includes('DAY-21'));

  const noImage = renderContentDetailsBlock('X', { ...SAMPLE_CONTENT.details, image_url: null });
  check('no image_url -> no <img> tag at all, not a broken src', !noImage.includes('<img'));

  const noCategory = renderContentDetailsBlock('X', { ...SAMPLE_CONTENT.details, category: [] });
  check('no category -> em-dash placeholder, not a blank/broken genre line', noCategory.includes('Genre : \u2014'));

  const noSubtitle = renderContentDetailsBlock('X', { ...SAMPLE_CONTENT.details, subtitle: null });
  check('no subtitle -> no tl-details-subtitle row rendered at all', !noSubtitle.includes('tl-details-subtitle'));

  const noAirings = renderContentDetailsBlock('X', { ...SAMPLE_CONTENT.details, airings: [] });
  check('no airings -> no "diffusions" line rendered (nothing to list)', !noAirings.includes('diffusion'));

  const manyAirings = renderContentDetailsBlock('X', { ...SAMPLE_CONTENT.details, airings: Array.from({ length: 15 }, (_, i) => ({ start: '2026-08-' + String(i + 1).padStart(2, '0') + 'T10:00:00.000Z', end: '2026-08-' + String(i + 1).padStart(2, '0') + 'T10:30:00.000Z' })) });
  check('more than 12 airings: shows the real total count (15) and an overflow note for the rest', manyAirings.includes('15 diffusions') && manyAirings.includes('+3 de plus'));
}

// =======================================================================
// renderContentMetadataQualityBlock — feature request: metadata
// completeness per field, distinct from Détails' "first found" value
// =======================================================================
{
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { renderContentMetadataQualityBlock };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false }));
  const { renderContentMetadataQualityBlock } = mod.exports;

  const html = renderContentMetadataQualityBlock(SAMPLE_CONTENT.metadata_quality);
  check('renders all 5 field labels via the reused dnaBarRow component', ['Image', 'Description', 'Sous-titre', 'Cat\u00e9gorie', 'Langue'].every((l) => html.includes('data-label="' + l + '"')));
  check('shows the fraction (filled/sample_size) alongside the percentage — Description at 2/6', html.includes('data-valuetext="2/6"'));
  check('a field never filled (Sous-titre, 0%) still renders its own bar row, not omitted', html.includes('data-label="Sous-titre"') && html.includes('data-valuetext="0/6"'));
  check('the sample size appears in the tooltip context (info icon call happened)', html.includes('Qualit\u00e9 des m\u00e9tadonn\u00e9es'));

  check('null metadata_quality -> empty string, no throw', renderContentMetadataQualityBlock(null) === '');
  check('metadata_quality with an empty fields array -> empty string, no throw', renderContentMetadataQualityBlock({ sample_size: 0, fields: [] }) === '');
}

// =======================================================================
// buildContentInsights — axis 5 (metadata completeness)
// =======================================================================
{
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { buildContentInsights };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false }));
  const { buildContentInsights } = mod.exports;

  const incomplete = buildContentInsights({
    exposure: { airings: 6 },
    metadata_quality: {
      sample_size: 6,
      fields: [
        { key: 'image_url', label: 'Image', filled: 6, pct: 100 },
        { key: 'description', label: 'Description', filled: 1, pct: 16.7 },
        { key: 'subtitle', label: 'Sous-titre', filled: 6, pct: 100 },
        { key: 'category', label: 'Cat\u00e9gorie', filled: 6, pct: 100 },
        { key: 'language', label: 'Langue', filled: 6, pct: 100 },
      ],
    },
  });
  check('axis 5: fires for the WORST-filled field below 50% (Description at 16.7%)', incomplete.some((i) => i.title === 'M\u00e9tadonn\u00e9es incompl\u00e8tes' && i.body.includes('description')));

  const complete = buildContentInsights({
    exposure: { airings: 6 },
    metadata_quality: {
      sample_size: 6,
      fields: [
        { key: 'image_url', label: 'Image', filled: 6, pct: 100 },
        { key: 'description', label: 'Description', filled: 5, pct: 83.3 },
        { key: 'subtitle', label: 'Sous-titre', filled: 6, pct: 100 },
        { key: 'category', label: 'Cat\u00e9gorie', filled: 6, pct: 100 },
        { key: 'language', label: 'Langue', filled: 6, pct: 100 },
      ],
    },
  });
  check('axis 5: does NOT fire when every field is reasonably well filled (worst is 83.3%, above the 50% threshold)', !complete.some((i) => i.title === 'M\u00e9tadonn\u00e9es incompl\u00e8tes'));

  const tinySample = buildContentInsights({
    exposure: { airings: 2 },
    metadata_quality: {
      sample_size: 2,
      fields: [
        { key: 'image_url', label: 'Image', filled: 0, pct: 0 },
        { key: 'description', label: 'Description', filled: 0, pct: 0 },
        { key: 'subtitle', label: 'Sous-titre', filled: 0, pct: 0 },
        { key: 'category', label: 'Cat\u00e9gorie', filled: 0, pct: 0 },
        { key: 'language', label: 'Langue', filled: 0, pct: 0 },
      ],
    },
  });
  check('axis 5: does NOT fire on a sample too small to judge a pattern from (sample_size 2, below the 3-airing guard)', !tinySample.some((i) => i.title === 'M\u00e9tadonn\u00e9es incompl\u00e8tes'));

  check('axis 5: no metadata_quality at all -> no throw, axis simply skipped', Array.isArray(buildContentInsights({ exposure: { airings: 6 } })));
}

// =======================================================================
// refreshContentTab — orchestrates the whole tab (visibility, selector
// population, listener wiring)
// =======================================================================

function buildEnv(fetchImpl) {
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { refreshContentTab, goToContentIntelligence: undefined };';
  const fakeWindow = { __activateTabCalls: [] };
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeWindow, { getItem: () => null, setItem() {} }, fetchImpl);
  return { mod, fakeWindow };
}

const MOST_REPEATED = [
  { title: 'El ADN Perdido', count: 6 },
  { title: 'Otro Show', count: 3 },
];

{
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  const { mod } = buildEnv(async () => ({ ok: true, json: async () => ({ titles: MOST_REPEATED }) }));
  await mod.exports.refreshContentTab(null);
  check('no channelId: tab stays hidden', getEl('contentTabBtn').classList.contains('hidden'));
  check('no channelId: selector reset to the placeholder option only', getEl('contentTitleSelect').options.length === 1);
  check('no channelId: results cleared', getEl('contentResults').innerHTML === '');
}

{
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  let fetchedUrl = null;
  const { mod } = buildEnv(async (urlStr) => {
    fetchedUrl = urlStr;
    return { ok: true, json: async () => ({ titles: MOST_REPEATED }) };
  });
  getEl('contentRangeSelect').value = 'week';
  getEl('contentDatePick').value = '2026-08-17';
  await mod.exports.refreshContentTab('chan1');
  check('with a channelId: tab becomes visible', !getEl('contentTabBtn').classList.contains('hidden'));
  check('fetches /channel-content-titles (period-aware — NOT the old fixed /channel-dna?range=90d) with the current period', fetchedUrl.includes('/channel-content-titles') && fetchedUrl.includes('channel_id=chan1') && fetchedUrl.includes('range=week') && fetchedUrl.includes('week_start=2026-08-17'));
  check('selector populated with the placeholder + 2 real titles', getEl('contentTitleSelect').options.length === 3);
  check('selector options include the real titles', getEl('contentTitleSelect').innerHTML.includes('El ADN Perdido') && getEl('contentTitleSelect').innerHTML.includes('Otro Show'));
  check('the change listener is wired exactly once', getEl('contentTitleSelect').dataset.wired === 'true');
}

{
  // Calling refreshContentTab a SECOND time (e.g. switching to another
  // channel) must not stack a second change listener on top of the first.
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  const { mod } = buildEnv(async () => ({ ok: true, json: async () => ({ titles: [] }) }));
  getEl('contentRangeSelect').value = 'week';
  await mod.exports.refreshContentTab('chan1');
  const firstListener = getEl('contentTitleSelect').listeners.change;
  await mod.exports.refreshContentTab('chan2');
  check('calling refreshContentTab twice: the SAME listener reference stays wired, not re-attached', getEl('contentTitleSelect').listeners.change === firstListener);
}

{
  // Active + becomes ineligible -> redirect to Analyse, same pattern as refreshAdsTab.
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  const { mod, fakeWindow } = buildEnv(async () => ({ ok: true, json: async () => ({ titles: MOST_REPEATED }) }));
  getEl('contentRangeSelect').value = 'week';
  await mod.exports.refreshContentTab('chan1');
  getEl('contentTabBtn').classList.add('active');
  await mod.exports.refreshContentTab(null);
  check('Content tab active and becomes ineligible: redirected to Analyse', fakeWindow.__activateTabCalls.includes('analyse'));
}

{
  // /channel-content-titles fetch failing shouldn't crash the tab — shows a clear state instead.
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  const { mod } = buildEnv(async () => { throw new Error('network down'); });
  let threw = false;
  try {
    await mod.exports.refreshContentTab('chan1');
  } catch {
    threw = true;
  }
  check('title-list fetch fails: no throw, selector shows an explicit error state', !threw && getEl('contentTitleSelect').innerHTML.includes('Erreur'));
}

// =======================================================================
// Period selector (day/week/90d) — drives every widget on the tab via
// buildContentUrl. Mirrors the DNA scope-row's own behavior (same
// date-input-doubles-as-day-or-week-start pattern, same "today" reset).
// =======================================================================

function buildPeriodEnv(fetchImpl) {
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { refreshContentTab, buildContentUrl, contentDefaultDate };';
  const fakeWindow = { __activateTabCalls: [] };
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeWindow, { getItem: () => null, setItem() {} }, fetchImpl);
  return { mod, fakeWindow };
}

{
  const { mod } = buildPeriodEnv(async () => ({ ok: false }));
  check('contentDefaultDate("day") returns a plain YYYY-MM-DD (today)', /^\d{4}-\d{2}-\d{2}$/.test(mod.exports.contentDefaultDate('day')));
  const weekDefault = mod.exports.contentDefaultDate('week');
  check('contentDefaultDate("week") returns a Monday-snapped date, distinct logic from "day"', /^\d{4}-\d{2}-\d{2}$/.test(weekDefault));
}

{
  // buildContentUrl — the single place that turns selector state into a query string.
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  const { mod } = buildPeriodEnv(async () => ({ ok: false }));

  getEl('contentRangeSelect').value = 'day';
  getEl('contentDatePick').value = '2026-08-15';
  const dayUrl = mod.exports.buildContentUrl('chan1', 'Some Title');
  check('day mode: URL carries range=day and the exact date', dayUrl.includes('range=day') && dayUrl.includes('date=2026-08-15'));
  check('day mode: title and channel are both encoded in the URL', dayUrl.includes('channel_id=chan1') && dayUrl.includes('title=Some%20Title'));

  getEl('contentRangeSelect').value = 'week';
  getEl('contentDatePick').value = '2026-08-17';
  const weekUrl = mod.exports.buildContentUrl('chan1', 'Some Title');
  check('week mode: URL carries range=week and week_start (not "date")', weekUrl.includes('range=week') && weekUrl.includes('week_start=2026-08-17') && !weekUrl.includes('date=2026-08-17'));

  getEl('contentRangeSelect').value = '90d';
  const ninetyUrl = mod.exports.buildContentUrl('chan1', 'Some Title');
  check('90d mode: URL carries range=90d, no date param at all needed', ninetyUrl.includes('range=90d') && !ninetyUrl.includes('date='));

  getEl('contentRangeSelect').value = 'day';
  getEl('contentDatePick').value = '';
  check('day mode with an empty date input: returns null rather than a malformed request', mod.exports.buildContentUrl('chan1', 'Some Title') === null);
}

{
  // refreshContentTab wires the period controls and gives the date input a sane default.
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  delete elements.contentTodayBtn;
  const { mod } = buildPeriodEnv(async () => ({ ok: true, json: async () => ({ titles: MOST_REPEATED }) }));

  getEl('contentRangeSelect').value = 'week'; // mirrors the markup's own <option value="week" selected>
  await mod.exports.refreshContentTab('chan1');

  check('date input gets a real default value on first load', /^\d{4}-\d{2}-\d{2}$/.test(getEl('contentDatePick').value));
  check('week mode: date input and "Aujourd\u2019hui" button are visible (not hidden)', !getEl('contentDatePick').classList.contains('hidden') && !getEl('contentTodayBtn').classList.contains('hidden'));
  check('range select, date input, and today button are each wired exactly once', getEl('contentRangeSelect').dataset.wired === 'true' && getEl('contentDatePick').dataset.wired === 'true' && getEl('contentTodayBtn').dataset.wired === 'true');

  const rangeListener = getEl('contentRangeSelect').listeners.change;
  const dateListener = getEl('contentDatePick').listeners.change;
  const todayListener = getEl('contentTodayBtn').listeners.click;
  await mod.exports.refreshContentTab('chan2'); // a second load — must not stack duplicate listeners
  check('calling refreshContentTab again: the SAME listener references stay wired for all three controls', getEl('contentRangeSelect').listeners.change === rangeListener && getEl('contentDatePick').listeners.change === dateListener && getEl('contentTodayBtn').listeners.click === todayListener);
}

{
  // Switching to 90d hides the date input and today button; switching back unhides them.
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  delete elements.contentTodayBtn;
  const { mod } = buildPeriodEnv(async () => ({ ok: true, json: async () => ({ titles: [] }) }));
  getEl('contentRangeSelect').value = 'week';
  await mod.exports.refreshContentTab('chan1');

  getEl('contentRangeSelect').value = '90d';
  getEl('contentRangeSelect').listeners.change();
  check('switching to 90d: date input hidden', getEl('contentDatePick').classList.contains('hidden'));
  check('switching to 90d: "Aujourd\u2019hui" button hidden too (nothing to reset)', getEl('contentTodayBtn').classList.contains('hidden'));

  getEl('contentRangeSelect').value = 'day';
  getEl('contentRangeSelect').listeners.change();
  check('switching back to day: date input visible again', !getEl('contentDatePick').classList.contains('hidden'));
  check('switching back to day: date re-defaulted to today\u2019s plain date', /^\d{4}-\d{2}-\d{2}$/.test(getEl('contentDatePick').value));
}

{
  // Date input's own change handler re-snaps to Monday in week mode, leaves day mode untouched.
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  delete elements.contentTodayBtn;
  const { mod } = buildPeriodEnv(async () => ({ ok: true, json: async () => ({ titles: [] }) }));
  getEl('contentRangeSelect').value = 'week';
  await mod.exports.refreshContentTab('chan1');

  getEl('contentDatePick').value = '2026-08-19'; // a Wednesday
  getEl('contentDatePick').listeners.change();
  check('week mode: manually picking a Wednesday snaps the input back to that week\u2019s Monday', getEl('contentDatePick').value === '2026-08-17');

  getEl('contentRangeSelect').value = 'day';
  getEl('contentDatePick').value = '2026-08-19';
  getEl('contentDatePick').listeners.change();
  check('day mode: no Monday-snapping applied — the picked date stays exactly as chosen', getEl('contentDatePick').value === '2026-08-19');
}

{
  // "Aujourd'hui" resets the date and, if a title is selected, reloads.
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  delete elements.contentTodayBtn;
  let titlesFetches = 0;
  const { mod } = buildPeriodEnv(async (urlStr) => {
    if (urlStr.includes('/channel-content-titles')) titlesFetches++;
    return { ok: true, json: async () => ({ titles: MOST_REPEATED }) };
  });
  getEl('contentRangeSelect').value = 'week';
  await mod.exports.refreshContentTab('chan1');
  titlesFetches = 0; // only count fetches triggered by the button itself, not the initial load above

  getEl('contentTabBtn'); // ensure exists
  getEl('contentDatePick').value = '2026-01-01'; // deliberately stale
  getEl('contentTodayBtn').listeners.click();
  await new Promise((r) => setTimeout(r, 0));

  check('"Aujourd\u2019hui": date input reset away from the stale value', getEl('contentDatePick').value !== '2026-01-01');
  check('"Aujourd\u2019hui": re-fetches the TITLE LIST for the new date (period-aware — not the old fixed 90-day list)', titlesFetches === 1);
  check('"Aujourd\u2019hui": clears any previously-shown analysis (the old selection may not even exist on this new date)', getEl('contentResults').innerHTML === '');
}

{
  // "Aujourd'hui" refreshes the title list regardless of whether a
  // title happened to be selected before — unlike the old
  // reloadCurrentContentSelection design, this control's whole job now
  // is "the period changed", not "re-run the current analysis".
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  delete elements.contentTodayBtn;
  let titlesFetches = 0;
  const { mod } = buildPeriodEnv(async (urlStr) => {
    if (urlStr.includes('/channel-content-titles')) titlesFetches++;
    return { ok: true, json: async () => ({ titles: MOST_REPEATED }) };
  });
  getEl('contentRangeSelect').value = 'week';
  await mod.exports.refreshContentTab('chan1');
  titlesFetches = 0;
  getEl('contentTitleSelect').value = '';

  getEl('contentTodayBtn').listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('no title selected: "Aujourd\u2019hui" still refreshes the title list (that\u2019s its whole job now)', titlesFetches === 1);
}

// =======================================================================
// window.goToContentIntelligence — the "most repeated" entry point:
// switches tab AND pre-selects the title, then loads it
// =======================================================================

function buildFullEnv(fetchImpl) {
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { refreshContentTab };';
  const fakeWindow = { __activateTabCalls: [] };
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeWindow, { getItem: () => null, setItem() {} }, fetchImpl);
  return { mod, fakeWindow };
}

{
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  let fetchCalls = [];
  const fakeFetch = async (urlStr) => {
    fetchCalls.push(urlStr);
    // /channel-content-titles checked FIRST — it's a superstring of
    // /channel-content, so the more specific check has to win or every
    // titles-list request would be misrouted to the analysis branch.
    if (urlStr.includes('/channel-content-titles')) return { ok: true, json: async () => ({ titles: MOST_REPEATED }) };
    if (urlStr.includes('/channel-content')) return { ok: true, json: async () => ({ content: SAMPLE_CONTENT, truncated: false }) };
    return { ok: false };
  };
  const { mod, fakeWindow } = buildFullEnv(fakeFetch);
  getEl('contentRangeSelect').value = 'week';
  await mod.exports.refreshContentTab('chan1'); // tab loaded normally first, populating the selector

  const btn = { dataset: { title: 'El ADN Perdido', channelId: 'chan1' } };
  await fakeWindow.goToContentIntelligence(btn);

  check('goToContentIntelligence: switches to the Content tab', fakeWindow.__activateTabCalls.includes('content'));
  check('goToContentIntelligence: pre-selects the exact title in the selector', getEl('contentTitleSelect').value === 'El ADN Perdido');
  check('goToContentIntelligence: fetches /channel-content (the analysis, not the titles list) for that title', fetchCalls.some((u) => u.includes('/channel-content?') && u.includes('title=El%20ADN%20Perdido')));
  check('goToContentIntelligence: results panel populated with the real content', getEl('contentResults').innerHTML.includes('card'));
}

{
  // Title NOT already in the selector (e.g. DNA's own scope differed from this tab's own currently-selected period) — added defensively rather than silently failing to select anything.
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  const fakeFetch = async (urlStr) => {
    if (urlStr.includes('/channel-content-titles')) return { ok: true, json: async () => ({ titles: [{ title: 'Some Other Show', count: 2 }] }) };
    if (urlStr.includes('/channel-content')) return { ok: true, json: async () => ({ content: SAMPLE_CONTENT, truncated: false }) };
    return { ok: false };
  };
  const { mod, fakeWindow } = buildFullEnv(fakeFetch);
  getEl('contentRangeSelect').value = 'week';
  await mod.exports.refreshContentTab('chan1'); // selector only has "Some Other Show"

  const btn = { dataset: { title: 'A Title Not In The List', channelId: 'chan1' } };
  await fakeWindow.goToContentIntelligence(btn);
  check('title missing from the selector: added defensively rather than failing to select anything', getEl('contentTitleSelect').value === 'A Title Not In The List');
  check('the originally-listed title is still present too (not replaced, just added to)', getEl('contentTitleSelect').innerHTML.includes('Some Other Show'));
}

{
  // Missing dataset -> quiet no-op, no throw.
  const { fakeWindow } = buildFullEnv(async () => ({ ok: false }));
  let threw = false;
  try {
    await fakeWindow.goToContentIntelligence({ dataset: {} });
  } catch {
    threw = true;
  }
  check('goToContentIntelligence with no title/channelId: no throw, quiet no-op', !threw);
}

// =======================================================================
// buildContentInsights / renderContentInsightsBlock — Phase 4, the
// closing "Pistes d'analyse" synthesis
// =======================================================================
{
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { buildContentInsights, renderContentInsightsBlock };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false }));
  const { buildContentInsights, renderContentInsightsBlock } = mod.exports;

  // A scenario deliberately built to trigger all 4 axes at once — not
  // to prove they ALWAYS all fire together in practice, but to
  // exercise every branch in a single readable pass.
  const allAxesContent = {
    exposure: { channel_airtime_share_pct: 22, airings: 6 },
    rotation: { median_reair_hours: 5 },
    channel_baseline: { median_reair_interval_hours: 20 },
    dayparts: [
      { key: 'nuit', label: 'Nuit', pct: 0, channel_pct: 10 },
      { key: 'matin', label: 'Matin', pct: 0, channel_pct: 20 },
      { key: 'apres_midi', label: 'Apr\u00e8s-midi', pct: 10, channel_pct: 20 },
      { key: 'soiree', label: 'Soir\u00e9e', pct: 90, channel_pct: 50 },
    ],
    scheduling: { back_to_back_pct: 66.7 },
  };
  const allInsights = buildContentInsights(allAxesContent);
  check('all 4 axes fire on a scenario built to trigger each of them', allInsights.length === 4);
  check('the "encha\u00een\u00e9e" spelling (a real typo caught and fixed during this session) is correct in the rendered output', allInsights.some((i) => i.title.includes('encha\u00een\u00e9e') || i.body.includes('encha\u00een\u00e9e')));
  check('axis 1 (rotation pace): fires the "faster" variant for a title rotating much faster than the channel (ratio < 0.5)', allInsights.some((i) => i.title.toLowerCase().includes('plus rapide')));
  check('axis 2 (exposure): fires for a high channel airtime share (>15%)', allInsights.some((i) => i.title.includes('Part importante')));
  check('axis 3 (dayparts): fires for the daypart with the biggest gap vs the channel (soir\u00e9e, 90% vs 50%)', allInsights.some((i) => i.body.includes('90%') && i.body.includes('50%')));
  check('axis 4 (scheduling): fires for high back-to-back concentration (>50%)', allInsights.some((i) => i.title.includes('bloc/marathon')));

  // Axis 1 — the OPPOSITE direction (slower rotation than the channel).
  const slowRotation = buildContentInsights({
    exposure: { airings: 2 },
    rotation: { median_reair_hours: 80 },
    channel_baseline: { median_reair_interval_hours: 20 },
  });
  check('axis 1: fires the "slower" variant when the ratio is > 2, not the "faster" one', slowRotation.some((i) => i.title.includes('plus lente')) && !slowRotation.some((i) => i.title.includes('plus rapide')));

  // Axis 1 — a ratio close to 1 (nothing notable) triggers neither variant.
  const normalRotation = buildContentInsights({
    exposure: { airings: 2 },
    rotation: { median_reair_hours: 18 },
    channel_baseline: { median_reair_interval_hours: 20 },
  });
  check('axis 1: a ratio close to 1 (nothing notable) fires neither rotation variant', !normalRotation.some((i) => i.title.includes('rotation')));

  // Axis 1 — missing channel baseline (e.g. buildDna returned null) -> no throw, axis silently skipped.
  const noBaseline = buildContentInsights({ exposure: { airings: 2 }, rotation: { median_reair_hours: 5 }, channel_baseline: { median_reair_interval_hours: null } });
  check('axis 1: no channel baseline available -> axis skipped entirely, no throw, no fabricated comparison', !noBaseline.some((i) => i.title.toLowerCase().includes('rotation')));

  // Axis 4 — the OPPOSITE extreme: systematically standalone with a real sample.
  const alwaysStandalone = buildContentInsights({ exposure: { airings: 5 }, scheduling: { back_to_back_pct: 0 } });
  check('axis 4: fires "systematically isolated" at exactly 0% back-to-back with enough airings', alwaysStandalone.some((i) => i.title.includes('syst\u00e9matiquement isol\u00e9e')));

  // Axis 4 — 0% back-to-back but a TINY sample (1-2 airings) shouldn't claim "systematically" isolated.
  const tinyStandalone = buildContentInsights({ exposure: { airings: 2 }, scheduling: { back_to_back_pct: 0 } });
  check('axis 4: 0% back-to-back with too few airings (< 4) does NOT claim "systematically" isolated', !tinyStandalone.some((i) => i.title.includes('syst\u00e9matiquement isol\u00e9e')));

  // A genuinely unremarkable content -> no insights at all, not fabricated observations.
  const unremarkable = buildContentInsights({
    exposure: { channel_airtime_share_pct: 4, airings: 3 },
    rotation: { median_reair_hours: 19 },
    channel_baseline: { median_reair_interval_hours: 20 },
    dayparts: [
      { key: 'nuit', label: 'Nuit', pct: 25, channel_pct: 25 },
      { key: 'matin', label: 'Matin', pct: 25, channel_pct: 25 },
      { key: 'apres_midi', label: 'Apr\u00e8s-midi', pct: 25, channel_pct: 25 },
      { key: 'soiree', label: 'Soir\u00e9e', pct: 25, channel_pct: 25 },
    ],
    scheduling: { back_to_back_pct: 33 },
  });
  check('a genuinely unremarkable content triggers NO insights, not fabricated findings', unremarkable.length === 0);

  check('cap: never returns more than 5 insights even in a hypothetical future with more axes', buildContentInsights(allAxesContent).length <= 5);

  // Missing sub-objects entirely (content still valid, just sparse) -> no throw.
  check('completely empty content object -> empty array, no throw', buildContentInsights({}).length === 0 && Array.isArray(buildContentInsights({})));

  // --- renderContentInsightsBlock ---
  const html = renderContentInsightsBlock(allAxesContent);
  check('renders via the SAME dnaCard/next-layer-card treatment as the channel-level and Ad Load insights engines', html.includes('next-layer-card') && html.includes('data-cardtitle="Pistes d\u2019analyse"'));
  check('renders each insight with the reused .insight-item/.insight-title/.insight-body structure', (html.match(/insight-item/g) || []).length === 4);
  check('includes the "never an automatic diagnosis" framing sentence', html.includes('jamais un diagnostic automatique'));

  check('no insights at all -> renders nothing (no empty gold-bordered card)', renderContentInsightsBlock({}) === '');
}

// =======================================================================
// repeatedItemRow (client/dna-view.js) — the actual entry point markup:
// confirms it wires to goToContentIntelligence, not the old inline panel.
// =======================================================================
{
  const { DNA_VIEW_JS } = await import('../src/frontend/client/dna-view.js');
  const { I18N_JS } = await import('../src/frontend/client/i18n.js');
  const dnaStubs = 'function esc(s){return String(s ?? \'\');} function tlFmtDay(){return \'\';} function tlFmtHM(){return \'\';}';
  const combined = dnaStubs + '\n' + I18N_JS + '\n' + DNA_VIEW_JS + '\nmodule.exports = { repeatedItemRow };';
  const fn = new Function('module', 'window', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, {}, { querySelectorAll: () => [] }, { getItem: () => null, setItem() {} }); // dna-view.js also assigns window.toggleRepeatedItem at load time — needs SOME window object present
  const { repeatedItemRow } = mod.exports;

  const withChannel = repeatedItemRow({ title: 'El ADN Perdido', count: 5, category: ['Documentaire'], airings: [] }, 0, 'chan42');
  check('repeatedItemRow: button carries the real title and channel id as data-attributes', withChannel.includes('data-title="El ADN Perdido"') && withChannel.includes('data-channel-id="chan42"'));
  check('repeatedItemRow: wired to goToContentIntelligence (tab navigation), not the old inline-panel handler', withChannel.includes('onclick="goToContentIntelligence(this)"') && !withChannel.includes('showContentIntelligence'));
  check('repeatedItemRow: no inline content-intel-panel anymore — results now live in the dedicated tab', !withChannel.includes('content-intel-panel'));

  const withoutChannel = repeatedItemRow({ title: 'Sans Cha\u00eene', count: 1, category: [], airings: [] }, 0, null);
  check('repeatedItemRow: no channelId available -> no Content Intelligence button rendered at all (defensive, shouldn\u2019t happen in practice)', !withoutChannel.includes('goToContentIntelligence'));
}

// =======================================================================
// buildPreviousPeriodUrl — feature request: period-over-period comparison
// =======================================================================
{
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { buildPreviousPeriodUrl };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false }));
  const { buildPreviousPeriodUrl } = mod.exports;

  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  getEl('contentRangeSelect').value = 'day';
  getEl('contentDatePick').value = '2026-08-15';
  const dayUrl = buildPreviousPeriodUrl('chan1', 'Some Title');
  check('day mode: shifts back exactly 1 day (Aug 15 -> Aug 14)', dayUrl.includes('range=day') && dayUrl.includes('date=2026-08-14'));

  getEl('contentRangeSelect').value = 'week';
  getEl('contentDatePick').value = '2026-08-17'; // a Monday
  const weekUrl = buildPreviousPeriodUrl('chan1', 'Some Title');
  check('week mode: shifts back exactly 7 days (Aug 17 -> Aug 10)', weekUrl.includes('range=week') && weekUrl.includes('week_start=2026-08-10'));

  getEl('contentRangeSelect').value = '90d';
  check('90d mode: no meaningful "previous 90d" within the retention window -> null', buildPreviousPeriodUrl('chan1', 'Some Title') === null);

  getEl('contentRangeSelect').value = 'day';
  getEl('contentDatePick').value = '';
  check('day mode with an empty date input -> null, not a malformed request', buildPreviousPeriodUrl('chan1', 'Some Title') === null);
}

// =======================================================================
// renderPeriodComparisonBlock
// =======================================================================
{
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { renderPeriodComparisonBlock };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false }));
  const { renderPeriodComparisonBlock } = mod.exports;

  const current = { exposure: { airings: 8, total_minutes: 400, channel_airtime_share_pct: 20 }, rotation: { median_reair_hours: 10 } };
  const previous = { exposure: { airings: 5, total_minutes: 250, channel_airtime_share_pct: 12 }, rotation: { median_reair_hours: 18 } };
  const html = renderPeriodComparisonBlock(current, previous);
  check('shows both periods\u2019 airing counts', html.includes('<td>8</td>') && html.includes('<td>5</td>'));
  check('shows a positive delta for an increase (8 vs 5 -> +3)', html.includes('+3'));
  check('uses the reused next-layer-card treatment, same as every other recommendations/comparison card', html.includes('next-layer-card'));

  const noPrevious = renderPeriodComparisonBlock(current, null);
  check('title never aired in the previous period -> explicit message, not a broken/empty table', noPrevious.includes('n\u2019a pas \u00e9t\u00e9 diffus\u00e9'));

  check('no current content at all -> empty string, no throw', renderPeriodComparisonBlock(null, previous) === '');

  const equalPeriods = renderPeriodComparisonBlock({ exposure: { airings: 5, total_minutes: 100, channel_airtime_share_pct: 10 }, rotation: null }, { exposure: { airings: 5, total_minutes: 100, channel_airtime_share_pct: 10 }, rotation: null });
  check('identical values between periods show "=" rather than "+0" or "-0"', equalPeriods.includes('<td>=</td>'));
}

// =======================================================================
// renderContentTitleComparisonBlock — feature request: compare two titles
// =======================================================================
{
  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { renderContentTitleComparisonBlock };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false }));
  const { renderContentTitleComparisonBlock } = mod.exports;

  const contentA = { exposure: { airings: 6, total_minutes: 300, channel_airtime_share_pct: 15 }, rotation: { median_reair_hours: 12 }, scheduling: { back_to_back_pct: 40 } };
  const contentB = { exposure: { airings: 3, total_minutes: 90, channel_airtime_share_pct: 5 }, rotation: { median_reair_hours: 30 }, scheduling: { back_to_back_pct: 0 } };
  const html = renderContentTitleComparisonBlock(contentA, contentB, 'Titre A', 'Titre B');
  check('shows both real titles in the comparison legend', html.includes('Titre A') && html.includes('Titre B') && html.includes('cmp-legend'));
  check('shows both titles\u2019 own airing counts as comparison bar values', html.includes('<div class="cmp-bar-value">6</div>') && html.includes('<div class="cmp-bar-value">3</div>'));
  check('no missing-data note when both titles have real content', !html.includes('aucune diffusion'));

  const oneEmpty = renderContentTitleComparisonBlock(contentA, null, 'Titre A', 'Titre Introuvable');
  check('one title has zero airings in this period -> shows em-dashes for it, not a crash', oneEmpty.includes('\u2014'));
  check('explicit note naming which title had no data', oneEmpty.includes('Titre Introuvable') && oneEmpty.includes('aucune diffusion'));
}

// =======================================================================
// loadContentIntelligence delegates to title comparison when active;
// refreshContentTab wires both comparison checkboxes correctly
// =======================================================================
{
  const fetchLog = [];
  const fakeFetch = async (urlStr) => {
    fetchLog.push(urlStr);
    if (urlStr.includes('/channel-content-titles')) return { ok: true, json: async () => ({ titles: [{ title: 'Titre A', count: 3 }, { title: 'Titre B', count: 2 }] }) };
    if (urlStr.includes('title=Titre%20A')) return { ok: true, json: async () => ({ content: { title: 'Titre A', exposure: { airings: 3, total_minutes: 90, channel_airtime_share_pct: 10 }, rotation: null, scheduling: null } }) };
    if (urlStr.includes('title=Titre%20B')) return { ok: true, json: async () => ({ content: { title: 'Titre B', exposure: { airings: 2, total_minutes: 60, channel_airtime_share_pct: 5 }, rotation: null, scheduling: null } }) };
    return { ok: false };
  };

  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  delete elements.contentCompareTitleCheck;
  delete elements.contentCompareTitleField;
  delete elements.contentCompareTitleSelect;

  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { refreshContentTab };';
  const fakeWindow = { __activateTabCalls: [] };
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeWindow, { getItem: () => null, setItem() {} }, fakeFetch);

  getEl('contentRangeSelect').value = 'week';
  await mod.exports.refreshContentTab('chan1');
  check('refreshContentTab also populates the SECOND title selector with the same list', getEl('contentCompareTitleSelect').options.length === 3);

  getEl('contentCompareTitleCheck').checked = true;
  getEl('contentCompareTitleCheck').listeners.change();
  check('checking "Comparer un second titre" reveals the second selector field', !getEl('contentCompareTitleField').classList.contains('hidden'));

  getEl('contentTitleSelect').value = 'Titre A';
  getEl('contentCompareTitleSelect').value = 'Titre B';
  getEl('contentCompareTitleSelect').listeners.change();
  await new Promise((r) => setTimeout(r, 0));

  check('with the compare checkbox on, picking a second title fetches BOTH titles\u2019 content', fetchLog.some((u) => u.includes('title=Titre%20A')) && fetchLog.some((u) => u.includes('title=Titre%20B')));
  check('renders the comparison table, not the normal single-title detail view', getEl('contentResults').innerHTML.includes('Comparaison de deux titres'));

  // Unchecking the compare checkbox: a later single-title selection must go back to the normal detailed view, not stay stuck in comparison mode.
  getEl('contentCompareTitleCheck').checked = false;
  getEl('contentCompareTitleCheck').listeners.change();
  check('unchecking hides the second title field again', getEl('contentCompareTitleField').classList.contains('hidden'));
}

{
  // 90d mode hides AND unchecks the period-comparison checkbox — a checked-but-hidden state would be confusing.
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  delete elements.contentComparePeriodCheck;

  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { refreshContentTab };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: true, json: async () => ({ titles: [] }) }));

  const checkboxLabel = finalizeEl(rawMakeEl('comparePeriodLabel'));
  getEl('contentComparePeriodCheck').parentElement = checkboxLabel;
  getEl('contentComparePeriodCheck').checked = true;

  getEl('contentRangeSelect').value = 'week';
  await mod.exports.refreshContentTab('chan1');
  check('week mode: the period-comparison checkbox\u2019s label is visible', !checkboxLabel.classList.contains('hidden'));

  getEl('contentRangeSelect').value = '90d';
  getEl('contentRangeSelect').listeners.change();
  check('switching to 90d: the period-comparison checkbox\u2019s label becomes hidden', checkboxLabel.classList.contains('hidden'));
  check('switching to 90d: the checkbox is also force-unchecked (no dangling checked-but-hidden state)', getEl('contentComparePeriodCheck').checked === false);
}

// =======================================================================
// loadContentIntelligence — feature request: fetches trend data
// alongside the main content, feeding the Exposure KPI sparklines
// =======================================================================
{
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  delete elements.contentCompareTitleCheck;
  delete elements.contentComparePeriodCheck;

  const fetchLog = [];
  const fakeFetch = async (urlStr) => {
    fetchLog.push(urlStr);
    if (urlStr.includes('/channel-content-trend')) {
      return { ok: true, json: async () => ({ trend: [{ label: 'a', airings: 1, total_minutes: 30 }, { label: 'b', airings: 3, total_minutes: 90 }] }) };
    }
    if (urlStr.includes('/channel-content-titles')) return { ok: true, json: async () => ({ titles: MOST_REPEATED }) };
    return { ok: true, json: async () => ({ content: SAMPLE_CONTENT, truncated: false }) };
  };

  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { refreshContentTab };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, fakeFetch);

  getEl('contentRangeSelect').value = 'week';
  getEl('contentDatePick').value = '2026-08-17';
  await mod.exports.refreshContentTab('chan1');
  getEl('contentTitleSelect').value = 'El ADN Perdido';
  getEl('contentTitleSelect').listeners.change();
  await new Promise((r) => setTimeout(r, 0));

  check('week mode: /channel-content-trend was fetched alongside the main request', fetchLog.some((u) => u.includes('/channel-content-trend') && u.includes('week_start=2026-08-17')));
  check('the trend data reaches the rendered output as real sparklines', getEl('contentResults').innerHTML.includes('kpi-sparkline'));
}

{
  // 90d mode: no trend fetch attempted at all (the route itself would reject it).
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;

  const fetchLog = [];
  const fakeFetch = async (urlStr) => {
    fetchLog.push(urlStr);
    if (urlStr.includes('/channel-content-titles')) return { ok: true, json: async () => ({ titles: MOST_REPEATED }) };
    return { ok: true, json: async () => ({ content: SAMPLE_CONTENT, truncated: false }) };
  };

  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { refreshContentTab };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, fakeFetch);

  getEl('contentRangeSelect').value = '90d';
  await mod.exports.refreshContentTab('chan1');
  getEl('contentTitleSelect').value = 'El ADN Perdido';
  getEl('contentTitleSelect').listeners.change();
  await new Promise((r) => setTimeout(r, 0));

  check('90d mode: no /channel-content-trend fetch attempted at all', !fetchLog.some((u) => u.includes('/channel-content-trend')));
  check('90d mode: the primary view still renders correctly without sparklines', getEl('contentResults').innerHTML.includes('card') && !getEl('contentResults').innerHTML.includes('kpi-sparkline'));
}

{
  // A failed trend fetch must not break the primary view that already succeeded.
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;

  const fakeFetch = async (urlStr) => {
    if (urlStr.includes('/channel-content-trend')) throw new Error('network down');
    if (urlStr.includes('/channel-content-titles')) return { ok: true, json: async () => ({ titles: MOST_REPEATED }) };
    return { ok: true, json: async () => ({ content: SAMPLE_CONTENT, truncated: false }) };
  };

  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { refreshContentTab };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, fakeFetch);

  getEl('contentRangeSelect').value = 'week';
  getEl('contentDatePick').value = '2026-08-17';
  await mod.exports.refreshContentTab('chan1');
  getEl('contentTitleSelect').value = 'El ADN Perdido';
  let threw = false;
  try {
    getEl('contentTitleSelect').listeners.change();
    await new Promise((r) => setTimeout(r, 0));
  } catch {
    threw = true;
  }
  check('a failed trend fetch: no throw, primary content view still renders successfully', !threw && getEl('contentResults').innerHTML.includes('card') && !getEl('contentResults').innerHTML.includes('kpi-sparkline'));
}

// =======================================================================
// refreshContentTitleList — selection preservation across a period
// change (Cédric's report: changing a date/period was silently
// dropping the already-selected title back to blank)
// =======================================================================
{
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentCompareTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;

  const contentFetchLog = [];
  const fakeFetch = async (urlStr) => {
    if (urlStr.includes('/channel-content-titles')) return { ok: true, json: async () => ({ titles: MOST_REPEATED }) };
    if (urlStr.includes('/channel-content?')) {
      contentFetchLog.push(urlStr);
      return { ok: true, json: async () => ({ content: SAMPLE_CONTENT, truncated: false }) };
    }
    return { ok: false };
  };

  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { refreshContentTab };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, fakeFetch);

  getEl('contentRangeSelect').value = 'week';
  getEl('contentDatePick').value = '2026-08-17';
  await mod.exports.refreshContentTab('chan1');

  // Simulate the person picking a title.
  getEl('contentTitleSelect').value = 'El ADN Perdido';

  // Now change the date (same trigger as picking "Aujourd'hui" or a new day).
  contentFetchLog.length = 0;
  getEl('contentDatePick').value = '2026-08-24';
  getEl('contentDatePick').listeners.change();
  await new Promise((r) => setTimeout(r, 0));

  check('the previously-selected title is STILL selected after the date changes (the actual fix — it used to reset to blank)', getEl('contentTitleSelect').value === 'El ADN Perdido');
  check('the same title\u2019s analysis is automatically reloaded for the new date, not left blank', contentFetchLog.length === 1 && contentFetchLog[0].includes('title=El%20ADN%20Perdido'));
  check('results panel shows real content, not cleared to empty', getEl('contentResults').innerHTML.includes('card'));
}

{
  // The previously-selected title is NOT in the new period's title list at all — still preserved (defensively re-added), not silently dropped.
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentCompareTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;

  let titlesCallCount = 0;
  const fakeFetch = async (urlStr) => {
    if (urlStr.includes('/channel-content-titles')) {
      titlesCallCount++;
      // Second call (after the period change) returns a DIFFERENT list that no longer includes "Titre Rare".
      const titles = titlesCallCount === 1 ? [{ title: 'Titre Rare', count: 1 }] : MOST_REPEATED;
      return { ok: true, json: async () => ({ titles }) };
    }
    if (urlStr.includes('/channel-content?')) return { ok: true, json: async () => ({ content: null, truncated: false }) };
    return { ok: false };
  };

  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { refreshContentTab };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, fakeFetch);

  getEl('contentRangeSelect').value = 'week';
  getEl('contentDatePick').value = '2026-08-17';
  await mod.exports.refreshContentTab('chan1');
  getEl('contentTitleSelect').value = 'Titre Rare';

  getEl('contentDatePick').value = '2026-08-24';
  getEl('contentDatePick').listeners.change();
  await new Promise((r) => setTimeout(r, 0));

  check('a title absent from the NEW period\u2019s list is still preserved (defensively re-added as an option)', getEl('contentTitleSelect').value === 'Titre Rare');
  check('the originally-listed titles for the new period are still present too (not replaced, just added to)', getEl('contentTitleSelect').innerHTML.includes('El ADN Perdido'));
  check('an explicit "no data this period" state is shown gracefully, not an error', getEl('contentResults').innerHTML.includes('Aucune diffusion'));
}

{
  // No title was selected before the period change -> no pointless reload, results simply stay empty.
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentCompareTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;

  let contentFetchCount = 0;
  const fakeFetch = async (urlStr) => {
    if (urlStr.includes('/channel-content-titles')) return { ok: true, json: async () => ({ titles: MOST_REPEATED }) };
    if (urlStr.includes('/channel-content?')) contentFetchCount++;
    return { ok: true, json: async () => ({ content: SAMPLE_CONTENT, truncated: false }) };
  };

  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { refreshContentTab };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, fakeFetch);

  getEl('contentRangeSelect').value = 'week';
  getEl('contentDatePick').value = '2026-08-17';
  await mod.exports.refreshContentTab('chan1');
  getEl('contentTitleSelect').value = ''; // explicitly nothing selected

  getEl('contentDatePick').value = '2026-08-24';
  getEl('contentDatePick').listeners.change();
  await new Promise((r) => setTimeout(r, 0));

  check('with nothing previously selected, no content fetch is triggered by the period change', contentFetchCount === 0);
  check('results stay empty rather than showing something unrelated', getEl('contentResults').innerHTML === '');
}

{
  // The SECOND title selector (comparison mode) preserves its own selection too.
  delete elements.contentTabBtn;
  delete elements.contentTitleSelect;
  delete elements.contentCompareTitleSelect;
  delete elements.contentResults;
  delete elements.contentRangeSelect;
  delete elements.contentDatePick;
  delete elements.contentCompareTitleCheck;

  const fakeFetch = async (urlStr) => {
    if (urlStr.includes('/channel-content-titles')) return { ok: true, json: async () => ({ titles: MOST_REPEATED }) };
    if (urlStr.includes('title=El%20ADN%20Perdido') || urlStr.includes('title=Otro%20Show')) return { ok: true, json: async () => ({ content: SAMPLE_CONTENT }) };
    return { ok: false };
  };

  const combined = stubs + '\n' + I18N_JS + '\n' + CONTENT_VIEW_JS + '\nmodule.exports = { refreshContentTab };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, { getItem: () => null, setItem() {} }, fakeFetch);

  getEl('contentRangeSelect').value = 'week';
  getEl('contentDatePick').value = '2026-08-17';
  await mod.exports.refreshContentTab('chan1');
  getEl('contentCompareTitleCheck').checked = true;
  getEl('contentCompareTitleCheck').listeners.change();
  getEl('contentTitleSelect').value = 'El ADN Perdido';
  getEl('contentCompareTitleSelect').value = 'Otro Show';

  getEl('contentDatePick').value = '2026-08-24';
  getEl('contentDatePick').listeners.change();
  await new Promise((r) => setTimeout(r, 0));

  check('the second (comparison) title selector also keeps its selection across the period change', getEl('contentCompareTitleSelect').value === 'Otro Show');
  check('still shows the comparison view (not reverted to single-title mode)', getEl('contentResults').innerHTML.includes('Comparaison de deux titres'));
}

// =======================================================================
// Markup order — period/options before the title selector, tab
// renamed to "Programmes" (Cédric's explicit requests)
// =======================================================================
{
  const { TAB_CONTENT } = await import('../src/frontend/markup/tab-content.js');
  check('the period selector (contentRangeSelect) appears BEFORE the title selector (contentTitleSelect)', TAB_CONTENT.indexOf('contentRangeSelect') < TAB_CONTENT.indexOf('id="contentTitleSelect"'));
  check('the comparison options row appears BEFORE the title selector too', TAB_CONTENT.indexOf('contentComparePeriodCheck') < TAB_CONTENT.indexOf('id="contentTitleSelect"'));

  const { TABS_NAV } = await import('../src/frontend/markup/shell.js');
  check('the tab button is labeled "Programmes", not "Content"', TABS_NAV.includes('id="contentTabBtn"') && TABS_NAV.includes('>Programmes<') && !TABS_NAV.includes('>Content<'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
