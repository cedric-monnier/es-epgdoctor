// The global fetch() wrapper (client/utils.js) — Cédric, 2026-08-25,
// after a real intermittent 503 on /channel-dna-trend that resolved
// on its own: "peut etre avoir une meilleure gestion des erreurs
// pour un 503, 'server busy, try later' ?"
//
// The real, non-obvious requirement this guards against: this app's
// OWN routes already deliberately return 502 (routes/v1-api.js,
// routes/doctor.js, routes/programs.js — a remote source feed fetch
// failed) and 503 (index.js — MCP OAuth resource discovery not
// configured) with a real, already-useful JSON error message. The
// wrapper must never replace those with the generic "server busy"
// message — only a genuine platform-level failure (Cloudflare's own
// raw HTML error page, an empty body, a network-level throw) should
// get the friendly synthesized message.

import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// Builds a real isolated evaluation of the wrapper — `fetch` passed
// as its own explicit parameter (this project's established test
// harness pattern throughout), so reassigning it inside the
// evaluated script only ever mutates that local parameter binding,
// never the real Node.js global `fetch` shared across other tests.
function buildEnv(rawFetchImpl, locale) {
  const combined = UTILS_JS + '\n' + I18N_JS + '\nmodule.exports = { callFetch: (...args) => fetch(...args) };';
  const fn = new Function('module', 'document', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, { querySelectorAll: () => [] }, { getItem: (k) => (k === 'es_locale' ? locale : null), setItem() {} }, rawFetchImpl);
  return mod.exports.callFetch;
}

// =======================================================================
// A normal, successful response passes through completely unchanged
// =======================================================================
{
  const wrappedFetch = buildEnv(async () => new Response(JSON.stringify({ ok: true, value: 42 }), { status: 200 }), 'fr');
  const res = await wrappedFetch('/whatever');
  const data = await res.json();
  check('a real 200 response is genuinely untouched, real status preserved', res.status === 200);
  check('a real 200 response body is genuinely untouched', data.value === 42);
}

// =======================================================================
// A raw platform-level 503 (Cloudflare's own error page, not JSON) —
// the exact real scenario Cédric hit
// =======================================================================
{
  const wrappedFetch = buildEnv(async () => new Response('<html>error page</html>', { status: 503, headers: { 'Content-Type': 'text/html' } }), 'fr');
  const res = await wrappedFetch('/channel-dna-trend?channel_id=x&week_start=2026-08-24');
  check('a raw HTML 503 (no real JSON body) keeps the real 503 status', res.status === 503);
  const data = await res.json();
  check('a raw HTML 503 genuinely gets the real French friendly message synthesized, not left as unparseable HTML', data.error === 'Le service est momentanément indisponible — réessaie dans quelques instants.');
}

{
  const wrappedFetch = buildEnv(async () => new Response('<html>error page</html>', { status: 503, headers: { 'Content-Type': 'text/html' } }), 'en');
  const res = await wrappedFetch('/whatever');
  const data = await res.json();
  check('the friendly message is genuinely in the real current language (English here), not hardcoded French', data.error === 'The service is temporarily unavailable — try again in a moment.');
}

// =======================================================================
// A genuine network-level failure (fetch() itself throws — offline,
// DNS, CORS-blocked edge failure)
// =======================================================================
{
  const wrappedFetch = buildEnv(async () => { throw new TypeError('Failed to fetch'); }, 'fr');
  const res = await wrappedFetch('/whatever');
  check('a real network-level throw is caught and synthesized as a real 503, never left as an uncaught rejection', res.status === 503);
  const data = await res.json();
  check('a real network-level throw genuinely gets the real friendly message', data.error.includes('momentanément indisponible'));
}

// =======================================================================
// The real, existing app-level 502/503 responses — never overridden
// =======================================================================
{
  // routes/v1-api.js, routes/doctor.js, routes/programs.js — a real
  // remote source feed fetch failure, already carrying a real, useful
  // message.
  const realMessage = 'Échec de récupération de la source : timeout';
  const wrappedFetch = buildEnv(async () => new Response(JSON.stringify({ error: realMessage }), { status: 502, headers: { 'Content-Type': 'application/json' } }), 'fr');
  const res = await wrappedFetch('/doctor');
  const data = await res.json();
  check('a real app-level 502 with its own genuine error message is left completely untouched, never overridden by the generic one', data.error === realMessage);
  check('its real status code (502) is preserved too', res.status === 502);
}

{
  // index.js — MCP OAuth resource discovery not configured.
  const realMessage = 'MCP OAuth resource discovery is not configured on this deployment.';
  const wrappedFetch = buildEnv(async () => new Response(JSON.stringify({ error: realMessage }), { status: 503, headers: { 'Content-Type': 'application/json' } }), 'fr');
  const res = await wrappedFetch('/.well-known/oauth-protected-resource');
  const data = await res.json();
  check('a real app-level 503 with its own genuine error message is left completely untouched', data.error === realMessage);
}

// =======================================================================
// Status codes outside 502/503/504 are never touched — including
// ones the app's own callers specifically branch on
// =======================================================================
{
  const wrappedFetch = buildEnv(async () => new Response(JSON.stringify({ error: 'Some real 500 from a route\u2019s own catch block' }), { status: 500 }), 'fr');
  const res = await wrappedFetch('/whatever');
  const data = await res.json();
  check('a real 500 (not in the 502/503/504 gateway set) is left genuinely untouched — routes/programs.js\u2019s own try/catch already returns a real, specific message for these', data.error === 'Some real 500 from a route\u2019s own catch block');
}

