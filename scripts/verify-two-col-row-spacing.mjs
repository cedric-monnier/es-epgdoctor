import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const src = readFileSync('src/frontend/styles.js', 'utf8');

// --- Test 1: .two-col has an explicit margin-bottom matching .card's own 18px ---
{
  const match = src.match(/\.two-col\{[^}]*\}/);
  check('.two-col rule found', !!match);
  const rule = match ? match[0] : '';
  check('.two-col has margin-bottom:18px (was 0/absent — the exact bug reported: two-col rows touched directly while a two-col-to-standalone-card gap stayed 18px)', /margin-bottom:\s*18px/.test(rule));
}

// --- Test 2: .card's own standalone margin-bottom is still 18px, unchanged — the two must match for row spacing to be visually constant ---
{
  const match = src.match(/\.card\{[^}]*\}/);
  const rule = match ? match[0] : '';
  check('.card still has margin-bottom:18px (unchanged reference value)', /margin-bottom:\s*18px/.test(rule));
}

// --- Test 3: .two-col > .card still zeroes the inner cards' own margin — without this, stacking .two-col's OWN 18px with each inner .card's 18px would double the gap ---
{
  check('.two-col > .card still zeroes margin-bottom (avoids doubling with the new .two-col margin)', /\.two-col\s*>\s*\.card\{[^}]*margin-bottom:\s*0/.test(src));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
