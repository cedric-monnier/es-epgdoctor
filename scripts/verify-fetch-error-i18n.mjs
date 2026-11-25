// 1.10.66 — erreur de récupération de la source traduite selon la langue de l'interface.
import { fetchWithLimits, fetchFailureBody } from '../src/routes/doctor.js';
import { readFileSync } from 'node:fs';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
globalThis.fetch = async () => new Response('', { status: 403, statusText: 'Forbidden' });
let err; try { await fetchWithLimits('http://49.233.55.102/xml?x=1'); } catch (e) { err = e; }
const body = fetchFailureBody(err);
ck('corps 502 : texte français conservé en repli', /^Échec de récupération de la source : La source a répondu 403/.test(body.error));
ck('corps 502 : code + paramètres stables', body.error_code === 'fetch_blocked_retried' && body.error_params.status === 403 && body.error_params.host === '49.233.55.102');
ck('erreur sans code (analyse) : pas de error_code', fetchFailureBody(new Error('x')).error_code === undefined);
// 1.10.77 — diagnostic : en-tête server + début du corps dans l'erreur
globalThis.fetch = async () => new Response('error code: 1003', { status: 403, statusText: 'Forbidden', headers: { server: 'cloudflare' } });
let err2; try { await fetchWithLimits('http://49.233.55.102/xml?x=1'); } catch (e) { err2 = e; }
const b2 = fetchFailureBody(err2);
ck('diagnostic : server + corps dans le message et les paramètres', /\[server=cloudflare — « error code: 1003 »\]/.test(b2.error) && /error code: 1003/.test(b2.error_params.detail));
// côté client
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { DOCTOR_RUN_JS } from '../src/frontend/client/doctor-run.js';
let chromium = null; try { ({ chromium } = await import('playwright')); } catch { try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch {} }
if (!chromium) console.log('SKIP Playwright'); else {
  const b = await chromium.launch(); const p = await b.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.route('http://app.test/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await p.goto('http://app.test/');
  const out = await p.evaluate(({ utils, i18n, run, body }) => {
    const s = document.createElement('script'); s.textContent = utils + '\n' + i18n + '\n' + run; document.body.appendChild(s);
    const s2 = document.createElement('script'); s2.textContent = 'window.__h = { serverErrorText, setLocale };'; document.body.appendChild(s2);
    const r = {};
    for (const loc of ['en', 'fr']) { window.__h.setLocale(loc); r[loc] = window.__h.serverErrorText(body, 'fallback'); }
    r.legacy = window.__h.serverErrorText({ error: 'Texte serveur' }, 'fallback');
    r.unknown = window.__h.serverErrorText({ error: 'X', error_code: 'fetch_nope' }, 'fallback');
    return r;
  }, { utils: UTILS_JS, i18n: I18N_JS, run: DOCTOR_RUN_JS, body });
  console.log(out.en); console.log(out.fr);
  ck('EN : message entièrement en anglais', /^Failed to fetch the source: The source responded 403 Forbidden\. The server 49\.233\.55\.102 refuses/.test(out.en) && !/Échec|répondu|serveur/.test(out.en));
  ck('EN : contient la solution (coller le contenu)', /paste its content/.test(out.en));
  ck('FR : message français complet', /^Échec de récupération de la source : La source a répondu 403 Forbidden\./.test(out.fr) && /colle son contenu/.test(out.fr) && !/\{/.test(out.fr));
  ck('repli : ancien corps sans code → texte du serveur ; code inconnu → texte du serveur', out.legacy === 'Texte serveur' && out.unknown === 'X');
  await b.close();
}
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
