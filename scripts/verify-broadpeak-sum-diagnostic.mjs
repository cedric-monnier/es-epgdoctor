// Vérifie : somme (et non écrasement) des points Broadpeak d'une même heure,
// et résumé de diagnostic par série.
import { buildSsaiHeatmap } from '../src/lib/ssai-heatmap.js';
import { summarizeBroadpeakResponse } from '../src/lib/broadpeak.js';
let fail = 0;
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const wk = Date.parse('2026-10-05T00:00:00Z');
const hm = buildSsaiHeatmap({
  insertionsChart: [{ key: '2026-10-05T10:00:00Z', value: 5 }, { key: '2026-10-05T10:00:00Z', value: 7 }],
  impressionsChart: [{ key: '2026-10-05T10:00:00Z', value: 3 }, { key: '2026-10-05T10:30:00Z', value: 4 }, { key: '2026-10-05T11:00:00Z', value: 0 }],
}, wk);
ok(hm.insertions[0][10] === 12, 'clés en double sommées (12)');
ok(hm.impressions[0][10] === 7, 'sous-heure sommée dans la case (7)');
ok(hm.impressions[0][11] === 0 && hm.impressions[0][12] === null, '0 réel conservé, absence = null');
const s = summarizeBroadpeakResponse({ adImpressionsChart: [{ key: 'a', value: 2 }, { key: 'a', value: 3 }, { key: 'b', value: 0 }], egress: 5, other: { x: 1 } });
const c = s.charts.adImpressionsChart;
ok(c.points === 3 && c.sum === 5 && c.nonzero === 2 && c.duplicate_keys === 1, 'résumé : points/somme/non nuls/doublons');
ok(s.scalars.egress === 5 && /x/.test(s.scalars.other), 'résumé : scalaires');
ok(summarizeBroadpeakResponse(null) === null, 'résumé : null');
process.exit(fail ? 1 : 0);
