// Structural test: no <div class="card"> is ever nested inside
// another <div class="card"> anywhere in the real HTML this app
// generates — Cédric's explicit UI feedback (2026-08-25): "chaque
// widget se trouve dans le meme cadre, dififficle de differencier.
// la page ads est mieux construite, chaque widget est dans une box
// isolée. fait pareil sur tous nos onglets." Real render functions
// against real fixture data through the real pipeline
// (normalize -> runDoctor -> renderReport/renderDna/
// renderContentIntelligenceBody), not synthetic markup — a genuine
// regression test, not just a one-time manual check.
//
// Real class-list matching (not a naive /\bcard\b/ regex, which
// would false-positive on "kpi-card"/"issue-summary-card" — the
// hyphen is treated as a word boundary by JS regex, so \bcard\b
// matches inside "kpi-card" too).

import { readFileSync } from 'fs';
import { normalize } from '../src/lib/normalizer.js';
import { runDoctor } from '../src/lib/doctor.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { STATE_JS } from '../src/frontend/client/state.js';
import { SOURCE_VIEWER_JS } from '../src/frontend/client/source-viewer.js';
import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';
import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { CONTENT_VIEW_JS } from '../src/frontend/client/content-view.js';
import { TIMELINE_JS } from '../src/frontend/client/timeline.js';
import { WEEK_VIEW_JS } from '../src/frontend/client/week-view.js';
import { HEATMAP_JS } from '../src/frontend/client/heatmap.js';
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';
import { ISSUES_TABLE_JS } from '../src/frontend/client/issues-table.js';
import { PROGRAMS_TABLE_JS } from '../src/frontend/client/programs-table.js';
import { DOCTOR_RUN_JS } from '../src/frontend/client/doctor-run.js';
// Globaux définis ailleurs dans l'app réelle (sources.js, onglet Monétisation) : stubs pour ces tests isolés.
const TEST_CHANNELS_PRE = 'function allDistributionPlatforms() { return []; }\nfunction refreshMonetizationTab() {}\nvar window = (typeof window !== \"undefined\") ? window : {};\n';


let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function hasExactCardClass(attrs) {
  const m = /class="([^"]*)"/.exec(attrs || '');
  if (!m) return false;
  return m[1].split(/\s+/).includes('card');
}

/**
 * Real tag-depth tracking (every <div> open/close counts, not just
 * .card ones) — "no .card literally inside another .card" is a
 * statement about the DOM tree, not about substring adjacency.
 */
function findNestedCards(html) {
  const tagRe = /<(\/?)div\b([^>]*)>/g;
  const cardStack = [];
  let depth = 0;
  const violations = [];
  let m;
  while ((m = tagRe.exec(html))) {
    const isClose = m[1] === '/';
    const isCard = hasExactCardClass(m[2]);
    if (!isClose) {
      if (isCard) {
        if (cardStack.length > 0) violations.push({ depth });
        cardStack.push(depth);
      }
      depth++;
    } else {
      depth--;
      if (cardStack.length && cardStack[cardStack.length - 1] === depth) cardStack.pop();
    }
  }
  return violations;
}

function countRealCards(html) {
  const re = /class="([^"]*)"/g;
  let count = 0;
  let m;
  while ((m = re.exec(html))) {
    if (m[1].split(/\s+/).includes('card')) count++;
  }
  return count;
}

// Real bundle, real fixture data, real render — same harness style as
// verify-analyse-e2e.mjs.
function makeFakeEl(id) {
  return {
    id, innerHTML: '', textContent: '', value: '', disabled: false, dataset: {}, setAttribute() {},
    listeners: {}, _classes: new Set(),
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {},
  };
}
const elements = {};
const fakeDocument = { getElementById: (id) => { if (!elements[id]) elements[id] = makeFakeEl(id); return elements[id]; }, querySelectorAll: () => [] };
const fakeFetch = async () => ({ ok: true, json: async () => ({}) });

const stubs = 'let sourcesAll = [];\n';
const combined = stubs + UTILS_JS + '\n' + I18N_JS + '\n' + STATE_JS + '\nIS_ADMIN = true;\n' + SOURCE_VIEWER_JS + '\n' + DNA_VIEW_JS + '\n' + ADLOAD_VIEW_JS + '\n' + CONTENT_VIEW_JS + '\n' + TIMELINE_JS + '\n' + WEEK_VIEW_JS + '\n' + HEATMAP_JS + '\n' + (TEST_CHANNELS_PRE + CHANNELS_JS) + '\n' + STREAM_VIEW_JS + '\n' + ISSUES_TABLE_JS + '\n' + PROGRAMS_TABLE_JS + '\n' + DOCTOR_RUN_JS +
  '\nmodule.exports = { renderReport, renderDna, renderContentIntelligenceBody };';
const fn = new Function('module', 'document', 'window', 'fetch', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, fakeDocument, {}, fakeFetch, { getItem: () => null, setItem() {} });
const { renderReport, renderDna, renderContentIntelligenceBody } = mod.exports;

