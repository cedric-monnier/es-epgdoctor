import { buildDna } from '../src/lib/dna.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function prog(o) {
  return { subtitle: null, image_url: null, duration_seconds: null, language: null, rating: null, episode: null, raw_index: 0, title: 'T', ...o };
}

function mkProgram(startMin, durMin, category, raw_index) {
  return prog({
    category: category ? [category] : [],
    raw_index,
    start: new Date(Date.UTC(2026, 7, 17, 0, 0, 0) + startMin * 60000).toISOString(),
    end: new Date(Date.UTC(2026, 7, 17, 0, 0, 0) + (startMin + durMin) * 60000).toISOString(),
  });
}

// --- Test 1: a channel with 3 long homogeneous blocks (Sports x4, News x3, Movies x4) ---
{
  const programs = [];
  let t = 0;
  for (const [cat, count, dur] of [['Sports', 4, 60], ['News', 3, 20], ['Movies', 4, 90]]) {
    for (let i = 0; i < count; i++) { programs.push(mkProgram(t, dur, cat, programs.length)); t += dur; }
  }
  const dna = buildDna({ programs });
  const sa = dna.schedule_architecture;
  check('exactly 3 blocks detected', sa.block_count === 3);
  check('average block length is 11/3 programs \u2248 3.7', sa.avg_block_length_programs === 3.7);
  check('longest block is Movies (4 programs, 360 minutes)', sa.longest_block.category === 'Movies' && sa.longest_block.program_count === 4 && sa.longest_block.minutes === 360);
  check('alternation is LOW (20% \u2014 only 2 of 10 transitions cross a duration bucket)', sa.alternation_pct === 20);
}

// --- Test 2: a channel that alternates every single program (category AND duration both flip constantly) ---
{
  const programs = [];
  let t = 0;
  for (let i = 0; i < 12; i++) {
    const cat = i % 2 === 0 ? 'Sports' : 'News';
    const dur = i % 2 === 0 ? 60 : 10;
    programs.push(mkProgram(t, dur, cat, i));
    t += dur;
  }
  const dna = buildDna({ programs });
  const sa = dna.schedule_architecture;
  check('constant alternation: 12 blocks (every program is its own block)', sa.block_count === 12);
  check('average block length is exactly 1', sa.avg_block_length_programs === 1);
  check('alternation is at its MAXIMUM (100%)', sa.alternation_pct === 100);
}

// --- Test 3: guard — fewer than 5 timed programs returns null, not a misleading pattern from noise ---
{
  const programs = [mkProgram(0, 30, 'A', 0), mkProgram(30, 30, 'B', 1), mkProgram(60, 30, 'A', 2)];
  const dna = buildDna({ programs });
  check('only 3 timed programs -> schedule_architecture is null (not enough to say anything)', dna.schedule_architecture === null);
}
{
  const programs = Array.from({ length: 5 }, (_, i) => mkProgram(i * 30, 30, 'A', i));
  const dna = buildDna({ programs });
  check('exactly 5 timed programs (the minimum) -> schedule_architecture IS computed', dna.schedule_architecture !== null);
}

// --- Test 4: uncategorized programs form their own valid block, not silently dropped ---
{
  const programs = [
    ...Array.from({ length: 3 }, (_, i) => mkProgram(i * 30, 30, null, i)), // no category
    ...Array.from({ length: 3 }, (_, i) => mkProgram(90 + i * 30, 30, 'News', 3 + i)),
  ];
  const dna = buildDna({ programs });
  const sa = dna.schedule_architecture;
  check('2 blocks: one uncategorized run, one News run', sa.block_count === 2);
}

// --- Test 5: input order in the array does NOT matter — always re-sorted by actual start time ---
{
  const p0 = mkProgram(0, 30, 'A', 0);
  const p1 = mkProgram(30, 30, 'A', 1);
  const p2 = mkProgram(60, 30, 'B', 2);
  const p3 = mkProgram(90, 30, 'B', 3);
  const p4 = mkProgram(120, 30, 'A', 4);
  const inOrder = [p0, p1, p2, p3, p4];
  const shuffled = [p3, p0, p4, p1, p2];
  const dnaInOrder = buildDna({ programs: inOrder });
  const dnaShuffled = buildDna({ programs: shuffled });
  check('shuffling the INPUT ARRAY order does not change the result (re-sorted by actual start time internally)', JSON.stringify(dnaInOrder.schedule_architecture) === JSON.stringify(dnaShuffled.schedule_architecture));
}

// --- Test 6: zero-duration programs are skipped for alternation (would trivially always read "court"), but still counted toward blocks ---
{
  const programs = [
    mkProgram(0, 60, 'Sports', 0),
    prog({ category: ['Sports'], raw_index: 1, start: new Date(Date.UTC(2026, 7, 17, 1, 0, 0)).toISOString(), end: new Date(Date.UTC(2026, 7, 17, 1, 0, 0)).toISOString() }), // zero duration, same category
    mkProgram(60, 60, 'Sports', 2),
    mkProgram(120, 60, 'Sports', 3),
    mkProgram(180, 60, 'Sports', 4),
  ];
  const dna = buildDna({ programs });
  const sa = dna.schedule_architecture;
  check('zero-duration program still counted toward its block (1 block, all Sports)', sa.block_count === 1 && sa.avg_block_length_programs === 5);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