{
  // runAnalysis (doctor-run.js) specifically checks res.status === 401
  // to trigger a real logout — the wrapper must never touch this.
  const wrappedFetch = buildEnv(async () => new Response(JSON.stringify({ error: 'Invalid key' }), { status: 401 }), 'fr');
  const res = await wrappedFetch('/doctor');
  check('a real 401 is left genuinely untouched — a real caller elsewhere branches on this exact status to trigger logout', res.status === 401);
}

// =======================================================================
// Real end-to-end callers — Cédric, 2026-08-25, a real second 503 on
// /channel-heatmap, still showing the generic "Erreur de chargement."
// (not the new friendly message from 1.8.43): "j'ai refait, et au
// bout d'un moment je recois erreur de chargement pour une 503".
//
// The real, non-obvious root cause: the fetch() wrapper (1.8.43) was
// genuinely synthesizing the friendly message — but hmRefresh (and
// several other real callers) never actually READ res.json()/
// data.error on failure, they just displayed their own hardcoded
// "Erreur de chargement." text regardless of what the response body
// said. The wrapper's work was real but silently discarded. These
// tests confirm the real fix: the caller now genuinely reads the
// synthesized message through to the screen.
// =======================================================================
{
  const { HEATMAP_JS } = await import('../src/frontend/client/heatmap.js');
  const { UTILS_JS } = await import('../src/frontend/client/utils.js');
  const { I18N_JS } = await import('../src/frontend/client/i18n.js');

  const elements = {};
  function makeEl(id) {
    if (elements[id]) return elements[id];
    const classes = new Set();
    const el = {
      id, innerHTML: '', textContent: '', value: id === 'hmWeekStart' ? '2026-08-24' : (id === 'hmMetricSelect' ? 'density' : ''),
      querySelectorAll: () => [],
      // Minimal real-enough classList — added alongside the empty-week
      // hint (heatmap.js's hmMaybeShowEmptyWeekHint), the first thing in
      // this scenario's own call path to actually touch it.
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
    };
    elements[id] = el;
    return el;
  }
  const fakeDocument = { getElementById: (id) => makeEl(id), querySelectorAll: () => [] };
  const fakeLocalStorage = { getItem: () => null, setItem() {} };
  const stubs = 'function authHeaders() { return {}; }\n';
  // The real raw fetch this scenario reproduces: Cloudflare's own
  // edge returning a genuine 503, no real JSON body — exactly what
  // Cédric's real production request actually got.
  const rawFetch = async () => new Response('<html>Error 1101</html>', { status: 503, headers: { 'Content-Type': 'text/html' } });
  const combined = stubs + UTILS_JS + '\n' + I18N_JS + '\n' + HEATMAP_JS + '\nmodule.exports = { hmRefresh: typeof hmRefresh !== "undefined" ? hmRefresh : null };';
  const fn = new Function('module', 'document', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeLocalStorage, rawFetch);
  await mod.exports.hmRefresh('chan1');

  const html = makeEl('hmGrid').innerHTML;
  check('a real 503 on /channel-heatmap (Cédric\u2019s exact real scenario) genuinely shows the real friendly message, not the old generic "Erreur de chargement."', html.includes('momentanément indisponible'));
  check('the old bare generic message is genuinely gone, replaced by the real synthesized one', !html.includes('>Erreur de chargement.<'));
}

{
  // The exact endpoint Cédric hit BEFORE this one, /channel-dna-trend
  // (reached through dnaRefresh's own real 90d/week fetch to
  // /channel-dna) — same real fix, same real confirmation.
  const { DNA_VIEW_JS } = await import('../src/frontend/client/dna-view.js');
  const { UTILS_JS } = await import('../src/frontend/client/utils.js');
  const { I18N_JS } = await import('../src/frontend/client/i18n.js');
  const { ISSUES_TABLE_JS } = await import('../src/frontend/client/issues-table.js');

  const elements = {};
  function makeEl(id) {
    return elements[id] || (elements[id] = {
      id, innerHTML: '', textContent: '', value: id === 'dnaScopeSelect' ? '90d' : '',
      querySelectorAll: () => [], addEventListener() {},
    });
  }
  const fakeDocument = { getElementById: (id) => makeEl(id), querySelectorAll: () => [] };
  const fakeLocalStorage = { getItem: () => null, setItem() {} };
  const stubs = 'function authHeaders() { return {}; } function infoIcon() { return ""; } function kpiCard() { return ""; } function renderSparkline() { return ""; } const IS_ADMIN = false;\n';
  const rawFetch = async () => new Response('<html>Error 1101</html>', { status: 503, headers: { 'Content-Type': 'text/html' } });
  const combined = stubs + UTILS_JS + '\n' + I18N_JS + '\n' + ISSUES_TABLE_JS + '\n' + DNA_VIEW_JS + '\nmodule.exports = { dnaRefresh: typeof dnaRefresh !== "undefined" ? dnaRefresh : null };';
  const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, fakeLocalStorage, rawFetch);
  await mod.exports.dnaRefresh('chan1', null);

  const html = makeEl('dnaBody').innerHTML;
  check('a real 503 on /channel-dna (the same real family of failure as the original /channel-dna-trend report) genuinely shows the real friendly message', html.includes('momentanément indisponible'));
  check('the old bare generic message is genuinely gone here too', !html.includes('>Erreur de chargement.<'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
