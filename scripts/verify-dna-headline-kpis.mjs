import { buildDna } from '../src/lib/dna.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function prog(overrides) {
  return {
    title: 'T', subtitle: null, description: 'd', category: ['Sciences'], image_url: 'http://i',
    start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', duration_seconds: null, language: 'fr',
    raw_index: 0,
    ...overrides,
  };
}

// --- Test 1: median with odd count ---
{
  // durations: 10, 20, 30 minutes -> median = 20
  const pivot = {
    programs: [
      prog({ title: 'A', start: '2026-08-21T00:00:00.000Z', end: '2026-08-21T00:10:00.000Z' }),
      prog({ title: 'B', start: '2026-08-21T01:00:00.000Z', end: '2026-08-21T01:20:00.000Z' }),
      prog({ title: 'C', start: '2026-08-21T02:00:00.000Z', end: '2026-08-21T02:30:00.000Z' }),
    ],
  };
  const dna = buildDna(pivot);
  check('median (odd count 10/20/30) = 20', dna.median_duration_minutes === 20);
  check('mean (10+20+30)/3 = 20', dna.mean_duration_minutes === 20);
}

// --- Test 2: median with even count ---
{
  // durations: 10, 20, 30, 40 -> median = (20+30)/2 = 25
  const pivot = {
    programs: [
      prog({ title: 'A', start: '2026-08-21T00:00:00.000Z', end: '2026-08-21T00:10:00.000Z' }),
      prog({ title: 'B', start: '2026-08-21T01:00:00.000Z', end: '2026-08-21T01:20:00.000Z' }),
      prog({ title: 'C', start: '2026-08-21T02:00:00.000Z', end: '2026-08-21T02:30:00.000Z' }),
      prog({ title: 'D', start: '2026-08-21T03:00:00.000Z', end: '2026-08-21T03:40:00.000Z' }),
    ],
  };
  const dna = buildDna(pivot);
  check('median (even count 10/20/30/40) = 25', dna.median_duration_minutes === 25);
}

// --- Test 3: airtime concentration — one title dominates by MINUTES
// even though it's just 1 of MANY distinct titles by count. Needs
// enough distinct titles that "top 5" isn't trivially 100% just
// because there are only 2 titles total. ---
{
  const programs = [
    // "Big Show" airs ONCE but for 3 hours (180 min)
    prog({ title: 'Big Show', start: '2026-08-21T00:00:00.000Z', end: '2026-08-21T03:00:00.000Z' }),
    // 10 different single-airing 6-min shorts (60 min total, spread across 10 DISTINCT titles)
    ...Array.from({ length: 10 }, (_, i) => prog({
      title: 'Small Show ' + i, raw_index: i + 1,
      start: `2026-08-21T${String(4 + i).padStart(2, '0')}:00:00.000Z`,
      end: `2026-08-21T${String(4 + i).padStart(2, '0')}:06:00.000Z`,
    })),
  ];
  const pivot = { programs };
  const dna = buildDna(pivot);
  console.log('concentration test:', { top5: dna.top5_airtime_pct, uniqueTitles: dna.unique_title_count });
  // total minutes = 180 + 10*6 = 240. 11 distinct titles total, so
  // top5 = Big Show (180) + best 4 Small Shows (6 each = 24) = 204/240 = 85%.
  check('top5_airtime_pct is airtime-weighted: Big Show (1 airing, 180min) dominates despite being 1-of-11 titles by count', dna.top5_airtime_pct === 85);
  check('unique_title_count correctly counts all 11 distinct titles', dna.unique_title_count === 11);
}

// --- Test 4: adaptive histogram produces roughly equal-population buckets ---
{
  // 20 programs, durations spread from 5 to 100 minutes
  const programs = Array.from({ length: 20 }, (_, i) => {
    const mins = 5 + i * 5; // 5,10,...,100
    const startH = i;
    return prog({
      title: 'P' + i, raw_index: i,
      start: `2026-08-21T${String(startH).padStart(2, '0')}:00:00.000Z`,
      end: new Date(Date.parse(`2026-08-21T${String(startH).padStart(2, '0')}:00:00.000Z`) + mins * 60000).toISOString(),
    });
  });
  const dna = buildDna({ programs });
  console.log('adaptive histogram:', dna.duration_histogram);
  const totalBucketCount = dna.duration_histogram.reduce((s, b) => s + b.count, 0);
  check('histogram bucket counts sum to total programs (20)', totalBucketCount === 20);
  check('histogram has multiple buckets (adaptive, not flat)', dna.duration_histogram.length > 1);
  check('histogram has at most 5 buckets', dna.duration_histogram.length <= 5);
}

