// Verifies lib/ssai-heatmap.js's buildBreaksPerHourGrid + computeImpressionsPerBreak
// (A1 mockup, 2026-09-30) and the client rendering of the new metric.
import { buildSsaiHeatmap, buildBreaksPerHourGrid, computeImpressionsPerBreak } from '../src/lib/ssai-heatmap.js';
let failed = 0;
const check = (n, ok) => { console.log((ok ? '  ok   - ' : 'FAIL - ') + n); if (!ok) failed++; };
const W = Date.parse('2026-09-14T00:00:00Z'); // Monday
const at = (iso) => ({ break_start: iso });
const hm = buildSsaiHeatmap({
  insertionsChart: [{ key: '2026-09-14T10:00:00Z', value: 30 }, { key: '2026-09-15T10:00:00Z', value: 20 }, { key: '2026-09-14T11:00:00Z', value: 5 }],
  impressionsChart: [{ key: '2026-09-14T10:00:00Z', value: 24 }, { key: '2026-09-15T10:00:00Z', value: 16 }, { key: '2026-09-14T11:00:00Z', value: 5 }, { key: '2026-09-14T12:00:00Z', value: 9 }],
}, W);
const rows = [];
for (let i = 0; i < 12; i++) rows.push(at('2026-09-14T10:' + String(i * 5).padStart(2, '0') + ':00Z')); // 12 breaks Mon 10h
for (let i = 0; i < 4; i++) rows.push(at('2026-09-15T10:' + String(i * 15).padStart(2, '0') + ':00Z')); // 4 breaks Tue 10h
rows.push(at('2026-09-14T11:10:00Z')); // 1 break Mon 11h (impr 5)
rows.push(at('2026-09-22T10:00:00Z')); // outside the week
const g = buildBreaksPerHourGrid(rows, W);
check('counts breaks per cell (Mon 10h = 12, Tue 10h = 4)', g[0][10] === 12 && g[1][10] === 4 && g[0][11] === 1);
check('break outside the week ignored', g.flat().reduce((a, b) => a + b, 0) === 17);
check('no break in the week -> null (not zeros)', buildBreaksPerHourGrid([at('2026-10-01T10:00:00Z')], W) === null && buildBreaksPerHourGrid([], W) === null);
const pb = computeImpressionsPerBreak(hm, g);
check('cell ratio = impressions / breaks (Mon 10h: 24/12 = 2, Tue 10h: 16/4 = 4)', pb.grid[0][10] === 2 && pb.grid[1][10] === 4);
check('weighted hourly 10h = (24+16)/(12+4) = 2.5, not the mean of ratios (3)', pb.hourly[10] === 2.5);
check('hour with no break (Mon 12h has impressions 9, 0 breaks) -> null, never infinity', pb.grid[0][12] === null && pb.hourly[12] === null);
check('hour with no Broadpeak answer -> null', pb.grid[3][10] === null);
check('overall weighted = (24+16+5)/(12+4+1) = 2.65', pb.overall === 2.65);
check('null breaks grid -> null result', computeImpressionsPerBreak(hm, null) === null);
console.log(failed ? failed + ' check(s) FAILED.' : 'All checks passed.');
process.exit(failed ? 1 : 0);
