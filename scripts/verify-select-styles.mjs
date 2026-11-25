// 1.10.64 — socle de style unique pour tous les <select> (Cédric, 2026-11-23).
import { STYLES } from '../src/frontend/styles.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
ck('règle globale : plus d’apparence native, chevron, bord arrondi, focus doré', /select:not\(\.locale-select\):not\(\[multiple\]\)\{[^}]*appearance:none[^}]*background-image:url[^}]*border-radius:8px/.test(STYLES) && /select:not\(\.locale-select\):not\(\[multiple\]\):focus\{[^}]*var\(--gold\)/.test(STYLES));
ck('chevron adapté au thème sombre et état désactivé', /\[data-theme="dark"\] select:not/.test(STYLES) && /:disabled\)?\{[^}]*opacity/.test(STYLES));
let chromium = null; try { ({ chromium } = await import('playwright')); } catch { try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch {} }
if (!chromium) console.log('SKIP Playwright'); else {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.route('http://app.test/**', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><style>${STYLES}</style></head><body><div class="filter-row"><select id="a"><option>x</option></select></div><div class="page-size"><select id="b"><option>10</option></select></div><div class="field"><select id="c"><option>x</option></select></div><select class="locale-select" id="d"><option>FR</option></select></body></html>` }));
  await p.goto('http://app.test/');
  const st = await p.evaluate(() => Object.fromEntries(['a', 'b', 'c', 'd'].map((i) => { const c = getComputedStyle(document.getElementById(i)); return [i, { app: c.appearance, img: c.backgroundImage !== 'none', radius: c.borderTopLeftRadius }]; })));
  ck('select de filtre, de pagination et de champ : même socle (sans apparence native, avec chevron, bord arrondi)', ['a', 'b', 'c'].every((i) => st[i].app === 'none' && st[i].img && st[i].radius === '8px'));
  ck('le sélecteur de langue garde son style propre (pilule marine)', st.d.radius === '16px');
  await b.close();
}
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
