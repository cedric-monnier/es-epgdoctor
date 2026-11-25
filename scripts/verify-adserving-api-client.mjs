// The Ad Server API client (lib/adserving-api.js) — the genuine
// server-to-server integration piece, confirmed against the real
// OKAST Ad Server Management API's OpenAPI spec and a live test with
// Cédric's own API key. Uses env.ADSERVING, a Worker-to-Worker
// service binding (wrangler.toml), rather than a plain global
// fetch() — Cédric hit the real Cloudflare error 1042 ("Workers
// cannot fetch their own zone") with the earlier plain-fetch version,
// exactly the same issue es-shoppable-mcp's own env.WIDGET binding
// already solved for the identical reason. Best-effort throughout —
// never throws, always resolves to a { decisions, error } shape so a
// fill-rate heatmap can still render (as entirely NO_REQUEST,
// honestly) instead of the whole request failing.

import { fetchAdServingDecisions } from '../src/lib/adserving-api.js';
import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// =======================================================================
// No key configured — never attempts a network call, fails clean
// =======================================================================
{
  const result = await fetchAdServingDecisions({ ADSERVING: { fetch: async () => ({ ok: true, json: async () => ({}) }) } });
  check('no ADSERVING_API_KEY -> decisions is null', result.decisions === null);
  check('no ADSERVING_API_KEY -> a clear French error message, not a stack trace', result.error && result.error.includes('ADSERVING_API_KEY'));
}
{
  const result = await fetchAdServingDecisions(null);
  check('null env entirely -> no throw, same clean failure', result.decisions === null && result.error);
}

// =======================================================================
// The actual fix Cédric needed — the ADSERVING service binding itself
// missing (not configured in wrangler.toml, or a stale deploy without
// it) must degrade cleanly with a message naming the real cause,
// rather than throwing "env.ADSERVING.fetch is not a function"
// =======================================================================
{
  const result = await fetchAdServingDecisions({ ADSERVING_API_KEY: 'test_key' }); // no ADSERVING binding at all
  check('missing ADSERVING service binding -> decisions null, no throw', result.decisions === null);
  check('the error names the real cause (the service binding, not a generic network failure) — this is the exact configuration gap that produced Cédric\u2019s real Cloudflare error 1042', result.error && result.error.includes('binding'));
}
{
  const result = await fetchAdServingDecisions({ ADSERVING_API_KEY: 'test_key', ADSERVING: {} }); // binding present but malformed (no .fetch)
  check('a malformed ADSERVING binding (present but missing .fetch) -> same clean degrade, not a throw', result.decisions === null && result.error.includes('binding'));
}

// =======================================================================
// Success path — correct URL, correct auth header, correct response
// shape, and critically: called through env.ADSERVING.fetch, NOT the
// global fetch (which is what triggered error 1042 in production)
// =======================================================================
{
  let calledUrl = null;
  let calledHeaders = null;
  let globalFetchWasCalled = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { globalFetchWasCalled = true; return { ok: false, status: 599 }; }; // if the code ever falls back to this, it's the wrong path
  const fakeAdserving = {
    fetch: async (url, opts) => {
      calledUrl = url;
      calledHeaders = opts.headers;
      return {
        ok: true,
        json: async () => ({
          data: { decisions: [{ id: 'adec_1', requested_at: '2026-08-17T10:00:00.000Z', response_status: 'FILLED' }] },
          meta: { request_id: 'api_test' },
        }),
      };
    },
  };
  let result;
  try {
    result = await fetchAdServingDecisions({ ADSERVING_API_KEY: 'test_key_123', ADSERVING: fakeAdserving });
  } finally {
    globalThis.fetch = originalFetch;
  }
  check('never touches the global fetch() at all — routes exclusively through the service binding', !globalFetchWasCalled);
  check('calls the real decisions endpoint through the binding', calledUrl === 'https://es-adserving.cedric-monnier.workers.dev/v1/api/decisions?limit=200');
  check('sends the key as a Bearer token, exactly as the real API expects (confirmed via a live curl test)', calledHeaders.Authorization === 'Bearer test_key_123');
  check('unwraps data.decisions correctly, not the raw response body', Array.isArray(result.decisions) && result.decisions.length === 1 && result.decisions[0].id === 'adec_1');
  check('no error on success', result.error === null);
}

