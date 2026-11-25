import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const stub = 'function esc(s){return String(s??"");} const window = {}; const localStorage = { getItem: () => null, setItem() {} }; const document = { querySelectorAll: () => [] };';
const fn = new Function(stub + I18N_JS + DNA_VIEW_JS + '; return buildProgrammingInsights;');
const build = fn();

function baseDna(overrides) {
  return {
    is_short_sample: false, repeat_airtime_pct: 40, median_reair_interval_hours: 24,
    top5_airtime_pct: 40, unique_title_count: 20, daypart_dna: null,
    ...overrides,
  };
}

function titles(insights) {
  return insights.map((i) => i.title);
}

// --- Test 1: LoveTV-style scenario from the strategy document (81% repeat, 6h interval, high concentration) ---
{
  const insights = build(baseDna({ repeat_airtime_pct: 81, median_reair_interval_hours: 6, top5_airtime_pct: 68, unique_title_count: 15 }));
  check('LoveTV-style: repeat pressure insight fires', titles(insights).includes('Pression de rediffusion \u00e9lev\u00e9e'));
  check('LoveTV-style: mentions the actual 81% figure', insights.find((i) => i.title.includes('rediffusion')).body.includes('81%'));
  check('LoveTV-style: mentions the re-air interval (6h)', insights.find((i) => i.title.includes('rediffusion')).body.includes('6h'));
  check('LoveTV-style: concentration insight also fires', titles(insights).includes('Forte concentration du catalogue'));
  check('LoveTV-style: phrasing is conditional ("selon que"), never a flat verdict', insights.find((i) => i.title.includes('concentration')).body.includes('Selon que'));
}

// --- Test 2: TVM/Konbini-style scenario — low repeat pressure, broad catalogue, strong daypart differentiation ---
{
  const insights = build(baseDna({
    repeat_airtime_pct: 15, top5_airtime_pct: 18, unique_title_count: 37,
    daypart_dna: [
      { key: 'nuit', label: 'Nuit (0h-6h)', program_count: 5, top_category: { name: 'Nature', pct: 60 } },
      { key: 'matin', label: 'Matin (6h-12h)', program_count: 0, top_category: null },
      { key: 'apres_midi', label: 'Apr\u00e8s-midi (12h-18h)', program_count: 8, top_category: { name: 'Sports', pct: 70 } },
      { key: 'soiree', label: 'Soir\u00e9e (18h-24h)', program_count: 6, top_category: { name: 'Sports', pct: 80 } },
    ],
  }));
  check('TVM-style: exactly 3 insights (one per axis), within the 3-5 range', insights.length === 3);
  check('TVM-style: low repeat pressure -> "opportunity" framing, not "problem"', titles(insights).includes('Faible pression de rediffusion'));
  check('TVM-style: broad catalogue insight fires', titles(insights).includes('Large exposition du catalogue'));
  check('TVM-style: daypart differentiation correctly detected as GOOD (distinct categories)', titles(insights).includes('Bonne diff\u00e9renciation horaire'));
  check('TVM-style: the empty daypart (matin, 0 programs) is excluded from the comparison, not treated as "no differentiation"', insights.find((i) => i.title.includes('diff\u00e9renciation')).body.includes('Nuit') && !insights.find((i) => i.title.includes('diff\u00e9renciation')).body.includes('Matin'));
}

// --- Test 3: guard — 5 or fewer unique titles suppresses the concentration axis entirely (top5 trivially = 100%) ---
{
  const insights = build(baseDna({ top5_airtime_pct: 100, unique_title_count: 4 }));
  check('4 unique titles (top5 trivially 100%) -> concentration axis does NOT fire', !titles(insights).some((t) => t.includes('concentration') || t.includes('catalogue')));
}
{
  const insights = build(baseDna({ top5_airtime_pct: 100, unique_title_count: 5 }));
  check('exactly 5 unique titles (still trivial) -> concentration axis still does NOT fire', !titles(insights).some((t) => t.includes('concentration') || t.includes('catalogue')));
}
{
  const insights = build(baseDna({ top5_airtime_pct: 90, unique_title_count: 6 }));
  check('6 unique titles (just above the guard) -> concentration axis DOES fire', titles(insights).some((t) => t.includes('concentration')));
}

// --- Test 4: guard — short sample suppresses the repeat-pressure axis regardless of the raw percentage ---
{
  const insights = build(baseDna({ is_short_sample: true, repeat_airtime_pct: 90 }));
  check('short sample with a high raw repeat % -> repeat axis does NOT fire (number not trusted yet)', !titles(insights).some((t) => t.includes('rediffusion')));
}

// --- Test 5: guard — daypart axis needs at least 2 dayparts with real data; a single populated daypart or none at all suppresses it ---
{
  const oneDaypart = build(baseDna({
    daypart_dna: [
      { key: 'nuit', label: 'Nuit', program_count: 5, top_category: { name: 'X', pct: 50 } },
      { key: 'matin', label: 'Matin', program_count: 0, top_category: null },
      { key: 'apres_midi', label: 'Apr\u00e8s-midi', program_count: 0, top_category: null },
      { key: 'soiree', label: 'Soir\u00e9e', program_count: 0, top_category: null },
    ],
  }));
  check('only 1 daypart has data -> differentiation axis does NOT fire (nothing to compare against)', !titles(oneDaypart).some((t) => t.includes('diff\u00e9renciation')));

  const noDaypartData = build(baseDna({ daypart_dna: null }));
  check('no daypart_dna at all -> differentiation axis does NOT fire, no crash', !titles(noDaypartData).some((t) => t.includes('diff\u00e9renciation')));
}

// --- Test 6: fully neutral data (nothing crosses any threshold) -> zero manufactured insights, not a forced fallback ---
{
  const insights = build(baseDna({}));
  check('fully neutral / average data produces ZERO insights (no manufactured findings)', insights.length === 0);
}

// --- Test 7: never uses "error"/"erreur" or a flat imperative verdict — always conditional/optional phrasing ---
{
  const insights = build(baseDna({ repeat_airtime_pct: 81, top5_airtime_pct: 70, unique_title_count: 15 }));
  for (const ins of insights) {
    check('"' + ins.title + '" never says "erreur"', !ins.body.toLowerCase().includes('erreur'));
    check('"' + ins.title + '" uses conditional phrasing ("\u00e0 envisager", "pourrait", "selon")', /\u00e0 envisager|pourrait|selon/i.test(ins.body));
  }
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
