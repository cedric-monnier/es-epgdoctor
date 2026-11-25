// showConfirmModal (client/utils.js) - a real modal dialog replacing
// the browser's native confirm() for destructive actions (Cedric's
// explicit request: no icon-only button, a clear-text button, and a
// proper confirmation modal). Written generically so future
// destructive actions can reuse it, not just the Ad Load delete
// button that first needed it - this file tests the function in
// isolation, independent of any one call site.

import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' - ' + label);
  if (!cond) failures++;
}

// A minimal but real-enough fake DOM: real element creation,
// real appendChild/remove, real event listener storage, so the
// modal's actual DOM manipulation is genuinely exercised rather than
// just assumed.
function makeFakeDocument() {
  const listeners = { keydown: [] };
  const body = {
    children: [],
    appendChild(el) { body.children.push(el); },
  };

  function makeElement() {
    const el = {
      className: '',
      innerHTML: '',
      _listeners: {},
      addEventListener(evt, fn) {
        el._listeners[evt] = el._listeners[evt] || [];
        el._listeners[evt].push(fn);
      },
      remove() {
        body.children = body.children.filter((c) => c !== el);
      },
      focus() {}, // real DOM elements have this; the fake just needs to not throw
      // A tiny querySelector supporting only '#id' lookups against
      // elements parsed out of innerHTML by id attribute - enough for
      // showConfirmModal's own two lookups (#modalCancelBtn, #modalConfirmBtn),
      // not a general HTML parser.
      querySelector(sel) {
        const id = sel.replace('#', '');
        if (!el._children) {
          el._children = {};
          const idMatches = [...el.innerHTML.matchAll(/id="([^"]+)"/g)];
          for (const [, matchedId] of idMatches) {
            el._children[matchedId] = makeElement();
          }
        }
        return el._children[id];
      },
    };
    return el;
  }

  return {
    body,
    createElement: () => makeElement(),
    querySelectorAll: () => [],
    addEventListener(evt, fn) { listeners[evt] = listeners[evt] || []; listeners[evt].push(fn); },
    removeEventListener(evt, fn) {
      if (listeners[evt]) listeners[evt] = listeners[evt].filter((f) => f !== fn);
    },
    _fireKeydown(key) {
      for (const fn of listeners.keydown || []) fn({ key });
    },
  };
}

function buildEnv() {
  const stubs = "function esc(s) { return String(s ?? ''); }\n";
  const combined = stubs + I18N_JS + '\n' + UTILS_JS + '\nmodule.exports = { showConfirmModal };';
  const fakeDoc = makeFakeDocument();
  const fn = new Function('module', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDoc, { getItem: () => null, setItem() {} });
  return { showConfirmModal: mod.exports.showConfirmModal, fakeDoc };
}

// =======================================================================
// Basic rendering - a real overlay is appended to the document body
// =======================================================================
{
  const { showConfirmModal, fakeDoc } = buildEnv();
  showConfirmModal('Titre', 'Message explicatif.', 'Confirmer');
  check('a modal overlay is actually appended to the document body, not just conceptually shown', fakeDoc.body.children.length === 1);
  const overlay = fakeDoc.body.children[0];
  check('the overlay carries the modal-overlay class the CSS backdrop styling targets', overlay.className === 'modal-overlay');
  check('the title text is rendered inside', overlay.innerHTML.includes('Titre'));
  check('the message text is rendered inside', overlay.innerHTML.includes('Message explicatif.'));
  check('the confirm button uses the CUSTOM label passed in, not a hardcoded default', overlay.innerHTML.includes('>Confirmer<'));
}

{
  const { showConfirmModal, fakeDoc } = buildEnv();
  showConfirmModal('Titre', 'Message.');
  const overlay = fakeDoc.body.children[0];
  check('confirmLabel defaults to Confirmer when omitted, rather than an empty button', overlay.innerHTML.includes('>Confirmer<'));
}

// =======================================================================
// Resolution - confirm/cancel/backdrop-click/Escape all resolve the
// promise correctly, and the overlay is removed afterward either way
// =======================================================================
{
  const { showConfirmModal, fakeDoc } = buildEnv();
  const promise = showConfirmModal('T', 'M', 'Supprimer');
  const overlay = fakeDoc.body.children[0];
  overlay.querySelector('#modalConfirmBtn')._listeners.click[0]();
  const result = await promise;
  check('clicking the confirm button resolves the promise to true', result === true);
  check('the overlay is removed from the DOM after confirming, not left behind', fakeDoc.body.children.length === 0);
}

{
  const { showConfirmModal, fakeDoc } = buildEnv();
  const promise = showConfirmModal('T', 'M', 'Supprimer');
  const overlay = fakeDoc.body.children[0];
  overlay.querySelector('#modalCancelBtn')._listeners.click[0]();
  const result = await promise;
  check('clicking Annuler resolves the promise to false', result === false);
  check('the overlay is removed after cancelling too', fakeDoc.body.children.length === 0);
}

{
  const { showConfirmModal, fakeDoc } = buildEnv();
  const promise = showConfirmModal('T', 'M', 'Supprimer');
  const overlay = fakeDoc.body.children[0];
  overlay._listeners.click[0]({ target: overlay });
  const result = await promise;
  check('clicking the dimmed backdrop cancels (resolves false) - never confirms on a stray click', result === false);
}

{
  const { showConfirmModal, fakeDoc } = buildEnv();
  const promise = showConfirmModal('T', 'M', 'Supprimer');
  const overlay = fakeDoc.body.children[0];
  overlay._listeners.click[0]({ target: 'something-inside-the-box-not-the-overlay-itself' });
  fakeDoc._fireKeydown('Escape');
  const result = await promise;
  check('a click whose target is something OTHER than the overlay itself (i.e. inside the box) does not cancel by itself - only the subsequent Escape resolves this promise', result === false);
}

{
  const { showConfirmModal, fakeDoc } = buildEnv();
  const promise = showConfirmModal('T', 'M', 'Supprimer');
  fakeDoc._fireKeydown('Escape');
  const result = await promise;
  check('pressing Escape cancels (resolves false) - never confirms on a key press', result === false);
  check('the overlay is removed after Escape too', fakeDoc.body.children.length === 0);
}

{
  const { showConfirmModal, fakeDoc } = buildEnv();
  const promise = showConfirmModal('T', 'M', 'Supprimer');
  fakeDoc._fireKeydown('Enter');
  const overlay = fakeDoc.body.children[0];
  check('an unrelated keypress (not Escape) does not close the modal', overlay !== undefined);
  overlay.querySelector('#modalConfirmBtn')._listeners.click[0]();
  const result = await promise;
  check('the modal still resolves correctly afterward once the real action is taken', result === true);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
