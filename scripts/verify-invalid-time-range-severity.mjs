// 1.10.89 — fin ≤ début avec dates valides (bandeau/ticker permanent) = avertissement, plus une erreur ;
// la chaîne reste « valide ». Le reste des erreurs de plage ne change pas.
import { normalize } from '../src/lib/normalizer.js';
import { runDoctor } from '../src/lib/doctor.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
const xml = (progs) => '<?xml version="1.0"?><tv><channel id="c1"><display-name>C1</display-name></channel>' + progs.map(([a, b, t]) => `<programme start="${a}" stop="${b}" channel="c1"><title>${t}</title></programme>`).join('') + '</tv>';
const run = (progs) => { const { pivot, format, parseError } = normalize(xml(progs)); return runDoctor(pivot, format, parseError); };
const r = run([['20261127100000 +0000', '20261127110000 +0000', 'Film'], ['20261127110000 +0000', '20261127110000 +0000', 'Bandeau permanent']]);
const iss = r.issues.filter((i) => i.code === 'INVALID_TIME_RANGE');
ck('un INVALID_TIME_RANGE détecté', iss.length === 1);
ck('sévérité = warning', iss[0] && iss[0].severity === 'warning');
ck('la chaîne reste valide (aucune erreur)', r.valid === true);
const rule = (r.rule_engine || r.rules || []).find?.((x) => x.rule_id === 'invalid_ranges');
ck('règle invalid_ranges = warn', !rule || rule.status === 'warn');
const ok = run([['20261127100000 +0000', '20261127110000 +0000', 'Film']]);
ck('grille saine : aucun INVALID_TIME_RANGE', ok.issues.every((i) => i.code !== 'INVALID_TIME_RANGE'));
if (f) { console.log(f + ' échec(s)'); process.exit(1); }
console.log('Tous les contrôles passent.');
