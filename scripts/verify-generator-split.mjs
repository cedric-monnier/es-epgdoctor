// 1.10.85 — le générateur est découpé (scripts/client-src/<module>.mjs) ; ce test garantit
// que les modules src/frontend/client/*.js committés sont exactement ceux que produit le générateur
// (plus aucune modification à la main, sortie identique à l'ancien générateur monolithique).
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { MODULES, generate, loadModule } from './generate-frontend-modules.mjs';

let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
const out = mkdtempSync(join(tmpdir(), 'gen-split-'));
const log = console.log; console.log = () => {};
await generate(out);
console.log = log;

ck('13 modules assemblés', MODULES.length === 13);
for (const name of MODULES) {
  const m = await loadModule(name);
  const committed = join('src/frontend/client', m.file);
  ck(name + ' : fichier committé présent', existsSync(committed));
  ck(name + ' : sortie du générateur identique au fichier committé', readFileSync(join(out, m.file), 'utf8') === readFileSync(committed, 'utf8'));
  const back = await import(pathToFileURL(join(out, m.file)).href);
  ck(name + ' : le module généré se recharge et restitue exactement la source', back[m.exportName] === m.source);
  ck(name + ' : en-tête « Generated via scripts/generate-frontend-modules.mjs »', m.header.includes('Generated via scripts/generate-frontend-modules.mjs'));
}
const srcFiles = readdirSync('scripts/client-src').filter((x) => x.endsWith('.mjs')).map((x) => x.replace(/\.mjs$/, '')).sort();
ck('un fichier source par module, ni plus ni moins', JSON.stringify(srcFiles) === JSON.stringify([...MODULES].sort()));
ck('le générateur reste petit (assemblage seul, < 80 lignes)', readFileSync('scripts/generate-frontend-modules.mjs', 'utf8').split('\n').length < 80);
if (f) { console.log(f + ' échec(s)'); process.exit(1); }
console.log('Tous les contrôles passent.');
