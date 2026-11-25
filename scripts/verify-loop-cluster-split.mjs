// 1.10.49 — dedupeByProgramIdCluster : chaînes en boucle (Trailers…). Un relevé n'a qu'une ligne par grappe ;
// une grille répétée de même program_id ne s'enchaîne plus sur toute la fenêtre, donc le résultat d'un jour
// ne dépend plus de la fenêtre demandée. LOOP_CLUSTER_SPLIT=0 = comportement historique.
import { dedupeByProgramIdCluster, configureLoopClusterSplit } from '../src/models/programs.js';
let failures = 0;
const check = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) failures++; };
const MIN = 60000, H0 = Date.parse('2026-11-01T00:00:00Z');
let nextId = 1;
const row = (startMin, durMin, checkedAt, pid = 'LOOP') => ({ id: nextId++, program_id: pid, title: 'T', start_at: new Date(H0 + startMin * MIN).toISOString(), end_at: new Date(H0 + (startMin + durMin) * MIN).toISOString(), checked_at: checkedAt });
const sortRows = (rs) => rs.slice().sort((a, b) => a.program_id < b.program_id ? -1 : a.program_id > b.program_id ? 1 : Date.parse(a.start_at) - Date.parse(b.start_at));
const startsOf = (rs) => rs.map((r) => r.start_at).sort().join();
const A = '2026-11-02T04:00:00.000Z', B = '2026-11-04T04:00:00.000Z';

// Boucle de 27 min : relevé A couvre j0-j3, relevé B (plus récent) couvre j2-j5, même grille.
const all = [];
for (let m = 0; m < 3 * 1440; m += 27) all.push(row(m, 27, A));
for (let m = 2 * 1440; m < 5 * 1440; m += 27) all.push(row(m, 27, B));
const slotsA = all.filter((r) => r.checked_at === A), slotsB = all.filter((r) => r.checked_at === B);

configureLoopClusterSplit({});
const wide = dedupeByProgramIdCluster(sortRows(all));
const day0 = dedupeByProgramIdCluster(sortRows(all.filter((r) => Date.parse(r.end_at) > H0 && Date.parse(r.start_at) < H0 + 1440 * MIN)));
const inDay0 = (r) => Date.parse(r.start_at) >= H0 && Date.parse(r.start_at) < H0 + 1440 * MIN;
check('jour 0 (seul relevé A) : toutes ses diffusions présentes en vue large', startsOf(wide.filter(inDay0)) === startsOf(slotsA.filter(inDay0)));
check('vue jour = extrait de la vue large pour le jour 0', startsOf(day0.filter(inDay0)) === startsOf(wide.filter(inDay0)));
const inDay4 = (r) => Date.parse(r.start_at) >= H0 + 4 * 1440 * MIN && Date.parse(r.start_at) < H0 + 5 * 1440 * MIN;
check('jour 4 (seul relevé B) : toutes ses diffusions présentes', startsOf(wide.filter(inDay4)) === startsOf(slotsB.filter(inDay4)));
const inDay2 = (r) => Date.parse(r.start_at) >= H0 + 2 * 1440 * MIN && Date.parse(r.start_at) < H0 + 3 * 1440 * MIN;
check('jour 2 (relevés A et B) : on garde le relevé le plus récent', wide.filter(inDay2).every((r) => r.checked_at === B) && wide.filter(inDay2).length === slotsB.filter(inDay2).length);
check('aucune ligne en double sur un même créneau exact', new Set(wide.map((r) => r.start_at + r.end_at)).size === wide.length);

configureLoopClusterSplit({ LOOP_CLUSTER_SPLIT: '0' });
const legacyWide = dedupeByProgramIdCluster(sortRows(all));
check('LOOP_CLUSTER_SPLIT=0 : ancien comportement (la chaîne efface les jours du relevé ancien)', legacyWide.filter(inDay0).length === 0);
configureLoopClusterSplit({});

// Programme normal (une ligne par relevé) : résultat identique avec ou sans l'interrupteur.
let seed = 11, rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296, diffs = 0;
for (let n = 0; n < 200; n++) {
  const rs = [];
  for (let p = 0; p < 6; p++) for (let c = 0; c < 4; c++) { const base = Math.floor(rnd() * 5000); if (rnd() < 0.8) rs.push(row(base + Math.floor((rnd() - 0.5) * 40), 30, `2026-11-0${c + 1}T04:00:00.000Z`, 'P' + p)); }
  configureLoopClusterSplit({}); const on = dedupeByProgramIdCluster(sortRows(rs));
  configureLoopClusterSplit({ LOOP_CLUSTER_SPLIT: '0' }); const off = dedupeByProgramIdCluster(sortRows(rs));
  if (startsOf(on) !== startsOf(off) || on.length !== off.length) diffs++;
}
configureLoopClusterSplit({});
check('200 jeux sans doublon dans un relevé : identique à l\'historique', diffs === 0);

// Rediffusion rapprochée dans UN relevé (2026-10-08) : les deux diffusions restent.
const two = [row(0, 30, A, 'R'), row(60, 30, A, 'R')];
check('deux diffusions du même relevé conservées', dedupeByProgramIdCluster(sortRows(two)).length === 2);
// Correction d'horaire (même program_id, relevés différents, décalage de 5 min) : une seule gagnante, la plus récente.
const fix = [row(0, 30, A, 'F'), row(5, 30, B, 'F')];
const fixOut = dedupeByProgramIdCluster(sortRows(fix));
check('correction d\'horaire : seul le relevé le plus récent', fixOut.length === 1 && fixOut[0].checked_at === B);
configureLoopClusterSplit({ LOOP_CLUSTER_SPLIT: 'abc' });
check('valeur quelconque : actif par défaut', dedupeByProgramIdCluster(sortRows(all)).filter(inDay0).length > 0);
configureLoopClusterSplit({});
if (failures) { console.log(failures + ' check(s) FAILED.'); process.exit(1); }
console.log('All checks passed.');
