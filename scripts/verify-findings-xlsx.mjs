// 1.10.69 — export Excel des constats (xlsx réel, construit côté navigateur).
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { ISSUES_TABLE_JS } from '../src/frontend/client/issues-table.js';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
let chromium = null; try { ({ chromium } = await import('playwright')); } catch { try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch {} }
if (!chromium) { console.log('SKIP Playwright'); process.exit(0); }
const b = await chromium.launch(); const p = await b.newPage();
await p.route('http://app.test/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
await p.goto('http://app.test/');
const issues = [
  { severity: 'error', code: 'ZERO_DURATION', message: '"Émission & <test>" : duration=0 alors que l\'écart start/end vaut 4020s.', params: { title: 'Émission & <test>', seconds: 4020 }, program_index: 4, program_title: 'Émission & <test>' },
  { severity: 'warning', code: 'MISSING_IMAGE', message: 'x', params: {} },
];
const b64 = await p.evaluate(async ({ utils, i18n, tbl, issues }) => {
  const s = document.createElement('script'); s.textContent = utils + '\n' + i18n; document.body.appendChild(s);
  const s1 = document.createElement('script'); s1.textContent = tbl; document.body.appendChild(s1);
  const s2 = document.createElement('script'); s2.textContent = 'window.__h = { setLocale, setIssues: (i) => { issuesAll = i; }, findingsRows, buildXlsxBlob };'; document.body.appendChild(s2);
  window.__h.setLocale('en'); window.__h.setIssues(issues);
  const rows = window.__h.findingsRows();
  const blob = window.__h.buildXlsxBlob('Detailed findings', rows, [12, 26, 90, 40, 12, 60]);
  const buf = new Uint8Array(await blob.arrayBuffer()); let bin = ''; for (const c of buf) bin += String.fromCharCode(c);
  return { b64: btoa(bin), header: rows[0] };
}, { utils: UTILS_JS, i18n: I18N_JS, tbl: ISSUES_TABLE_JS, issues });
ck('en-têtes en anglais', b64.header[0] === 'Severity' && b64.header[2] === 'Finding');
const file = '/tmp/findings-test.xlsx'; writeFileSync(file, Buffer.from(b64.b64, 'base64'));
let out = '';
try { out = execFileSync('python3', ['-c', `
import zipfile,sys
z=zipfile.ZipFile('${file}'); assert z.testzip() is None
print(len(z.namelist()))
try:
    import openpyxl
    ws=openpyxl.load_workbook('${file}').active
    print(ws.max_row, ws['C2'].value, ws['E2'].value, ws['A2'].value)
except ImportError: print('noopenpyxl')
`]).toString(); } catch (e) { out = 'ERR ' + e.message; }
console.log(out);
ck('zip valide (CRC) avec 6 fichiers', /^6/.test(out));
if (/noopenpyxl/.test(out)) console.log('SKIP openpyxl'); else ck('lecture openpyxl : 3 lignes, texte échappé, n° de programme', /^6\n3 /.test(out) && out.includes('Émission & <test>') && out.includes(' 5 '));
await b.close();
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
