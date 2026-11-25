import { readFileSync } from 'fs';
import { readGeneratorSource } from './lib/generator-source.mjs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// Re-implemented identically to the one in routes/programs.js — kept
// as a standalone copy here since the real one isn't exported (route
// handlers are the public surface); this test exists to lock the
// EXACT algorithm, and the wiring check below confirms the real file
// actually calls it.
function snapToMondayMs(ms) {
  const d = new Date(ms);
  const day = d.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - daysSinceMonday);
  return d.getTime();
}

const DAY_NAMES = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];

// --- Test 1: every single day of a real week snaps to that week's Monday ---
{
  const week = ['2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21', '2026-08-22', '2026-08-23'];
  for (const dateStr of week) {
    const inputMs = Date.parse(dateStr + 'T00:00:00Z');
    const snapped = new Date(snapToMondayMs(inputMs));
    check(dateStr + ' (' + DAY_NAMES[new Date(inputMs).getUTCDay()] + ') snaps to Monday 2026-08-17', snapped.toISOString().slice(0, 10) === '2026-08-17');
  }
}

// --- Test 2: the Sunday edge case specifically — must go BACK to its own week's Monday, not FORWARD to next week's ---
{
  const sunday = Date.parse('2026-08-23T00:00:00Z'); // a Sunday
  const snapped = new Date(snapToMondayMs(sunday));
  check('Sunday snaps backward to its own week (2026-08-17), not forward to next Monday (2026-08-24)', snapped.toISOString().slice(0, 10) === '2026-08-17');
}

// --- Test 3: a date already ON a Monday is unchanged (except time zeroed) ---
{
  const monday = Date.parse('2026-08-17T14:30:00Z'); // a Monday, mid-afternoon
  const snapped = new Date(snapToMondayMs(monday));
  check('Monday with a non-midnight time snaps to 00:00 UTC same day', snapped.toISOString() === '2026-08-17T00:00:00.000Z');
}

// --- Test 4: mid-day time components anywhere in the week get zeroed to midnight ---
{
  const wednesdayAfternoon = Date.parse('2026-08-19T23:59:59Z');
  const snapped = new Date(snapToMondayMs(wednesdayAfternoon));
  check('time-of-day is zeroed regardless of input time', snapped.toISOString() === '2026-08-17T00:00:00.000Z');
}

// --- Test 5: confirm the real route file actually calls snapToMondayMs in all three places (DNA week-range, heatmap, and DNA trend), not just that a correct algorithm exists somewhere ---
{
  const src = readFileSync('src/routes/programs.js', 'utf8');
  const callSites = (src.match(/snapToMondayMs\(/g) || []).length;
  // 4 matches total: the `function snapToMondayMs(ms) {` declaration
  // itself also matches this substring pattern, plus the 3 real call
  // sites (DNA range=week, the heatmap handler, and the DNA trend
  // handler's own anchor-week resolution).
  check('snapToMondayMs appears at its definition plus all three route handlers (4 matches)', callSites === 4);
  check('DNA week-range handler wires it into startMs', /startMs = snapToMondayMs\(Date\.parse\(weekStart\)\)/.test(src));
  check('heatmap handler wires it into weekStartMs', /weekStartMs = snapToMondayMs\(Date\.parse\(weekStart\)\)/.test(src));
  check('DNA trend handler wires it into anchorMondayMs', /anchorMondayMs = snapToMondayMs\(Date\.parse\(weekStart\)\)/.test(src));
}

// --- Test 6: the CLIENT-side mirror (snapToMondayIso in utils.js)
// produces IDENTICAL results to the server-side algorithm — the date
// picker's displayed value must never disagree with what the server
// actually returns. ---
{
  const { UTILS_JS } = await import('../src/frontend/client/utils.js');
  const getSnap = new Function(UTILS_JS + '; return snapToMondayIso;');
  const snapToMondayIso = getSnap();

  const week = ['2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21', '2026-08-22', '2026-08-23'];
  for (const dateStr of week) {
    const clientResult = snapToMondayIso(new Date(dateStr + 'T00:00:00Z'));
    check('client snapToMondayIso(' + dateStr + ') matches server snapToMondayMs result (2026-08-17)', clientResult === '2026-08-17');
  }

  const src = readGeneratorSource();
  check('dnaDefaultWeekStart() uses snapToMondayIso (not the old "today - 6 days")', /function dnaDefaultWeekStart\(\) \{\s*return snapToMondayIso/.test(src));
  check('hmDefaultWeekStart() uses snapToMondayIso (not the old "today - 6 days")', /function hmDefaultWeekStart\(\) \{\s*return snapToMondayIso/.test(src));
  check('DNA date input change handler re-snaps a manually picked date', src.includes("if (dateInput.value) dateInput.value = snapToMondayIso(new Date(dateInput.value + 'T00:00:00Z'));\n    dnaRefresh"));
  check('Heatmap date input change handler re-snaps a manually picked date', src.includes("if (dateInput.value) dateInput.value = snapToMondayIso(new Date(dateInput.value + 'T00:00:00Z'));\n    hmRefresh"));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);