import { buildDna } from '../src/lib/dna.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function prog(o) {
  return { title: 'T', subtitle: null, description: null, category: [], image_url: null, duration_seconds: null, language: null, rating: null, episode: null, raw_index: 0, ...o };
}

// --- Test 1: short span (a few hours) -> flagged ---
{
  const programs = [
    prog({ start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', raw_index: 0 }),
    prog({ start: '2026-08-21T12:00:00.000Z', end: '2026-08-21T12:30:00.000Z', raw_index: 1 }),
  ];
  const dna = buildDna({ programs });
  check('2.5h span -> flagged as short sample', dna.is_short_sample === true);
  check('span correctly computed as 2.5', dna.sample_span_hours === 2.5);
}

// --- Test 2: long span (multiple days) -> not flagged ---
{
  const programs = [
    prog({ start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', raw_index: 0 }),
    prog({ start: '2026-08-25T12:00:00.000Z', end: '2026-08-25T12:30:00.000Z', raw_index: 1 }),
  ];
  const dna = buildDna({ programs });
  check('4+ day span -> NOT flagged as short', dna.is_short_sample === false);
}

// --- Test 3: exactly at the 48h threshold boundary -> not flagged (< 48, not <=) ---
{
  const programs = [
    prog({ start: '2026-08-21T00:00:00.000Z', end: '2026-08-21T00:30:00.000Z', raw_index: 0 }),
    prog({ start: '2026-08-23T00:00:00.000Z', end: '2026-08-23T00:30:00.000Z', raw_index: 1 }), // exactly 48h + 30min span
  ];
  const dna = buildDna({ programs });
  check('span of ~48.5h (just over threshold) -> not flagged', dna.is_short_sample === false);
}

// --- Test 4: no timed programs at all -> span and flag are both null, not false/0 ---
{
  const programs = [prog({ start: null, end: null, raw_index: 0 })];
  const dna = buildDna({ programs });
  check('no timed programs -> sample_span_hours is null', dna.sample_span_hours === null);
  check('no timed programs -> is_short_sample is null (not false — genuinely unknown, not "known to be fine")', dna.is_short_sample === null);
}

// --- Test 5: rating_system reflects the DOMINANT declared system, null when none declared ---
{
  const withSystem = [
    prog({ raw_index: 0, rating: { system: 'CNC', value: '10' } }),
    prog({ raw_index: 1, rating: { system: 'CNC', value: '3' } }),
  ];
  const withoutSystem = [
    prog({ raw_index: 0, rating: { system: null, value: '3' } }),
    prog({ raw_index: 1, rating: { system: null, value: '4' } }),
  ];
  check('declared system -> rating_system = "CNC"', buildDna({ programs: withSystem }).rating_system === 'CNC');
  check('no declared system anywhere -> rating_system = null', buildDna({ programs: withoutSystem }).rating_system === null);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
