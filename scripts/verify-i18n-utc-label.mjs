// 1.10.94 — en heure locale, les libellés « UTC » suivent le fuseau affiché.
// Bug : i18n.js est un gabarit JS entre backticks ; `\b` y devenait un
// caractère « retour arrière » et la regex /\bUTC\b/ ne correspondait jamais.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { I18N_JS } from '../src/frontend/client/i18n.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };

// 1) aucun module client ne doit contenir de caractère retour arrière (\b mal échappé dans un gabarit)
const dir = path.resolve('src/frontend/client');
let bad = [];
for (const file of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
  const m = await import(path.join(dir, file));
  for (const [k, v] of Object.entries(m)) if (typeof v === 'string' && v.includes('\b')) bad.push(file + ':' + k);
}
ck('aucun caractère retour arrière dans les modules client (' + (bad.join(', ') || 'ok') + ')', bad.length === 0);

// 2) comportement réel de t() en mode local / UTC
function load(local) {
  const ctx = vm.createContext({ localStorage: { getItem: () => null, setItem() {} }, tzIsLocal: () => local, tzLabel: () => 'CET', document: { documentElement: {}, querySelectorAll: () => [] }, window: {} });
  vm.runInContext(I18N_JS + '\nthis.__t = t; this.__set = setLocale;', ctx);
  return ctx;
}
const loc = load(true);
loc.__set && (() => { try { loc.__set('en'); } catch (e) { /* DOM absent : sans importance */ } })();
const hint = loc.__t('tl_frise_hint');
ck('mode local : « Times in UTC » devient « Times in CET »', /Times in CET/.test(hint) && !/\bUTC\b/.test(hint));
ck('mode local : tl_week_hint suit le fuseau', /CET/.test(loc.__t('tl_week_hint')) && !/\bUTC\b/.test(loc.__t('tl_week_hint')));
ck('mode local : le libellé du sélecteur reste « UTC »', loc.__t('clock_zone_utc') === 'UTC');
const utc = load(false);
try { utc.__set('en'); } catch (e) { /* ignore */ }
ck('mode UTC : le texte reste « Times in UTC »', /Times in UTC/.test(utc.__t('tl_frise_hint')));
if (f) { console.log(f + ' échec(s)'); process.exit(1); }
console.log('Tous les contrôles passent.');
