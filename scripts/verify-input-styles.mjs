// 1.10.76 — tout <input>/<textarea> de l'UI porte le style commun (Cédric, 2026-11-24 : « encore un input sans style »).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { STYLES } from '../src/frontend/styles.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
const walk = (d) => readdirSync(d).flatMap((n) => { const p = d + '/' + n; return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = [...walk('src/frontend'), 'scripts/generate-frontend-modules.mjs'].filter((p) => p.endsWith('.js') || p.endsWith('.mjs'));
const types = new Set();
for (const p of files) for (const m of readFileSync(p, 'utf8').matchAll(/<input[^>]*?type=\\?["']?([a-z-]+)/g)) types.add(m[1]);
const NO_BOX = ['checkbox', 'radio', 'file', 'hidden', 'button', 'submit', 'range', 'color'];
const styled = (t) => new RegExp('input\\[type=' + t + '\\]\\s*[,{]').test(STYLES);
console.log('types trouvés :', [...types].join(', '));
for (const t of types) if (!NO_BOX.includes(t)) ck('input type=' + t + ' a une règle de style commune', styled(t));
ck('textarea couvert', /textarea\s*[,{]/.test(STYLES));
let chromium = null; try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch {}
if (chromium) {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.setContent(`<style>${STYLES}</style><input type="number" id="n" style="width:64px"><input type="text" id="t">`);
  const r = await p.evaluate(() => { const c = getComputedStyle(document.getElementById('n')); return [c.borderTopLeftRadius, c.fontFamily.includes('Outfit')]; });
  ck('input number : bord arrondi 6px + police Outfit', r[0] === '6px' && r[1]);
  await b.close();
}
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
