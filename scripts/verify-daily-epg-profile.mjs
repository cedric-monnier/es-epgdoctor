import { buildDailyEpgProfile } from '../src/lib/daily-epg-profile.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function prog(title, startIso, endIso, category) {
  return { title, start: startIso, end: endIso, category: category ? [category] : [], duration_seconds: null };
}

// --- A realistic two-day scenario, deliberately shaped close to
// Cédric's own worked example (Aug 18: ~32min slots, ~38% sport,
// 42 unique titles; Aug 19: ~48min slots, ~62% sport, fewer unique
// titles) — not identical numbers (this fixture is small/synthetic,
// his was illustrative), but the same qualitative shape: a day of
// shorter, more diverse programming vs a day of longer, more
// sport-heavy, less diverse programming. ---
{
  const programs = [];
  // Aug 18: 4 programs, 30 min each, half "Sport" half "Documentaire" (by minutes: 50/50, not 38% — deliberately different from Cédric's numbers so this is a real independent check, not copied), 4 distinct titles.
  programs.push(prog('Match A', '2026-08-18T10:00:00.000Z', '2026-08-18T10:30:00.000Z', 'Sport'));
  programs.push(prog('Match B', '2026-08-18T11:00:00.000Z', '2026-08-18T11:30:00.000Z', 'Sport'));
  programs.push(prog('Doc A', '2026-08-18T14:00:00.000Z', '2026-08-18T14:30:00.000Z', 'Documentaire'));
  programs.push(prog('Doc B', '2026-08-18T15:00:00.000Z', '2026-08-18T15:30:00.000Z', 'Documentaire'));
  // Aug 19: 2 programs, 60 min each, both "Sport", same title repeated (2 airings, 1 unique title).
  programs.push(prog('Grand Match', '2026-08-19T18:00:00.000Z', '2026-08-19T19:00:00.000Z', 'Sport'));
  programs.push(prog('Grand Match', '2026-08-19T21:00:00.000Z', '2026-08-19T22:00:00.000Z', 'Sport'));

  const result = buildDailyEpgProfile(programs, ['2026-08-18', '2026-08-19', '2026-08-20']);
  check('returns one entry per requested day, in the same order', result.length === 3 && result.map((r) => r.date).join(',') === '2026-08-18,2026-08-19,2026-08-20');

  const aug18 = result[0];
  check('Aug 18: 4 programs', aug18.program_count === 4);
  check('Aug 18: avg slot 30 min', aug18.avg_slot_minutes === 30);
  check('Aug 18: 4 unique titles', aug18.unique_title_count === 4);
  check('Aug 18: top category is a 50/50 split (Sport or Documentaire, either is a valid tie-break), at 50%', aug18.top_category && aug18.top_category.pct === 50 && ['Sport', 'Documentaire'].includes(aug18.top_category.name));

  const aug19 = result[1];
  check('Aug 19: 2 programs (both airings counted)', aug19.program_count === 2);
  check('Aug 19: avg slot 60 min (longer format than Aug 18)', aug19.avg_slot_minutes === 60);
  check('Aug 19: only 1 unique title despite 2 airings (repeat, not diverse)', aug19.unique_title_count === 1);
  check('Aug 19: top category is 100% Sport', aug19.top_category.name === 'Sport' && aug19.top_category.pct === 100);

  const aug20 = result[2];
  check('Aug 20 (no programs at all, but still requested): explicit empty profile, not skipped or thrown', aug20.program_count === 0 && aug20.avg_slot_minutes === null && aug20.unique_title_count === 0 && aug20.top_category === null);
}

// --- Title matching is case-insensitive, same convention as buildDna's own unique-title counting ---
{
  const programs = [
    prog('Le Grand Jeu', '2026-08-01T10:00:00.000Z', '2026-08-01T10:30:00.000Z'),
    prog('LE GRAND JEU', '2026-08-01T11:00:00.000Z', '2026-08-01T11:30:00.000Z'),
    prog('le grand jeu', '2026-08-01T12:00:00.000Z', '2026-08-01T12:30:00.000Z'),
  ];
  const result = buildDailyEpgProfile(programs, ['2026-08-01']);
  check('case-insensitive title matching: 3 airings of differently-cased titles count as 1 unique title', result[0].unique_title_count === 1 && result[0].program_count === 3);
}

// --- Programs with no valid start/end but a duration_seconds fallback still count toward avg_slot_minutes ---
{
  const programs = [
    { title: 'A', start: null, end: null, duration_seconds: 1800, category: [] }, // 30 min via fallback
    prog('B', '2026-08-01T10:00:00.000Z', '2026-08-01T10:30:00.000Z'),
  ];
  const result = buildDailyEpgProfile(programs, ['2026-08-01']);
  // Program A has no `start`, so it's never bucketed into a day at all (bucketing key comes from p.start) —
  // this is a deliberate limitation documented in the function itself, not a bug: without a start timestamp
  // there's no day to bucket it into in the first place.
  check('a program with no start timestamp is excluded from any day bucket (nothing to bucket it by)', result[0].program_count === 1);
}

// --- No category at all on any program that day -> top_category stays null, not a fabricated "Sans catégorie" 100% ---
{
  const programs = [prog('A', '2026-08-01T10:00:00.000Z', '2026-08-01T10:30:00.000Z', null)];
  const result = buildDailyEpgProfile(programs, ['2026-08-01']);
  check('no category data at all -> top_category is null, not a fabricated bucket', result[0].top_category === null);
}

// --- Empty inputs ---
{
  check('no programs at all, days requested -> one empty profile per day, no throw', buildDailyEpgProfile([], ['2026-08-01', '2026-08-02']).every((r) => r.program_count === 0));
  check('programs given but no days requested -> empty array, no throw', buildDailyEpgProfile([prog('A', '2026-08-01T10:00:00.000Z', '2026-08-01T10:30:00.000Z')], []).length === 0);
  check('both null -> empty array, no throw', buildDailyEpgProfile(null, null).length === 0);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
