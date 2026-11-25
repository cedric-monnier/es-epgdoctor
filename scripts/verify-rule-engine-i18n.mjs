// 1.10.63 — « Quality rule engine » et « Detailed findings » traduits FR/EN (Cédric, 2026-11-23 : « il manque énormément de traduction en anglais »).
import { runDoctor } from '../src/lib/doctor.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { DOCTOR_RUN_JS } from '../src/frontend/client/doctor-run.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
const pr = (o) => ({ raw_index: 0, title: 'T', description: '', category: [], image_url: null, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', duration_seconds: 0, id_scheme: 'none', rating: null, production_date: null, image_width: null, image_height: null, ...o });
const report = runDoctor({ source: { channel_id: 'c', channel_name: 'C', provider: 'P' }, programs: [
  pr({ raw_index: 0, title: 'Show A' }),
  pr({ raw_index: 1, title: 'Show B', start: '2026-08-21T10:25:00.000Z', end: '2026-08-21T11:00:00.000Z' }),
  pr({ raw_index: 2, title: 'Show C', start: '2026-08-21T12:00:00.000Z', end: '2026-08-21T12:30:00.000Z', duration_seconds: 99 }),
] }, 'xmltv', null);
ck('doctor.js fournit des identifiants stables sur chaque règle', report.rule_engine.every((r) => r.rule_id && r.observed_id && r.observed_params && (r.action ? r.action_id : r.action_id === null)));
ck('les textes français du serveur restent inchangés (repli)', report.rule_engine[0].rule === 'Validité XML/JSON' && report.rule_engine[1].rule === 'Continuité de la grille');
ck('chaque constat a ses paramètres (compte, titres, secondes…)', report.issues.filter((i) => ['OVERLAP', 'GAP', 'ZERO_DURATION', 'EMPTY_DESCRIPTIONS', 'DURATION_FIELD_UNRELIABLE'].includes(i.code)).every((i) => i.params && Object.keys(i.params).length));
let chromium = null; try { ({ chromium } = await import('playwright')); } catch { try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch {} }
if (!chromium) console.log('SKIP Playwright'); else {
  const b = await chromium.launch(); const p = await b.newPage(); const errs = []; p.on('pageerror', (e) => { errs.push(String(e)); });
  await p.route('http://app.test/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await p.goto('http://app.test/');
  p.on('console', (m) => console.log('CONSOLE', m.text()));
  const out = await p.evaluate(({ utils, i18n, run, report }) => {
    const s = document.createElement('script');
    s.textContent = utils + '\n' + i18n + '\n' + run;
    document.body.appendChild(s);
    const s2 = document.createElement('script'); s2.textContent = 'window.__h = { ruleEngineTable, issueMessage, issueAction, setLocale };'; document.body.appendChild(s2);
    const res = {}; if (!window.__h) return { err: 'noh' };
    for (const loc of ['en', 'fr']) {
      window.__h.setLocale(loc);
      const div = document.createElement('div'); div.innerHTML = window.__h.ruleEngineTable(report.rule_engine);
      res[loc] = { table: div.innerText, issues: report.issues.map((i) => window.__h.issueMessage(i) + ' || ' + (window.__h.issueAction(i) || '')).join('\n') };
    }
    return res;
  }, { utils: UTILS_JS, i18n: I18N_JS, run: DOCTOR_RUN_JS, report });
  const en = out.en.table + '\n' + out.en.issues, fr = out.fr.table + '\n' + out.fr.issues;
  ck('EN : plus aucun mot français dans le tableau des règles', !/Validité|Continuité|Identité|Cohérence|manquant|Bien formé|chevauchement|Enrichir|Calculer|Vérifier|exploitable/i.test(out.en.table));
  ck('EN : intitulés, valeurs observées et actions traduits', /Schedule continuity/.test(out.en.table) && /Duration consistency/.test(out.en.table) && /overlap\(s\)/.test(out.en.table) && /usable identifier/.test(out.en.table) && /Compute the duration from start\/end/.test(out.en.table) && /Enrich the source if the image is needed for display/.test(out.en.table));
  ck('EN : constats détaillés traduits avec leurs valeurs (titres, secondes, comptes)', /Overlap between “Show A” and “Show B” \(300s\)/.test(out.en.issues) && /min gap between “Show B” and “Show C”/.test(out.en.issues) && /3\/3 programs \(100%\) without a usable description/.test(out.en.issues) && !/Chevauchement|Trou de|sans description/.test(out.en.issues));
  ck('FR : rendu identique au texte français du serveur', /Continuité de la grille/.test(out.fr.table) && /chevauchement\(s\)/.test(out.fr.table) && /Chevauchement entre « Show A » et « Show B » \(300s\)/.test(out.fr.issues));
  ck('aucune erreur de page (hors montage du DOM de test)', errs.every((e) => /addEventListener/.test(e))); await b.close();
}
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
