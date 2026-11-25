// 1.10.70 — cartes visuelles de programmes dans DNA : Format & rythme (plus courts / plus longs) et Rotation (reviennent le plus vite).
import { buildDna } from '../src/lib/dna.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
const H = 3600000, t0 = Date.parse('2026-08-21T00:00:00Z');
const mk = (title, startH, mins, img) => ({ title, start: new Date(t0 + startH * H).toISOString(), end: new Date(t0 + startH * H + mins * 60000).toISOString(), duration_seconds: mins * 60, image_url: img, category: ['News'], description: '', subtitle: '', language: 'en', rating: null, id_scheme: 'none' });
const programs = [mk('Flash', 0, 5, 'http://i/f.jpg'), mk('Flash', 6, 5, 'http://i/f.jpg'), mk('Flash', 12, 5, 'http://i/f.jpg'), mk('Docu', 1, 90, 'http://i/d.jpg'), mk('Docu', 49, 90, 'http://i/d.jpg'), mk('Solo', 3, 30, null), mk('Mag', 4, 45, null), mk('Mag', 30, 45, null)];
const dna = buildDna({ programs, source: {} });
ck('rotation_leaders : le titre le plus rapide en tête (6 h), avec image', dna.rotation_leaders[0].title === 'Flash' && dna.rotation_leaders[0].median_interval_hours === 6 && dna.rotation_leaders[0].image_url === 'http://i/f.jpg');
ck('rotation_leaders : un titre diffusé une seule fois est exclu', !dna.rotation_leaders.some((x) => x.title === 'Solo'));
ck('format_extremes : plus court = Flash (5 min), plus long = Docu (90 min)', dna.format_extremes.shortest[0].title === 'Flash' && dna.format_extremes.longest[0].title === 'Docu' && dna.format_extremes.longest[0].duration_minutes === 90);
let chromium = null; try { ({ chromium } = await import('playwright')); } catch { try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch {} }
if (!chromium) console.log('SKIP Playwright'); else {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.route('http://app.test/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await p.goto('http://app.test/');
  const out = await p.evaluate(({ utils, i18n, dv, dna }) => {
    const s = document.createElement('script'); s.textContent = utils + '\n' + i18n; document.body.appendChild(s);
    const s1 = document.createElement('script'); s1.textContent = dv; document.body.appendChild(s1);
    const s2 = document.createElement('script'); s2.textContent = 'window.__h = { dnaProgramCards, setLocale };'; document.body.appendChild(s2);
    window.__h.setLocale('en');
    return { html: window.__h.dnaProgramCards(dna.rotation_leaders, (it) => it.count + 'x'), label: t('dna_cards_fastest_rotation'), lfr: (window.__h.setLocale('fr'), t('dna_cards_shortest')) };
  }, { utils: UTILS_JS, i18n: I18N_JS, dv: DNA_VIEW_JS, dna });
  ck('cartes rendues : visuel, titre, badge', /dna-pcard-img/.test(out.html) && /<img src="http:\/\/i\/f\.jpg"/.test(out.html) && /Flash/.test(out.html) && /dna-pcard-badge/.test(out.html));
  ck('libellés FR/EN', /Come back on air/.test(out.label) && out.lfr === 'Formats les plus courts');
  await b.close();
}
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
