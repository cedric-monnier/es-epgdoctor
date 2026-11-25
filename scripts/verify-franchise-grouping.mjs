import { buildDna } from '../src/lib/dna.js';
import { normalize } from '../src/lib/normalizer.js';
import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function prog(overrides) {
  return {
    title: 'T', subtitle: null, description: 'd', category: [], image_url: null,
    start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', duration_seconds: null, language: null,
    episode: null, raw_index: 0,
    ...overrides,
  };
}

// --- Test 1: dash separator + season marker + 2 distinct episodes -> groups ---
{
  const programs = [
    prog({ title: 'Mon Émission S1 - Épisode Un', raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }),
    prog({ title: 'Mon Émission S1 - Épisode Deux', raw_index: 1, start: '2026-08-21T11:00:00.000Z', end: '2026-08-21T11:30:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  console.log('test 1 franchise_groups:', dna.franchise_groups);
  check('groups when structural + season marker + 2 distinct episodes all present', dna.franchise_groups.length === 1);
  check('correct franchise name extracted', dna.franchise_groups[0]?.name === 'Mon Émission');
  check('distinct_episode_count = 2', dna.franchise_groups[0]?.distinct_episode_count === 2);
}

// --- Test 2: groups via structured episode data instead of a season marker in the title text ---
{
  const programs = [
    prog({ title: 'Chroniques Urbaines - La Rue', raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', episode: { season: 1, episode: 1, part: null } }),
    prog({ title: 'Chroniques Urbaines - Le Quartier', raw_index: 1, start: '2026-08-21T11:00:00.000Z', end: '2026-08-21T11:30:00.000Z', episode: { season: 1, episode: 2, part: null } }),
  ];
  const dna = buildDna({ programs });
  check('groups via structured episode data even with no season marker in the title text', dna.franchise_groups.length === 1);
}

// --- Test 3: exact subtitle-suffix match is its OWN corroboration (no season marker, no structured episode needed) ---
{
  const programs = [
    prog({ title: 'Découverte : Les Volcans', subtitle: 'Les Volcans', raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }),
    prog({ title: 'Découverte : Les Océans', subtitle: 'Les Océans', raw_index: 1, start: '2026-08-21T11:00:00.000Z', end: '2026-08-21T11:30:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  console.log('test 3 (subtitle-suffix) franchise_groups:', dna.franchise_groups);
  check('exact subtitle-suffix match alone is sufficient corroboration', dna.franchise_groups.length === 1 && dna.franchise_groups[0].name === 'Découverte');
}

// --- Test 4: subtitle-suffix match works with quotes too (real fixture style: Title S1 - "Subtitle") ---
{
  const programs = [
    prog({ title: 'Grand Récit S1 - "Le Début"', subtitle: 'Le Début', raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }),
    prog({ title: 'Grand Récit S1 - "La Suite"', subtitle: 'La Suite', raw_index: 1, start: '2026-08-21T11:00:00.000Z', end: '2026-08-21T11:30:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  check('quoted subtitle-suffix match also groups correctly', dna.franchise_groups.length === 1 && dna.franchise_groups[0].name === 'Grand Récit');
}

// --- Test 5: does NOT group without ANY corroboration (structural match alone is not enough) ---
{
  const programs = [
    prog({ title: 'Sujet Divers - Actualité du Jour', raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }),
    prog({ title: 'Sujet Divers - Un Autre Angle', raw_index: 1, start: '2026-08-21T11:00:00.000Z', end: '2026-08-21T11:30:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  check('no season marker AND no structured episode AND no subtitle match -> NOT grouped, despite 2 distinct titles sharing a prefix', dna.franchise_groups.length === 0);
}

// --- Test 6: does NOT group with only 1 episode, even with full corroboration ---
{
  const programs = [prog({ title: 'Émission Unique S1 - Seul Épisode', raw_index: 0 })];
  const dna = buildDna({ programs });
  check('single episode, even season-marked -> not a "grouping" yet', dna.franchise_groups.length === 0);
}

// --- Test 7: a REPEATED identical title (rerun) does not count as 2 distinct episodes ---
{
  const programs = [
    prog({ title: 'Rediffusion S1 - Même Episode', raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }),
    prog({ title: 'Rediffusion S1 - Même Episode', raw_index: 1, start: '2026-08-22T10:00:00.000Z', end: '2026-08-22T10:30:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  check('same exact title repeated twice (a rerun) -> not treated as a franchise grouping', dna.franchise_groups.length === 0);
}

// --- Test 8: short prefix rejected even with corroboration ---
{
  const programs = [
    prog({ title: 'X S1 - Un', raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }),
    prog({ title: 'X S1 - Deux', raw_index: 1, start: '2026-08-21T11:00:00.000Z', end: '2026-08-21T11:30:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  check('prefix "X" (1 char) rejected regardless of corroboration', dna.franchise_groups.length === 0);
}

// --- Test 9: two GENUINELY different shows, each with an S1 marker
// but only 1 occurrence each, must NOT be grouped together — the
// exact scenario from real fixture data (Orphans of the Wild / To
// The Rescue, both S1, both single-occurrence). Core "prudent" test. ---
{
  const programs = [
    prog({ title: 'Orphans of the Wild S1 - "The Big Relocate"', raw_index: 0, subtitle: 'The Big Relocate' }),
    prog({ title: 'To The Rescue S1 - "In the Nick of Time"', raw_index: 1, subtitle: 'In the Nick of Time' }),
  ];
  const dna = buildDna({ programs });
  check('two different single-occurrence shows with S1 markers are NOT grouped together', dna.franchise_groups.length === 0);
}

// --- Test 10: titles sharing a common WORD (not a structural prefix) must not fuzzy-match ---
{
  const programs = [
    prog({ title: 'Le Monde des Animaux', raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }),
    prog({ title: 'Les Animaux de la Ferme', raw_index: 1, start: '2026-08-21T11:00:00.000Z', end: '2026-08-21T11:30:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  check('titles sharing a word ("Animaux") but no structural marker are NOT grouped (no fuzzy matching)', dna.franchise_groups.length === 0);
}

// --- Test 11: colon separator + structured episode also works ---
{
  const programs = [
    prog({ title: 'Grande Série: Chapitre Un', raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', episode: { season: 1, episode: 1, part: null } }),
    prog({ title: 'Grande Série: Chapitre Deux', raw_index: 1, start: '2026-08-21T11:00:00.000Z', end: '2026-08-21T11:30:00.000Z', episode: { season: 1, episode: 2, part: null } }),
  ];
  const dna = buildDna({ programs });
  check('colon separator recognized too', dna.franchise_groups.length === 1 && dna.franchise_groups[0].name === 'Grande Série');
}

// --- Test 12: "Saison N" (French variant) also recognized as a season marker ---
{
  const programs = [
    prog({ title: 'Chefs à Domicile Saison 2 - Épisode 1', raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }),
    prog({ title: 'Chefs à Domicile Saison 2 - Épisode 2', raw_index: 1, start: '2026-08-21T11:00:00.000Z', end: '2026-08-21T11:30:00.000Z' }),
  ];
  const dna = buildDna({ programs });
  check('"Saison N" (French variant) also groups correctly', dna.franchise_groups.length === 1 && dna.franchise_groups[0].name === 'Chefs à Domicile');
}

// --- Test 13: franchise airtime concentration is minute-weighted, consistent with top5/top10 ---
{
  const programs = [
    prog({ title: 'Long Format S1 - Part A', raw_index: 0, start: '2026-08-21T00:00:00.000Z', end: '2026-08-21T02:00:00.000Z' }), // 120 min
    prog({ title: 'Long Format S1 - Part B', raw_index: 1, start: '2026-08-22T00:00:00.000Z', end: '2026-08-22T02:00:00.000Z' }), // 120 min
    prog({ title: 'Filler', raw_index: 2, start: '2026-08-23T00:00:00.000Z', end: '2026-08-23T00:10:00.000Z' }), // 10 min, no franchise
  ];
  const dna = buildDna({ programs });
  // total minutes = 120+120+10 = 250. franchise minutes = 240. pct = 96%
  check('franchise pct is minute-weighted (240/250 = 96%)', dna.franchise_groups[0]?.pct === 96);
}

// --- Test 14: against REAL fixture data — must produce ZERO false
// groupings (each fixture's titles are one-off, never designed to
// exercise this feature; this is the actual "prudent" acceptance test). ---
{
  const fixtures = ['xmltv-multi-icon.xml', 'xmltv-canal32-sample.xml', 'xmltv-generic-sample.xml', 'xmltv-multi-title.xml'];
  for (const f of fixtures) {
    const raw = readFileSync('fixtures/' + f, 'utf8');
    const { pivot } = normalize(raw);
    if (!pivot || !pivot.programs.length) continue;
    const dna = buildDna(pivot);
    console.log(f + ' franchise_groups:', dna.franchise_groups);
    check('real fixture "' + f + '" produces no false franchise grouping', dna.franchise_groups.length === 0);
  }
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