// --- Test 5: histogram degenerate case — all durations identical ---
{
  const programs = Array.from({ length: 5 }, (_, i) => prog({
    title: 'P' + i, raw_index: i,
    start: `2026-08-21T${String(i).padStart(2, '0')}:00:00.000Z`,
    end: `2026-08-21T${String(i).padStart(2, '0')}:30:00.000Z`,
  }));
  const dna = buildDna({ programs });
  console.log('degenerate histogram (all 30min):', dna.duration_histogram);
  check('all-identical durations collapse to 1 bucket, not throw or produce empty buckets', dna.duration_histogram.length === 1);
  check('that single bucket has all 5 programs', dna.duration_histogram[0].count === 5);
}

// --- Test 6: coverage — "uniform" when a field is always present but always the SAME value ---
{
  const programs = Array.from({ length: 5 }, (_, i) => prog({
    title: 'P' + i, raw_index: i, category: ['Sciences'], // same category every time
  }));
  const dna = buildDna({ programs });
  check('category always "Sciences" -> coverage.category = uniform', dna.coverage.category === 'uniform');
}

// --- Test 7: coverage — "yes" when present with real variance ---
{
  const cats = ['Sciences', 'Sport', 'Musique', 'Sciences', 'Nature'];
  const programs = cats.map((c, i) => prog({ title: 'P' + i, raw_index: i, category: [c] }));
  const dna = buildDna({ programs });
  check('varied categories, all present -> coverage.category = yes', dna.coverage.category === 'yes');
}

// --- Test 8: coverage — "no" when the dimension is essentially absent ---
{
  const programs = Array.from({ length: 10 }, (_, i) => prog({ title: 'P' + i, raw_index: i, category: [] }));
  const dna = buildDna({ programs });
  check('no categories anywhere -> coverage.category = no', dna.coverage.category === 'no');
}

// --- Test 9: coverage — "partial" when present but sparse ---
{
  const programs = Array.from({ length: 10 }, (_, i) => prog({
    title: 'P' + i, raw_index: i,
    category: i < 2 ? ['Sciences'] : [], // only 2/10 have a category
  }));
  const dna = buildDna({ programs });
  check('2/10 have category -> coverage.category = partial', dna.coverage.category === 'partial');
}

// --- Test 10: airings_per_asset ---
{
  const programs = [
    prog({ title: 'A', raw_index: 0 }),
    prog({ title: 'A', raw_index: 1 }),
    prog({ title: 'B', raw_index: 2 }),
    prog({ title: 'B', raw_index: 3 }),
  ];
  const dna = buildDna({ programs });
  check('4 airings / 2 unique titles = 2.0 airings per asset', dna.airings_per_asset === 2);
}

// --- Test 11: repeat_airtime_pct — minute-weighted, distinct from repetition_rate_pct (count-weighted) ---
{
  const programs = [
    // "Long Doc" airs twice: 60 min first time, 60 min re-air = 120 total, 60 of which is a repeat
    prog({ title: 'Long Doc', raw_index: 0, start: '2026-08-21T00:00:00.000Z', end: '2026-08-21T01:00:00.000Z' }),
    prog({ title: 'Long Doc', raw_index: 1, start: '2026-08-21T02:00:00.000Z', end: '2026-08-21T03:00:00.000Z' }),
    // "Short Bit" airs once, 10 min, never repeated
    prog({ title: 'Short Bit', raw_index: 2, start: '2026-08-21T04:00:00.000Z', end: '2026-08-21T04:10:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  // total minutes = 60+60+10 = 130. Repeat minutes = 60 (the 2nd Long Doc airing). 60/130 = 46.2%
  console.log('repeat airtime test:', { repeatAirtimePct: dna.repeat_airtime_pct, repetitionRatePct: dna.repetition_rate_pct });
  check('repeat_airtime_pct = 60/130 = 46.2% (minute-weighted)', dna.repeat_airtime_pct === 46.2);
  // repetition_rate_pct (count-based): 2 unique titles out of 3 programs -> (3-2)/3 = 33.3%
  check('repetition_rate_pct (count-based) differs from repeat_airtime_pct (minute-based)', dna.repetition_rate_pct !== dna.repeat_airtime_pct);
}

// --- Test 12: very small sample (2 programs) — quintile math can
// produce an empty trailing/leading bucket; must be filtered out
// rather than shown as a 0-count row. ---
{
  const programs = [
    prog({ title: 'A', raw_index: 0, start: '2026-08-21T00:00:00.000Z', end: '2026-08-21T00:28:00.000Z' }), // 28 min
    prog({ title: 'B', raw_index: 1, start: '2026-08-21T01:00:00.000Z', end: '2026-08-21T01:34:00.000Z' }), // 34 min
  ];
  const dna = buildDna({ programs });
  console.log('tiny-sample histogram:', dna.duration_histogram);
  check('no bucket in the output has count === 0', dna.duration_histogram.every((b) => b.count > 0));
  const totalCount = dna.duration_histogram.reduce((s, b) => s + b.count, 0);
  check('bucket counts still sum to 2 despite filtering', totalCount === 2);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