{
  // A custom limit is honored in the query string.
  let calledUrl = null;
  const fakeAdserving = { fetch: async (url) => { calledUrl = url; return { ok: true, json: async () => ({ data: { decisions: [] } }) }; } };
  await fetchAdServingDecisions({ ADSERVING_API_KEY: 'k', ADSERVING: fakeAdserving }, { limit: 50 });
  check('a custom limit overrides the default in the query string', calledUrl.includes('limit=50'));
}

// =======================================================================
// Failure paths — non-200, malformed JSON, network error: all degrade
// cleanly, never throw
// =======================================================================
{
  const fakeAdserving = { fetch: async () => ({ ok: false, status: 401 }) };
  const result = await fetchAdServingDecisions({ ADSERVING_API_KEY: 'bad_key', ADSERVING: fakeAdserving });
  check('a 401 from the Ad Server -> decisions null, real status code surfaced in the error', result.decisions === null && result.error.includes('401'));
  check('a non-2xx response with no .text() method at all still degrades cleanly (no throw)', result.decisions === null);
}

{
  // The actual bug Cédric hit before the service binding fix: a bare
  // "404" with no further context is useless for diagnosing WHY (bad
  // key, wrong path, a Cloudflare-level routing 404 unrelated to
  // auth) — the real response body, when the Ad Server provides one,
  // must be captured and surfaced so a future failure doesn't require
  // reproducing it blind.
  const fakeAdserving = { fetch: async () => ({ ok: false, status: 404, text: async () => 'Not Found: no route matches /v1/api/decisions for this Worker.' }) };
  const result = await fetchAdServingDecisions({ ADSERVING_API_KEY: 'k', ADSERVING: fakeAdserving });
  check('a 404 with a real response body -> the body text is captured in the error, not just the bare status code', result.error.includes('404') && result.error.includes('no route matches'));
}

{
  // A response body read failure (e.g. the body was already consumed,
  // or a transport-level hiccup mid-read) must never blank out the
  // status code that WAS successfully obtained.
  const fakeAdserving = { fetch: async () => ({ ok: false, status: 500, text: async () => { throw new Error('body read failed'); } }) };
  const result = await fetchAdServingDecisions({ ADSERVING_API_KEY: 'k', ADSERVING: fakeAdserving });
  check('a body-read failure on an error response still surfaces the real status code', result.error.includes('500'));
}

{
  const fakeAdserving = { fetch: async () => { throw new Error('network down'); } };
  const result = await fetchAdServingDecisions({ ADSERVING_API_KEY: 'k', ADSERVING: fakeAdserving });
  check('a network-level failure never throws out of this function', result.decisions === null && result.error.includes('network down'));
}

{
  const fakeAdserving = { fetch: async () => ({ ok: true, json: async () => { throw new Error('bad json'); } }) };
  const result = await fetchAdServingDecisions({ ADSERVING_API_KEY: 'k', ADSERVING: fakeAdserving });
  check('malformed JSON in a 200 response -> clean failure, not a throw', result.decisions === null && result.error);
}

{
  // A 200 with an unexpected/missing data.decisions shape must still
  // degrade to an empty array, not throw or return undefined.
  const fakeAdserving = { fetch: async () => ({ ok: true, json: async () => ({ data: {} }) }) };
  const result = await fetchAdServingDecisions({ ADSERVING_API_KEY: 'k', ADSERVING: fakeAdserving });
  check('an unexpected response shape (missing data.decisions) -> empty array, not a crash', Array.isArray(result.decisions) && result.decisions.length === 0);
}

// =======================================================================
// Security regression guard — the real API key Cédric shared in chat
// must never be hardcoded anywhere in this module's source
// =======================================================================
{
  const src = readFileSync(new URL('../src/lib/adserving-api.js', import.meta.url), 'utf8');
  check('the real API key string never appears in this file\u2019s own source (a security mistake caught and fixed while building this)', !src.includes('mcp_QzpKGMf9GcaXgb6FWzQKaJGx3GZeOXsy97FPzKfDp0k'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
