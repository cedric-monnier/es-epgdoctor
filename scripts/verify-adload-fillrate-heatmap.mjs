// Cédric's explicit request: compare scheduled SCTE breaks against
// what the Ad Server actually did with them, as a heatmap, using a
// 3-state classification he confirmed directly:
// - FILLED: a decision landed AND response_status was FILLED
// - NOT_FILLED: a decision landed but wasn't filled (commercial gap)
// - NO_REQUEST: no decision at all (technical gap upstream of any
//   commercial question — genuinely different from NOT_FILLED)

import { classifyBreakFillState, buildAdFillRateHeatmap } from '../src/lib/adload.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// =======================================================================
// classifyBreakFillState — the three states, individually
// =======================================================================
{
  const decisions = [
    { requested_at: '2026-08-17T10:00:03.000Z', response_status: 'FILLED' },
    { requested_at: '2026-08-17T14:00:02.000Z', response_status: 'NO_FILL' },
  ];
  check('a decision landed within the break window AND was FILLED -> FILLED', classifyBreakFillState({ break_start: '2026-08-17T10:00:00.000Z', break_duration_s: 30 }, decisions) === 'FILLED');
  check('a decision landed within the break window but was NOT filled -> NOT_FILLED (a commercial gap, not technical)', classifyBreakFillState({ break_start: '2026-08-17T14:00:00.000Z', break_duration_s: 30 }, decisions) === 'NOT_FILLED');
  check('no decision at all within the break window -> NO_REQUEST (the player never even asked)', classifyBreakFillState({ break_start: '2026-08-17T18:00:00.000Z', break_duration_s: 30 }, decisions) === 'NO_REQUEST');
}

{
  // A decision outside the break's own duration must never match it,
  // even if it's the same DAY — this is the exact mistake almost made
  // while building this: a 5-minutes-later decision must NOT count as
  // "filled" for a 30-second break.
  const decisions = [{ requested_at: '2026-08-17T10:05:00.000Z', response_status: 'FILLED' }];
  check('a decision well outside the break\u2019s own [start, start+duration) window is never matched to it', classifyBreakFillState({ break_start: '2026-08-17T10:00:00.000Z', break_duration_s: 30 }, decisions) === 'NO_REQUEST');
}

{
  // Multiple decisions landing on the same break — ANY being FILLED is enough.
  const decisions = [
    { requested_at: '2026-08-17T10:00:01.000Z', response_status: 'NO_FILL' },
    { requested_at: '2026-08-17T10:00:05.000Z', response_status: 'FILLED' },
  ];
  check('multiple decisions on the same break -> FILLED if ANY of them was filled', classifyBreakFillState({ break_start: '2026-08-17T10:00:00.000Z', break_duration_s: 30 }, decisions) === 'FILLED');
}

{
  // A zero-duration break still gets a minimum window so an exact-timestamp match isn't excluded by a literally zero-width interval.
  const decisions = [{ requested_at: '2026-08-17T10:00:00.000Z', response_status: 'FILLED' }];
  check('a zero-duration break still matches a decision at its exact start timestamp (minimum 1ms window)', classifyBreakFillState({ break_start: '2026-08-17T10:00:00.000Z', break_duration_s: 0 }, decisions) === 'FILLED');
}

{
  check('a malformed break_start never throws, falls back to NO_REQUEST', classifyBreakFillState({ break_start: 'not-a-date', break_duration_s: 30 }, []) === 'NO_REQUEST');
  check('no decisions at all -> NO_REQUEST, no throw', classifyBreakFillState({ break_start: '2026-08-17T10:00:00.000Z', break_duration_s: 30 }, []) === 'NO_REQUEST');
  check('null decisions array -> NO_REQUEST, no throw', classifyBreakFillState({ break_start: '2026-08-17T10:00:00.000Z', break_duration_s: 30 }, null) === 'NO_REQUEST');
}

// =======================================================================
// buildAdFillRateHeatmap — the full 7x24 grid, aggregated per hour
// =======================================================================
{
  const decisions = [
    { requested_at: '2026-08-17T10:00:03.000Z', response_status: 'FILLED' },
    { requested_at: '2026-08-17T14:00:02.000Z', response_status: 'NO_FILL' },
  ];
  const breaks = [
    { break_start: '2026-08-17T10:00:00.000Z', break_duration_s: 30 }, // FILLED
    { break_start: '2026-08-17T10:15:00.000Z', break_duration_s: 30 }, // NO_REQUEST — same hour as the one above
    { break_start: '2026-08-17T14:00:00.000Z', break_duration_s: 30 }, // NOT_FILLED
    { break_start: '2026-08-17T18:00:00.000Z', break_duration_s: 30 }, // NO_REQUEST
  ];
  const weekStartMs = Date.parse('2026-08-17T00:00:00.000Z');
  const hm = buildAdFillRateHeatmap(breaks, decisions, weekStartMs);

  check('returns exactly 7 day labels', hm.days.length === 7);
  check('returns a 7x24 grid', hm.cells.length === 7 && hm.cells.every((row) => row.length === 24));

  const hour10 = hm.cells[0][10];
  check('two breaks in the same hour are aggregated together (1 filled, 1 no_request, 2 total)', hour10.filled === 1 && hour10.no_request === 1 && hour10.total_breaks === 2);
  check('fill_rate_pct for that hour is 50% (1 of 2 filled)', hour10.fill_rate_pct === 50);

  const hour14 = hm.cells[0][14];
  check('an hour with only a NOT_FILLED break shows 0% fill rate, distinct from no data at all', hour14.fill_rate_pct === 0 && hour14.not_filled === 1);

  check('an hour with no scheduled breaks at all is null, not a fabricated 0%', hm.cells[0][5] === null);
}

{
  check('empty break list -> every cell null, no throw', buildAdFillRateHeatmap([], [], Date.parse('2026-08-17T00:00:00.000Z')).cells.every((row) => row.every((c) => c === null)));
  check('null breaks -> no throw', buildAdFillRateHeatmap(null, [], Date.parse('2026-08-17T00:00:00.000Z')).cells.length === 7);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
