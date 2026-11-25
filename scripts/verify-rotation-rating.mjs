import { buildDna } from '../src/lib/dna.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function prog(overrides) {
  return {
    title: 'T', subtitle: null, description: 'd', category: [], image_url: null,
    start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', duration_seconds: null, language: null,
    rating: null, episode: null, raw_index: 0,
    ...overrides,
  };
}

// --- Test 1: median re-air interval — one title airing twice, 6h apart ---
{
  const programs = [
    prog({ title: 'Show A', raw_index: 0, start: '2026-08-21T00:00:00.000Z', end: '2026-08-21T00:30:00.000Z' }),
    prog({ title: 'Show A', raw_index: 1, start: '2026-08-21T06:00:00.000Z', end: '2026-08-21T06:30:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  check('median_reair_interval_hours = 6 for a single 6h gap', dna.median_reair_interval_hours === 6);
  check('reairs_within_24h_pct = 100 (the only interval is well under 24h)', dna.reairs_within_24h_pct === 100);
}

// --- Test 2: re-airs within 24h — mix of tight and spread-out repeats ---
{
  const programs = [
    prog({ title: 'Show A', raw_index: 0, start: '2026-08-21T00:00:00.000Z', end: '2026-08-21T00:30:00.000Z' }),
    prog({ title: 'Show A', raw_index: 1, start: '2026-08-21T02:00:00.000Z', end: '2026-08-21T02:30:00.000Z' }), // 2h gap, within 24h
    prog({ title: 'Show B', raw_index: 2, start: '2026-08-21T00:00:00.000Z', end: '2026-08-21T00:30:00.000Z' }),
    prog({ title: 'Show B', raw_index: 3, start: '2026-08-25T00:00:00.000Z', end: '2026-08-25T00:30:00.000Z' }), // 4 days gap, NOT within 24h
  ];
  const dna = buildDna({ programs });
  console.log('mixed re-air test:', { median: dna.median_reair_interval_hours, within24h: dna.reairs_within_24h_pct });
  check('exactly 1 of 2 intervals is within 24h -> 50%', dna.reairs_within_24h_pct === 50);
}

// --- Test 3: no repeated titles at all -> both rotation stats are null, not 0 ---
{
  const programs = [
    prog({ title: 'Unique A', raw_index: 0 }),
    prog({ title: 'Unique B', raw_index: 1 }),
  ];
  const dna = buildDna({ programs });
  check('no repeats -> median_reair_interval_hours is null (not 0 or undefined)', dna.median_reair_interval_hours === null);
  check('no repeats -> reairs_within_24h_pct is null', dna.reairs_within_24h_pct === null);
}

// --- Test 4: rating mix requires at least 2 DISTINCT values to be meaningful ---
{
  const programs = [
    prog({ title: 'A', raw_index: 0, rating: { system: 'TVPG', value: 'TV-G' } }),
    prog({ title: 'B', raw_index: 1, rating: { system: 'TVPG', value: 'TV-G' } }),
    prog({ title: 'C', raw_index: 2, rating: { system: 'TVPG', value: 'TV-G' } }),
  ];
  const dna = buildDna({ programs });
  check('a single uniform rating value across the whole feed -> rating_mix is empty (no discriminating signal)', dna.rating_mix.length === 0);
}

// --- Test 5: rating mix with genuine variance ---
{
  const programs = [
    prog({ title: 'A', raw_index: 0, rating: { system: 'TVPG', value: 'TV-G' } }),
    prog({ title: 'B', raw_index: 1, rating: { system: 'TVPG', value: 'TV-14' } }),
    prog({ title: 'C', raw_index: 2, rating: { system: 'TVPG', value: 'TV-G' } }),
  ];
  const dna = buildDna({ programs });
  console.log('rating mix:', dna.rating_mix);
  check('2 distinct ratings -> rating_mix populated', dna.rating_mix.length === 2);
  check('TV-G correctly counted twice (66.7%)', dna.rating_mix.find((r) => r.value === 'TV-G')?.pct === 66.7);
}

// --- Test 6: no rating data at all -> empty mix, not a throw ---
{
  const programs = [prog({ title: 'A', raw_index: 0 })];
  const dna = buildDna({ programs });
  check('no rating field anywhere -> rating_mix is empty', dna.rating_mix.length === 0);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
