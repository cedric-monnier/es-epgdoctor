import { buildDna } from '../src/lib/dna.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function prog(o) {
  return { subtitle: null, category: [], image_url: null, duration_seconds: null, language: null, rating: null, episode: null, raw_index: 0, ...o };
}

// --- Test 1: a 30-title catalogue with decreasing airtime weight — top20 must exceed top10 must exceed top5, all genuinely distinct values ---
{
  const programs = Array.from({ length: 30 }, (_, i) => prog({
    title: 'Show ' + i, raw_index: i,
    start: '2026-08-' + String(17 + Math.floor(i / 6)).padStart(2, '0') + 'T' + String((i % 6) * 4).padStart(2, '0') + ':00:00.000Z',
    end: '2026-08-' + String(17 + Math.floor(i / 6)).padStart(2, '0') + 'T' + String((i % 6) * 4).padStart(2, '0') + ':' + String(Math.max(5, 60 - i * 2)).padStart(2, '0') + ':00.000Z',
  }));
  const dna = buildDna({ programs });
  check('top20_airtime_pct field exists and is a number', typeof dna.top20_airtime_pct === 'number');
  check('top20 >= top10 (monotone, top20 is a strict superset)', dna.top20_airtime_pct >= dna.top10_airtime_pct);
  check('top10 >= top5 (existing invariant, unaffected)', dna.top10_airtime_pct >= dna.top5_airtime_pct);
  check('top20 is genuinely distinct from top10 on this varied catalogue (not accidentally identical)', dna.top20_airtime_pct > dna.top10_airtime_pct);
}

// --- Test 2: a catalogue with FEWER than 20 unique titles -> top20 correctly equals 100% (the "top 20" trivially IS the whole catalogue) ---
{
  const programs = Array.from({ length: 8 }, (_, i) => prog({
    title: 'Show ' + i, raw_index: i,
    start: '2026-08-17T' + String(i).padStart(2, '0') + ':00:00.000Z',
    end: '2026-08-17T' + String(i).padStart(2, '0') + ':30:00.000Z',
  }));
  const dna = buildDna({ programs });
  check('fewer than 20 titles -> top20_airtime_pct is 100 (whole catalogue)', dna.top20_airtime_pct === 100);
}

// --- Test 3: existing top5/top10 fields completely unaffected — regression guard ---
{
  const programs = [
    prog({ title: 'A', raw_index: 0, start: '2026-08-17T10:00:00.000Z', end: '2026-08-17T10:30:00.000Z' }),
    prog({ title: 'B', raw_index: 1, start: '2026-08-17T11:00:00.000Z', end: '2026-08-17T11:30:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  check('top5_airtime_pct still present and correct (100%, only 2 titles)', dna.top5_airtime_pct === 100);
  check('top10_airtime_pct still present and correct', dna.top10_airtime_pct === 100);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
