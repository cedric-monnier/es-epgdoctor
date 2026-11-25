import { buildDna } from '../src/lib/dna.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function prog(o) {
  return { subtitle: null, image_url: null, duration_seconds: null, language: null, rating: null, episode: null, raw_index: 0, ...o };
}

function daypart(dna, key) {
  return dna.daypart_dna.find((d) => d.key === key);
}

// --- Test 1: the TVM-style scenario from the strategy document — sport dominant afternoon/prime, nature/crime at night, with different typical durations ---
{
  const programs = [
    prog({ title: 'Nature Watch', category: ['Nature'], start: '2026-08-17T01:00:00.000Z', end: '2026-08-17T01:20:00.000Z', raw_index: 0 }),
    prog({ title: 'Crime Files', category: ['Crime'], start: '2026-08-17T02:00:00.000Z', end: '2026-08-17T02:20:00.000Z', raw_index: 1 }),
    prog({ title: 'Nature Watch', category: ['Nature'], start: '2026-08-17T03:00:00.000Z', end: '2026-08-17T03:20:00.000Z', raw_index: 2 }),
    prog({ title: 'Football Live', category: ['Sports'], start: '2026-08-17T13:00:00.000Z', end: '2026-08-17T15:00:00.000Z', raw_index: 3 }),
    prog({ title: 'Tennis Open', category: ['Sports'], start: '2026-08-17T15:00:00.000Z', end: '2026-08-17T17:00:00.000Z', raw_index: 4 }),
    prog({ title: 'Football Live', category: ['Sports'], start: '2026-08-17T19:00:00.000Z', end: '2026-08-17T21:00:00.000Z', raw_index: 5 }),
  ];
  const dna = buildDna({ programs });

  const nuit = daypart(dna, 'nuit');
  const apresMidi = daypart(dna, 'apres_midi');
  const soiree = daypart(dna, 'soiree');
  const matin = daypart(dna, 'matin');

  check('night: dominant category is Nature (2/3 of night minutes)', nuit.top_category.name === 'Nature' && nuit.top_category.pct === 66.7);
  check('afternoon: dominant category is Sports (100%)', apresMidi.top_category.name === 'Sports' && apresMidi.top_category.pct === 100);
  check('prime: dominant category is also Sports', soiree.top_category.name === 'Sports');
  check('night median duration (20min) is much shorter than afternoon (120min) — different typical format per daypart', nuit.median_duration_minutes === 20 && apresMidi.median_duration_minutes === 120);
  check('night unique titles: 2 (Nature Watch, Crime Files)', nuit.unique_title_count === 2);
  check('night concentration: 100% (only 2 titles total, both in top 5)', nuit.top5_airtime_pct === 100);
  check('empty daypart (morning) degrades gracefully: zero counts, null median, null category — no crash', matin.program_count === 0 && matin.median_duration_minutes === null && matin.top_category === null && matin.top5_airtime_pct === 0);
}

// --- Test 2: concentration genuinely differs by daypart — a daypart with many distinct titles vs one dominated by a single repeated title ---
{
  const programs = [
    prog({ title: 'Late Show', category: ['Talk'], start: '2026-08-17T01:00:00.000Z', end: '2026-08-17T01:30:00.000Z', raw_index: 0 }),
    prog({ title: 'Late Show', category: ['Talk'], start: '2026-08-17T02:00:00.000Z', end: '2026-08-17T02:30:00.000Z', raw_index: 1 }),
    prog({ title: 'Late Show', category: ['Talk'], start: '2026-08-17T03:00:00.000Z', end: '2026-08-17T03:30:00.000Z', raw_index: 2 }),
    ...Array.from({ length: 6 }, (_, i) => prog({
      title: 'Morning Show ' + i, category: ['News'], raw_index: 3 + i,
      start: `2026-08-17T${String(6 + i).padStart(2, '0')}:00:00.000Z`, end: `2026-08-17T${String(6 + i).padStart(2, '0')}:30:00.000Z`,
    })),
  ];
  const dna = buildDna({ programs });
  const nuit = daypart(dna, 'nuit');
  const matin = daypart(dna, 'matin');

  check('night (1 repeated title): 100% concentration', nuit.top5_airtime_pct === 100);
  check('night: only 1 unique title', nuit.unique_title_count === 1);
  check('morning (6 distinct titles): concentration well below 100% (broad catalogue)', matin.top5_airtime_pct < 100 && matin.top5_airtime_pct > 0);
  check('morning: 6 unique titles', matin.unique_title_count === 6);
}

// --- Test 3: daypart_profile (the PRE-EXISTING field) is completely unaffected by this addition — regression guard ---
{
  const programs = [
    prog({ title: 'A', category: ['X'], start: '2026-08-17T01:00:00.000Z', end: '2026-08-17T01:30:00.000Z', raw_index: 0 }),
    prog({ title: 'B', category: ['Y'], start: '2026-08-17T13:00:00.000Z', end: '2026-08-17T13:30:00.000Z', raw_index: 1 }),
  ];
  const dna = buildDna({ programs });
  check('daypart_profile still has the original 4-key shape (key/label/count/minutes/pct)', dna.daypart_profile.every((d) => 'key' in d && 'label' in d && 'count' in d && 'minutes' in d && 'pct' in d));
  check('daypart_profile still has exactly 4 entries', dna.daypart_profile.length === 4);
  check('daypart_dna is a SEPARATE field, also 4 entries', dna.daypart_dna.length === 4 && dna.daypart_dna !== dna.daypart_profile);
}

// --- Test 4: a program with MULTIPLE categories credits its full duration to each — consistent with topCategories' existing global behavior, applied per-daypart too ---
{
  const programs = [
    prog({ title: 'Dual', category: ['Sports', 'Documentary'], start: '2026-08-17T13:00:00.000Z', end: '2026-08-17T14:00:00.000Z', raw_index: 0 }),
  ];
  const dna = buildDna({ programs });
  const apresMidi = daypart(dna, 'apres_midi');
  check('dual-category program: dominant category shows 100% (full credit, not split between the two)', apresMidi.top_category.pct === 100);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
