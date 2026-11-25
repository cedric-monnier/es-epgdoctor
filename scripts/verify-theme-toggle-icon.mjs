// THEME_JS (client/theme.js) — a single icon, synced to the real
// current theme, both at load and after every click. Cédric,
// 2026-08-25: "dans le header, le bouton de mode sombre a '☾ / ☀'
// garde une seule icone, qui cycle suivant le mode seelctionné."

import { UTILS_JS } from '../src/frontend/client/utils.js';
import { THEME_JS } from '../src/frontend/client/theme.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeEl(id) {
  return { id, textContent: '', listeners: {}, addEventListener(evt, fn) { this.listeners[evt] = fn; } };
}

function buildEnv(initialTheme) {
  const elements = { themeToggle: makeFakeEl('themeToggle') };
  const store = {};
  const fakeDocumentElement = {
    _theme: initialTheme,
    getAttribute: (name) => (name === 'data-theme' ? fakeDocumentElement._theme : null),
    setAttribute: (name, value) => { if (name === 'data-theme') fakeDocumentElement._theme = value; },
  };
  const fakeDocument = { getElementById: (id) => elements[id], documentElement: fakeDocumentElement };
  const fakeLocalStorage = { setItem: (k, v) => { store[k] = v; }, getItem: (k) => store[k] };

  const combined = UTILS_JS + '\n' + THEME_JS + '\nmodule.exports = {};';
  const fn = new Function('module', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeLocalStorage);
  return { elements, fakeDocumentElement, store };
}

// =======================================================================
// A single icon, not both at once, matching the real current theme
// =======================================================================
{
  const { elements } = buildEnv('light');
  check('while light is active, the button shows a single sun glyph, never "☾ / ☀" both at once', elements.themeToggle.textContent === '\u2600');
}

{
  const { elements } = buildEnv('dark');
  check('while dark is active, the button shows a single moon glyph', elements.themeToggle.textContent === '\u263e');
}

{
  // No data-theme set at all (e.g. the pre-paint script somehow
  // didn't run) — must still show something sane, never blank or a
  // literal "null"/"undefined".
  const { elements } = buildEnv(null);
  check('with no theme set at all, the icon still falls back to a real, sane glyph, never blank', elements.themeToggle.textContent === '\u2600');
}

// =======================================================================
// The icon actually flips on click, cycling with the real theme —
// not left static after the first render
// =======================================================================
{
  const { elements, fakeDocumentElement, store } = buildEnv('light');
  check('starts on the sun glyph (light)', elements.themeToggle.textContent === '\u2600');

  elements.themeToggle.listeners.click();
  check('a real click actually flips data-theme to dark', fakeDocumentElement._theme === 'dark');
  check('the icon updates to the moon glyph immediately after the click, not left stale', elements.themeToggle.textContent === '\u263e');
  check('the real choice is genuinely persisted to localStorage under the shared Europa Specials key', store.es_shoppable_theme === 'dark');

  elements.themeToggle.listeners.click();
  check('a second click cycles back to light', fakeDocumentElement._theme === 'light');
  check('the icon cycles back to the sun glyph', elements.themeToggle.textContent === '\u2600');
  check('localStorage reflects the real current choice, not the first one ever made', store.es_shoppable_theme === 'light');
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
