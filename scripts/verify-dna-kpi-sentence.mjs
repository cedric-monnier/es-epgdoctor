import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const stub = 'function esc(s){return String(s??"");} const window = {}; const localStorage = { getItem: () => null, setItem() {} }; const document = { querySelectorAll: () => [] };';
const fn = new Function(stub + I18N_JS + DNA_VIEW_JS + '; return synthesizeDnaKpiSentence;');
const synth = fn();

function baseDna(overrides) {
  return {
    median_duration_minutes: 30, mean_duration_minutes: 30, top5_airtime_pct: 40,
    top10_airtime_pct: 55, unique_title_count: 20, repeat_airtime_pct: 30,
    repetition_rate_pct: 20, airings_per_asset: 1.5, is_short_sample: false,
    ...overrides,
  };
}

// --- Test 1: exact screenshot scenario ---
{
  const s = synth(baseDna({ median_duration_minutes: 12.3, top5_airtime_pct: 38.2, unique_title_count: 41, is_short_sample: true, repeat_airtime_pct: 49.3 }));
  console.log('screenshot scenario:', s);
  check('format bucket: < 15min -> "très court"', s.includes('format très court'));
  check('concentration bucket: 30-60% -> "modérément large"', s.includes('catalogue modérément large'));
  check('unique count embedded correctly (41 titres, plural)', s.includes('(41 titres)'));
  check('short sample -> explicit caveat, not a misleading %', s.includes('difficile à évaluer sur un échantillon aussi court'));
  check('short sample -> no numeric rediffusion % claimed', !/\d+%/.test(s));
}

// --- Test 2: every format bucket ---
{
  check('< 15min -> très court', synth(baseDna({ median_duration_minutes: 10 })).includes('format très court'));
  check('15-45min -> standard', synth(baseDna({ median_duration_minutes: 30 })).includes('format standard'));
  check('45-90min -> long', synth(baseDna({ median_duration_minutes: 60 })).includes('format long'));
  check('> 90min -> très long', synth(baseDna({ median_duration_minutes: 120 })).includes('format très long'));
  check('null median -> no format clause, sentence still starts with "Grille"', synth(baseDna({ median_duration_minutes: null })).startsWith('Grille,'));
}

// --- Test 3: every concentration bucket ---
{
  check('> 60% -> concentrée sur quelques titres', synth(baseDna({ top5_airtime_pct: 75 })).includes('concentr\u00e9e sur quelques titres'));
  check('30-60% -> modérément large', synth(baseDna({ top5_airtime_pct: 45 })).includes('catalogue mod\u00e9r\u00e9ment large'));
  check('< 30% -> large catalogue', synth(baseDna({ top5_airtime_pct: 15 })).includes('large catalogue') && !synth(baseDna({ top5_airtime_pct: 15 })).includes('mod\u00e9r\u00e9ment'));
}

// --- Test 4: every rediffusion bucket (non-short-sample only) ---
{
  check('< 20% -> majoritairement inédit', synth(baseDna({ repeat_airtime_pct: 10, is_short_sample: false })).includes('majoritairement in\u00e9dit'));
  check('20-50% -> rediffusion modérée', synth(baseDna({ repeat_airtime_pct: 35, is_short_sample: false })).includes('rediffusion mod\u00e9r\u00e9e'));
  check('> 50% -> forte rediffusion', synth(baseDna({ repeat_airtime_pct: 80, is_short_sample: false })).includes('forte rediffusion'));
}

// --- Test 5: short sample ALWAYS overrides the rediffusion clause, regardless of the actual % ---
{
  const s = synth(baseDna({ repeat_airtime_pct: 5, is_short_sample: true })); // would be "majoritairement inédit" if trusted
  check('short sample suppresses the numeric rediffusion clause even for a LOW %', !s.includes('in\u00e9dit') && s.includes('chantillon aussi court'));
}

// --- Test 6: degenerate case — zero unique titles -> explicit "not enough data", not a nonsensical confident sentence ---
{
  const s = synth(baseDna({ unique_title_count: 0, median_duration_minutes: null, top5_airtime_pct: 0, repeat_airtime_pct: 0 }));
  console.log('empty-data scenario:', s);
  check('zero titles -> explicit insufficient-data message', s.includes('Pas assez de programmes'));
  check('zero titles -> does NOT claim "large catalogue" or any characterization', !s.includes('catalogue') && !s.includes('in\u00e9dit'));
}

// --- Test 7: singular vs plural "titre(s)" ---
{
  check('1 titre -> singular, no trailing s', synth(baseDna({ unique_title_count: 1 })).includes('(1 titre)') && !synth(baseDna({ unique_title_count: 1 })).includes('(1 titres)'));
  check('2+ titres -> plural', synth(baseDna({ unique_title_count: 2 })).includes('(2 titres)'));
}

// --- Test 8: sentence always ends with a single period, no double punctuation ---
{
  const scenarios = [
    baseDna({ is_short_sample: true }),
    baseDna({ is_short_sample: false, repeat_airtime_pct: 80 }),
    baseDna({ unique_title_count: 0 }),
  ];
  for (const dna of scenarios) {
    const s = synth(dna);
    check('sentence "' + s.slice(0, 30) + '..." ends with exactly one period', s.endsWith('.') && !s.endsWith('..'));
  }
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
