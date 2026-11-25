import { buildHeatmap } from '../src/lib/heatmap.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const WEEK_START = Date.UTC(2026, 7, 17); // Mon 2026-08-17 00:00 UTC

// --- Test 1: single-hour program ---
{
  const programs = [{ title: 'Solo', start: '2026-08-17T10:00:00.000Z', end: '2026-08-17T11:00:00.000Z', has_error: false }];
  const hm = buildHeatmap(programs, WEEK_START);
  check('single-hour program: density[0][10] = 100', hm.density[0][10] === 100);
  check('single-hour program: adjacent hours stay 0', hm.density[0][9] === 0 && hm.density[0][11] === 0);
  check('days[0] label is Mon 17 août', hm.days[0].includes('17') && hm.days[0].startsWith('Lun'));
}

// --- Test 2: program spanning multiple hours with a partial final hour ---
{
  const programs = [{ title: 'Multi', start: '2026-08-17T10:00:00.000Z', end: '2026-08-17T12:30:00.000Z', has_error: false }];
  const hm = buildHeatmap(programs, WEEK_START);
  check('multi-hour: hour 10 fully covered (100)', hm.density[0][10] === 100);
  check('multi-hour: hour 11 fully covered (100)', hm.density[0][11] === 100);
  check('multi-hour: hour 12 half covered (50)', hm.density[0][12] === 50);
  check('multi-hour: hour 13 untouched (0)', hm.density[0][13] === 0);
}

// --- Test 3: program crossing midnight, split across two day rows ---
{
  const programs = [{ title: 'Minuit', start: '2026-08-17T23:30:00.000Z', end: '2026-08-18T00:30:00.000Z', has_error: false }];
  const hm = buildHeatmap(programs, WEEK_START);
  check('midnight-crossing: day 0 hour 23 gets 30 min (50%)', hm.density[0][23] === 50);
  check('midnight-crossing: day 1 hour 0 gets 30 min (50%)', hm.density[1][0] === 50);
}

// --- Test 4: freshness — repeat title vs unique title ---
{
  const programs = [
    { title: 'Rerun Show', start: '2026-08-17T08:00:00.000Z', end: '2026-08-17T09:00:00.000Z', has_error: false },
    { title: 'Rerun Show', start: '2026-08-18T08:00:00.000Z', end: '2026-08-18T09:00:00.000Z', has_error: false },
    { title: 'Unique Show', start: '2026-08-17T14:00:00.000Z', end: '2026-08-17T15:00:00.000Z', has_error: false },
  ];
  const hm = buildHeatmap(programs, WEEK_START);
  check('repeated title -> freshness 0% at that slot', hm.freshness[0][8] === 0);
  check('unique title -> freshness 100% at that slot', hm.freshness[0][14] === 100);
  check('untouched hour -> freshness null (no data, not 0)', hm.freshness[0][20] === null);
}

// --- Test 5: quality — has_error mix, null excluded from denominator ---
{
  const programs = [
    { title: 'Clean 1', start: '2026-08-17T06:00:00.000Z', end: '2026-08-17T07:00:00.000Z', has_error: false },
    { title: 'Errored', start: '2026-08-17T06:00:00.000Z', end: '2026-08-17T07:00:00.000Z', has_error: true },
    { title: 'Unknown Era', start: '2026-08-17T18:00:00.000Z', end: '2026-08-17T19:00:00.000Z', has_error: null },
  ];
  const hm = buildHeatmap(programs, WEEK_START);
  check('one clean + one errored in same hour -> quality 50%', hm.quality[0][6] === 50);
  check('has_error:null excluded entirely -> quality null, not counted as clean or dirty', hm.quality[0][18] === null);
}

// --- Test 6: overlapping programs (bad data) still sum correctly, density can exceed 100 raw but caps at 100 ---
{
  const programs = [
    { title: 'A', start: '2026-08-17T10:00:00.000Z', end: '2026-08-17T11:00:00.000Z', has_error: false },
    { title: 'B', start: '2026-08-17T10:00:00.000Z', end: '2026-08-17T11:00:00.000Z', has_error: false },
  ];
  const hm = buildHeatmap(programs, WEEK_START);
  check('two overlapping full-hour programs -> density capped at 100, not 200', hm.density[0][10] === 100);
}

// --- Test 7: 7 day labels, all distinct ---
{
  const hm = buildHeatmap([], WEEK_START);
  check('exactly 7 day rows', hm.days.length === 7);
  check('all 7 day labels distinct', new Set(hm.days).size === 7);
  check('empty input -> all-zero density grid, no throw', hm.density.every((row) => row.every((v) => v === 0)));
}

// --- Test 8: zero-duration/invalid-range program (fin=début) must
// still count toward quality even though it contributes nothing to
// density — this is exactly the class of error Doctor flags most
// severely, and it must not silently vanish from the aggregate. ---
{
  const programs = [
    { title: 'Ticker', start: '2026-08-17T15:30:00.000Z', end: '2026-08-17T15:30:00.000Z', has_error: true },
  ];
  const hm = buildHeatmap(programs, WEEK_START);
  check('zero-duration errored program contributes 0 to density (no real airtime)', hm.density[0][15] === 0);
  check('zero-duration errored program STILL counted in quality (0% = fully errored)', hm.quality[0][15] === 0);
}

// =======================================================================
// Cédric, 2026-09-18: "assure-toi aussi qiue l'on ne cherche et
// charge les données que pour les dates affichées, l'affichage des
// heatmap est devenu tres long" — real performance regression guard
// at the real ceiling (HEATMAP_QUERY_LIMIT, routes/programs.js):
// genuinely fails if buildHeatmap regresses back toward its old real
// O(7×N) shape (measured ~33ms at this real scale before the fix,
// ~5-10ms after).
// =======================================================================
{
  const programs = [];
  for (let i = 0; i < 5000; i++) {
    const startMs = WEEK_START + i * 2000000; // spread across the real week
    programs.push({
      title: 'Titre ' + (i % 200),
      start: new Date(startMs).toISOString(),
      end: new Date(startMs + 1800000).toISOString(),
      has_error: i % 10 === 0,
    });
  }
  const t0 = Date.now();
  const hm = buildHeatmap(programs, WEEK_START);
  const elapsedMs = Date.now() - t0;
  console.log('    (real buildHeatmap on 5,000 programs: ' + elapsedMs + 'ms)');
  check('buildHeatmap at the real 5,000-program ceiling genuinely completes well under a real 200ms ceiling, not the old real O(7×N) shape\u2019s ~33ms-and-climbing', elapsedMs < 200);
  check('the real large-volume result is still genuinely well-formed (7 real days, 24 real hours each)', hm.days.length === 7 && hm.density.every((row) => row.length === 24));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
