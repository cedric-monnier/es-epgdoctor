import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const stub = `
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function infoIcon(text) { return '<span class="info-icon">i<span class="info-icon-tip">' + esc(text) + '</span></span>'; }
function kpiCard(label, value, foot, tooltip) { return '<div class="kpi-card"><div class="kpi-label">' + esc(label) + '</div><div class="kpi-value">' + esc(value) + '</div>' + (foot ? '<div class="kpi-foot">' + esc(foot) + '</div>' : '') + (tooltip ? infoIcon(tooltip) : '') + '</div>'; }
function stat() { return ''; }
const window = {};
const localStorage = { getItem: () => null, setItem() {} };
const document = { querySelectorAll: () => [] };
`;
const fn = new Function(stub + I18N_JS + DNA_VIEW_JS + '; return renderDnaBody;');
const renderDnaBody = fn();

function baseDna(overrides) {
  return {
    median_duration_minutes: 30, mean_duration_minutes: 30, top5_airtime_pct: 40,
    top10_airtime_pct: 55, unique_title_count: 20, repeat_airtime_pct: 40.9,
    repetition_rate_pct: 10, airings_per_asset: 1.5, is_short_sample: false,
    median_reair_interval_hours: 24, reairs_within_24h_pct: 50,
    top_categories: [], daypart_profile: [], duration_profile: [], duration_histogram: [],
    most_repeated: [], top_keywords: [], languages: [], rating_mix: [], franchise_groups: [],
    coverage: { category: 'no', image: 'no', language: 'no' },
    ...overrides,
  };
}

// --- Test 1: the two numbers genuinely differ in this fixture (10% vs 40.9%) — if the card showed the SAME field as before, this setup would make the bug obvious ---
{
  const html = renderDnaBody(baseDna({}));
  // Isolate just THIS card's markup by anchoring on its own label,
  // rather than trying to bound "the whole KPI row" via a search for
  // a later heading (fragile — a minimal test fixture can easily
  // fail to render later cards at all, silently widening the search
  // area to include unrelated content, like the Rotation donut's OWN
  // legitimate "40.9%" center label, which this test tripped over
  // while writing it).
  const anchor = html.indexOf('Taux de rediffusion');
  const cardArea = html.slice(anchor, anchor + 300);

  check('main value shows 10% (repetition_rate_pct, occurrence-weighted), not 40.9%', cardArea.includes('>10%<'));
  check('footer shows 40.9% en temps d\u2019antenne (repeat_airtime_pct), the OTHER metric', cardArea.includes('40.9% en temps d\u2019antenne'));
  check('the raw 40.9% does NOT appear as this card\u2019s own main highlighted value', !cardArea.includes('kpi-value">40.9%'));
}

// --- Test 2: short sample -> footer shows the caveat instead of the airtime %, main value (occurrence-based) still shown regardless ---
{
  const html = renderDnaBody(baseDna({ is_short_sample: true }));
  const anchor = html.indexOf('Taux de rediffusion');
  const cardArea = html.slice(anchor, anchor + 300);
  check('short sample: main value (10%) still shown', cardArea.includes('>10%<'));
  check('short sample: footer shows the caveat, not the airtime %', cardArea.includes('chantillon court') && !cardArea.includes('en temps d\u2019antenne'));
}

// --- Test 3: label itself is "Taux de rediffusion" (kept, not removed) ---
{
  const html = renderDnaBody(baseDna({}));
  check('label "Taux de rediffusion" is present (card kept, not removed)', html.includes('Taux de rediffusion'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
