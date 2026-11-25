import { buildDna } from '../src/lib/dna.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function prog(overrides) {
  return {
    title: 'T', subtitle: null, description: null, category: [], image_url: null,
    start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', duration_seconds: null, language: null,
    rating: null, episode: null, raw_index: 0,
    ...overrides,
  };
}

// --- Test 1: original casing preserved (grouping key is lowercase, display isn't) ---
{
  const programs = [
    prog({ title: 'Oddly Satisfying Science', raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }),
    prog({ title: 'oddly satisfying science', raw_index: 1, start: '2026-08-21T12:00:00.000Z', end: '2026-08-21T12:30:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  check('display title keeps original casing from the FIRST occurrence, not lowercased', dna.most_repeated[0].title === 'Oddly Satisfying Science');
  check('count still correctly groups case-insensitively (2)', dna.most_repeated[0].count === 2);
}

// --- Test 2: missing fields on later occurrences get backfilled from an earlier one that has them ---
{
  const programs = [
    prog({ title: 'Show A', raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', image_url: null, description: 'First airing has a description.' }),
    prog({ title: 'Show A', raw_index: 1, start: '2026-08-21T12:00:00.000Z', end: '2026-08-21T12:30:00.000Z', image_url: 'http://x/img.jpg', description: null }),
  ];
  const dna = buildDna({ programs });
  const r = dna.most_repeated[0];
  check('image_url backfilled from the SECOND occurrence (first had none)', r.image_url === 'http://x/img.jpg');
  check('description kept from the FIRST occurrence (second had none)', r.description === 'First airing has a description.');
}

// --- Test 3: airings list — all occurrences captured, sorted chronologically regardless of input order ---
{
  const programs = [
    prog({ title: 'Show B', raw_index: 0, start: '2026-08-23T10:00:00.000Z', end: '2026-08-23T10:30:00.000Z' }), // later, listed first in input
    prog({ title: 'Show B', raw_index: 1, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }), // earlier, listed second in input
    prog({ title: 'Show B', raw_index: 2, start: '2026-08-22T10:00:00.000Z', end: '2026-08-22T10:30:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  const r = dna.most_repeated[0];
  check('all 3 airings captured', r.airings.length === 3);
  check('airings sorted chronologically despite arriving out of order', r.airings[0].start === '2026-08-21T10:00:00.000Z' && r.airings[2].start === '2026-08-23T10:00:00.000Z');
}

// --- Test 4: duration_minutes computed correctly ---
{
  const programs = [
    prog({ title: 'Show C', raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:45:00.000Z' }),
    prog({ title: 'Show C', raw_index: 1, start: '2026-08-22T10:00:00.000Z', end: '2026-08-22T10:45:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  check('duration_minutes = 45', dna.most_repeated[0].duration_minutes === 45);
}

// --- Test 5: category and language correctly attached ---
{
  const programs = [
    prog({ title: 'Show D', raw_index: 0, category: ['Sciences', 'Nature'], language: 'French' }),
    prog({ title: 'Show D', raw_index: 1, category: ['Sciences', 'Nature'], language: 'French' }),
  ];
  const dna = buildDna({ programs });
  const r = dna.most_repeated[0];
  check('category array attached', r.category.length === 2 && r.category.includes('Sciences'));
  check('language attached', r.language === 'French');
}

// --- Test 6: a program appearing only once is NOT in most_repeated, and has no leftover detail leakage ---
{
  const programs = [
    prog({ title: 'Unique Show', raw_index: 0 }),
    prog({ title: 'Repeated Show', raw_index: 1, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }),
    prog({ title: 'Repeated Show', raw_index: 2, start: '2026-08-22T10:00:00.000Z', end: '2026-08-22T10:30:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  check('only the truly repeated show appears', dna.most_repeated.length === 1 && dna.most_repeated[0].title === 'Repeated Show');
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
