// gen-ad-load-breaks-fixture.mjs — generates a realistic, DETERMINISTIC
// (seeded, not Math.random) synthetic break-level ad load CSV. Built
// so downstream work (parseAdLoadBreaksCsv, the D1 persistence layer,
// and eventually the per-content ad exposure cross-reference) can be
// developed and tested against real-shaped data now, without waiting
// on an actual OKAST break-level export to exist — same "self-
// generated test file" posture Cédric asked for directly.
//
// Deterministic on purpose: a seeded PRNG (mulberry32, no dependency)
// rather than Math.random() means this script produces the EXACT same
// CSV bytes on every run — reproducible for diffing, and safe to
// regenerate without silently changing whatever fixture-based test
// already asserts specific values against it.
//
// Modeled loosely on real broadcast patterns (breaks roughly every
// 15-30 min, denser and slightly longer in evening prime time, sparse
// overnight) rather than uniform random noise — the whole point of
// this fixture is to exercise realistic edge cases (breaks landing at
// awkward positions relative to program boundaries, variable spot
// counts) that a flat/uniform generator wouldn't surface.
//
// Usage: node scripts/gen-ad-load-breaks-fixture.mjs > fixtures/ad-load-breaks-sample.csv

function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = 20260820; // arbitrary, fixed — same seed always produces the same file
const rand = mulberry32(SEED);

const DAYS = 14;
const START_DATE = '2026-08-10'; // arbitrary anchor, matches the era used throughout this app's other fixtures/examples

// Roughly how many minutes between the START of one break and the
// next, by hour-of-day (0-23, UTC) — denser in the evening, sparse
// overnight. Not a real regulatory or provider figure, just enough
// shape to make the fixture non-uniform.
function avgGapMinutesForHour(hour) {
  if (hour >= 19 && hour <= 22) return 14; // evening prime time — densest
  if (hour >= 6 && hour <= 9) return 18; // morning
  if (hour >= 0 && hour <= 4) return 45; // overnight — sparse
  return 24; // everything else
}

// Break duration tends to run a bit longer in prime time too (more
// spots crammed into the same break), same reasoning as the gap
// function above.
function avgBreakDurationSForHour(hour) {
  if (hour >= 19 && hour <= 22) return 105;
  if (hour >= 0 && hour <= 4) return 40;
  return 70;
}

function randomAround(mean, spreadFraction) {
  // Roughly ±spreadFraction of the mean, via 2 summed uniforms
  // (a crude triangular distribution) — avoids the harsher edges of a
  // flat uniform spread, closer to how real timing jitter tends to
  // cluster near its average rather than spreading evenly.
  const spread = mean * spreadFraction;
  return mean + (rand() + rand() - 1) * spread;
}

const rows = [];
let cursorMs = Date.parse(START_DATE + 'T00:00:00.000Z');
const endMs = cursorMs + DAYS * 24 * 60 * 60 * 1000;

while (cursorMs < endMs) {
  const hour = new Date(cursorMs).getUTCHours();
  const durationS = Math.max(15, Math.round(randomAround(avgBreakDurationSForHour(hour), 0.4)));
  // Roughly one avail every ~15-20s within the break, at least 1.
  const availsNumber = Math.max(1, Math.round(durationS / (15 + rand() * 5)));

  const date = new Date(cursorMs).toISOString().slice(0, 10);
  const breakStartIso = new Date(cursorMs).toISOString();
  rows.push({ date, break_start: breakStartIso, break_duration_s: durationS, avails_number: availsNumber });

  const gapMinutes = Math.max(3, randomAround(avgGapMinutesForHour(hour), 0.35));
  cursorMs += Math.round(gapMinutes * 60 * 1000) + Math.round(durationS * 1000);
}

const lines = ['date,break_start,break_duration_s,adbreaks_number'];
for (const r of rows) {
  lines.push([r.date, r.break_start, r.break_duration_s, r.avails_number].join(','));
}

process.stdout.write(lines.join('\n') + '\n');
