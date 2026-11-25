// 1.10.48 — resolveOverlapsByRecency : tolérance sur les micro-chevauchements (ProdifTV : 1 s entre programmes
// consécutifs d'un même relevé). Un programme réel n'est plus écarté parce que son voisin le touche d'une seconde ;
// les vrais doublons (recouvrement de minutes) restent résolus par fraîcheur ; tolérance 0 = comportement historique.
import { resolveOverlapsByRecency, configureOverlapTolerance, DEFAULT_OVERLAP_TOLERANCE_MS } from '../src/models/programs.js';

let failures = 0;
function check(label, cond) { console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label); if (!cond) failures++; }
const iso = (ms) => new Date(ms).toISOString();
const T0 = Date.parse('2026-11-03T22:00:00Z');
const row = (id, startS, endS, checkedAt = '2026-11-04T04:02:00.000Z', extra = {}) => ({ id, checked_at: checkedAt, start_at: iso(T0 + startS * 1000), end_at: iso(T0 + endS * 1000), title: 'P' + id, ...extra });

// Référence : l'ancienne boucle stricte, recopiée.
function legacy(rows) {
  const ordered = rows.map((r, i) => ({ r, i })).sort((a, b) => a.r.checked_at !== b.r.checked_at ? (a.r.checked_at > b.r.checked_at ? -1 : 1) : (a.r.id !== b.r.id ? (a.r.id > b.r.id ? -1 : 1) : a.i - b.i)).map((x) => x.r);
  const winners = [];
  for (const r of ordered) if (!winners.some((w) => r.start_at < w.end_at && w.start_at < r.end_at)) winners.push(r);
  return winners;
}
const ids = (rs) => rs.map((r) => r.id).sort((a, b) => a - b).join(',');

check('tolérance par défaut = 10 s', DEFAULT_OVERLAP_TOLERANCE_MS === 10000);

// 1. Chaîne ProdifTV : 12 programmes d'un même relevé, chacun chevauche le suivant de 1 s.
const chain = []; let t = 0;
for (let i = 1; i <= 12; i++) { const dur = 120 + i * 17; chain.push(row(i, t - (i > 1 ? 1 : 0), t + dur)); t += dur; }
check('contrôle : l\'ancienne règle stricte en écarte la moitié', legacy(chain).length <= 7);
check('micro-chevauchements de 1 s : les 12 programmes sont conservés', resolveOverlapsByRecency(chain, 10000).length === 12);
check('tolérance 0 : comportement strict historique (identique)', ids(resolveOverlapsByRecency(chain, 0)) === ids(legacy(chain)));

// 2. Vrai doublon : relevé plus récent, même créneau décalé de 5 min -> le plus récent gagne.
const dup = [row(1, 0, 1800, '2026-11-03T04:00:00.000Z'), row(2, 300, 2100, '2026-11-04T04:00:00.000Z')];
check('vrai doublon (recouvrement 25 min) : le plus récent seul', ids(resolveOverlapsByRecency(dup, 10000)) === '2');

// 3. Jingle de 6 s entièrement couvert par un programme plus récent : toujours un doublon.
const jingle = [row(1, 100, 106, '2026-11-03T04:00:00.000Z'), row(2, 0, 600, '2026-11-04T04:00:00.000Z')];
check('programme de 6 s entièrement couvert : écarté (recouvrement > moitié de sa durée)', ids(resolveOverlapsByRecency(jingle, 10000)) === '2');

// 4. Recouvrement de 30 s (> tolérance) : concurrent.
const mid = [row(1, 0, 600, '2026-11-03T04:00:00.000Z'), row(2, 570, 1200, '2026-11-04T04:00:00.000Z')];
check('recouvrement de 30 s (> 10 s) : le plus récent gagne', ids(resolveOverlapsByRecency(mid, 10000)) === '2');

// 5. Ligne anormale (fin avant début, fin de flux corrompue) : ne désactive pas la tolérance pour les autres.
const withBad = [...chain, row(99, 5000, 4000, '2026-11-02T04:00:00.000Z')];
const outBad = resolveOverlapsByRecency(withBad, 10000);
check('ligne à durée négative isolée : les 12 programmes sains restent tous conservés', chain.every((c) => outBad.includes(c)));
check('ligne à durée négative isolée : elle-même traitée comme avant (conservée si aucun gagnant ne la contient)', outBad.some((r) => r.id === 99));

// 6. Équivalence avec l'historique quand il n'existe aucun micro-chevauchement (recouvrements de minutes entières).
let seed = 20261121; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
let diffs = 0;
for (let n = 0; n < 200; n++) {
  const rows = []; let id = 1;
  for (let c = 0; c < 5; c++) { let cur = 0; for (let i = 0; i < 30; i++) { const dur = (3 + Math.floor(rnd() * 40)) * 60; const jit = Math.floor((rnd() - 0.5) * 16) * 60; rows.push(row(id++, cur + jit, cur + jit + dur, iso(Date.parse('2026-11-01T04:00:00Z') + c * 86400000))); cur += dur; } }
  if (ids(resolveOverlapsByRecency(rows, 10000)) !== ids(legacy(rows))) diffs++;
}
check('200 grilles aléatoires sans micro-chevauchement : résultat identique à l\'historique', diffs === 0);

// 7. Configuration par variable d'environnement.
configureOverlapTolerance({ OVERLAP_TOLERANCE_MS: '0' });
check('OVERLAP_TOLERANCE_MS=0 : retour au comportement strict', ids(resolveOverlapsByRecency(chain)) === ids(legacy(chain)));
configureOverlapTolerance({});
check('variable absente : tolérance par défaut', resolveOverlapsByRecency(chain).length === 12);
configureOverlapTolerance({ OVERLAP_TOLERANCE_MS: 'abc' });
check('valeur invalide : tolérance par défaut', resolveOverlapsByRecency(chain).length === 12);

if (failures) { console.log(failures + ' check(s) FAILED.'); process.exit(1); }
console.log('All checks passed.');
