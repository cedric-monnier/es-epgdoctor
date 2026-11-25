// Regression test for client/dna-view.js's renderDna(), exercised via
// real execution against real computed DNA data — not just eyeballed.

import { readFileSync } from 'fs';
import { normalize } from '../src/lib/normalizer.js';
import { buildDna } from '../src/lib/dna.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';

// doctor-run.js defines stat()/kpiCard() — dna-view.js relies on them
// via hoisting in the real concatenated page, so provide matching
// stubs here.
const statStub = `
function stat(num, lbl) {
  return '<div class="stat"><div class="num">' + esc(num) + '</div><div class="lbl">' + esc(lbl) + '</div></div>';
}
function kpiCard(label, value, foot) {
  return '<div class="kpi-card"><div class="kpi-label">' + esc(label) + '</div><div class="kpi-value">' + esc(value) + '</div>' + (foot ? '<div class="kpi-foot">' + esc(foot) + '</div>' : '') + '</div>';
}
`;

const combined = UTILS_JS + '\n' + I18N_JS + '\n' + statStub + '\n' + DNA_VIEW_JS +
  '\nmodule.exports = { renderDna };';
const fn = new Function('module', 'window', 'document', 'localStorage', combined);
const mod = { exports: {} };
const fakeDocument = { querySelectorAll: () => [] };
const fakeLocalStorage = { getItem: () => null, setItem() {} };
fn(mod, {}, fakeDocument, fakeLocalStorage);
const { renderDna } = mod.exports;

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const raw = readFileSync('fixtures/xmltv-multi-icon.xml', 'utf8');
const { pivot } = normalize(raw);
const dna = buildDna(pivot);
const html = renderDna(dna);

check('renders a card', html.includes('class="card"'));
check('renders category bar rows', (html.match(/dna-bar-row/g) || []).length > 0);
check('renders keyword tags', html.includes('dna-keywords'));
check('apostrophe in "Temps d\u2019antenne" (now in the Répartition thématique tooltip) survives intact', html.includes('Temps d\u2019antenne'));
check('no unescaped stray "<" leaking outside real tags', !/[^>]<[^a-zA-Z/!]/.test(html));
check('null dna renders nothing', renderDna(null) === '');

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