// =======================================================================
// Check tab — renderReport, through the real normalize/runDoctor pipeline
// =======================================================================
{
  const raw = readFileSync(new URL('../fixtures/xmltv-generic-sample.xml', import.meta.url), 'utf8');
  const { pivot, format, parseError } = normalize(raw);
  const report = runDoctor(pivot, format, parseError);
  report.channel = { channel_id: 'chan1', channel_name: 'Test', provider: 'Test' };

  // renderReport (doctor-run.js) is NOT a pure function like
  // renderDna/renderContentIntelligenceBody — it writes directly to
  // $('results').innerHTML itself, rather than returning a string.
  renderReport(report);
  const html = elements['results'] ? elements['results'].innerHTML : '';
  const violations = findNestedCards(html);
  check('Check tab (renderReport): no .card is nested inside another .card', violations.length === 0);
  check('Check tab: at least one real top-level .card actually rendered (not an accidental empty result)', countRealCards(html) > 0);
}

// =======================================================================
// Analyse tab — renderDna, with a realistic fully-populated dna object
// =======================================================================
{
  const realDna = {
    program_count: 10, unique_title_count: 5, repetition_rate_pct: 20, total_minutes: 300,
    top_categories: [{ name: 'Docu', pct: 60 }], daypart_profile: [], duration_profile: [{ label: '15-30', pct: 100, count: 10 }],
    duration_histogram: [], most_repeated: [{ title: 'X', count: 2, image_url: null, subtitle: null, category: [], airings: [] }],
    top_keywords: [{ word: 'test', count: 3 }], languages: [{ name: 'fr', pct: 100 }], median_duration_minutes: 20, mean_duration_minutes: 22,
    top5_airtime_pct: 60, top10_airtime_pct: 80, repeat_airtime_pct: 15, airings_per_asset: 2, median_reair_interval_hours: 24,
    reairs_within_24h_pct: 10, rating_mix: [{ value: 'TP', pct: 100 }], coverage: { category: 'yes', image: 'no', language: 'no' },
    franchise_groups: [{ name: 'F', pct: 10, distinct_episode_count: 3 }], is_short_sample: false,
    daypart_dna: [{ label: 'Matin', program_count: 2, pct_of_total: 20, median_duration_minutes: 20, unique_title_count: 2, top5_airtime_pct: 100, top_category: { name: 'Docu', pct: 100 } }],
    schedule_architecture: { block_count: 3, avg_block_length_programs: 2, longest_block: { category: 'Docu', program_count: 4 }, alternation_pct: 30 },
  };
  const html = renderDna(realDna, 'chan1', true);
  const violations = findNestedCards(html);
  check('Analyse tab (renderDna): no .card is nested inside another .card', violations.length === 0);
  check('Analyse tab: multiple real top-level .card widgets actually rendered (résumé, Format & rythme, Rotation, etc.)', countRealCards(html) >= 5);
}

// =======================================================================
// Programmes tab — renderContentIntelligenceBody, with a realistic
// fully-populated content object covering every sub-block
// =======================================================================
{
  const realContent = {
    title: 'Test Show',
    details: { category: ['Docu'], duration_minutes: 30, language: 'fr', description: 'A show', image_url: null, subtitle: null },
    metadata_quality: { sample_size: 5, fields: [{ name: 'category', complete_pct: 100 }] },
    exposure: { airings: 5, total_minutes: 150, channel_airtime_share_pct: 10, active_days: 3, total_days: 7, first_aired: '2026-08-01T10:00:00Z', last_aired: '2026-08-07T10:00:00Z' },
    rotation: { median_reair_hours: 24, shortest_reair_hours: 12, longest_reair_hours: 48, reair_under_24h_pct: 40, reair_under_6h_pct: 10 },
    channel_baseline: { median_reair_interval_hours: 20 },
    calendar: [{ date: '2026-08-01', count: 1 }],
    timeline: [],
    dayparts: [{ label: 'Matin', pct: 50 }],
    scheduling: { back_to_back_pct: 10 },
    ad_exposure: { breaks_count: 3, avails_count: 6, ad_seconds_per_minute: 2, channel_ad_seconds_per_minute: 3 },
    ad_environment: null,
    context: { top_lead_in: [{ name: 'Show B', pct: 30 }], top_lead_out: [{ name: 'Show C', pct: 20 }], lead_in_categories: [{ name: 'Docu', pct: 60 }], lead_out_categories: [] },
  };
  const html = renderContentIntelligenceBody(realContent, false, null);
  const violations = findNestedCards(html);
  check('Programmes tab (renderContentIntelligenceBody): no .card is nested inside another .card', violations.length === 0);
  check('Programmes tab: multiple real top-level .card widgets actually rendered (Details, Exposition, Rotation, Contexte, etc.)', countRealCards(html) >= 5);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
